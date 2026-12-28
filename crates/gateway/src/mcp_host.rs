//! Gateway side of server-initiated MCP requests: sampling through the
//! session's provider, elicitation through the UI event bus and the bound
//! chat channel, approvals for tools of `ask`/`untrusted` servers, and
//! server notifications.

use std::sync::Arc;

use {
    async_trait::async_trait,
    futures::StreamExt,
    serde_json::json,
    tokio::sync::RwLock,
    tracing::{debug, info, warn},
};

use {
    antre_agents::model::{ChatMessage, ContentPart, LlmProvider, StreamEvent},
    antre_mcp::{
        ElicitationRequest, McpHost, McpToolApprover, PendingElicitations, SamplingRequest,
        SamplingResponse, ToolApproval, ToolApprovalRequest, ToolCallOrigin,
        protocol::{
            CreateMessageParams, CreateMessageResult, ElicitResult, Role, Root, ServerNotification,
        },
        types::ContentBlock,
    },
    antre_providers::ProviderRegistry,
    antre_tools::{
        approval::{
            ApprovalDecision, ApprovalManager, AutoOutcome, PendingApprovalView, ReviewKind,
        },
        exec::ApprovalBroadcaster,
    },
};

use crate::{
    approval::{MAX_COMMAND_PREVIEW_LEN, truncate_command_preview},
    broadcast::{BroadcastOpts, broadcast},
    mcp_service::LiveMcpService,
    state::GatewayState,
};

/// Rough characters-per-token ratio used to stop a sampling stream at the
/// `maxTokens` budget when the provider API takes no output limit.
const CHARS_PER_TOKEN: usize = 4;

pub struct GatewayMcpHost {
    state: Arc<GatewayState>,
    providers: Arc<RwLock<ProviderRegistry>>,
    approvals: Arc<ApprovalManager>,
    broadcaster: Arc<dyn ApprovalBroadcaster>,
    elicitations: Arc<PendingElicitations>,
    mcp: Arc<LiveMcpService>,
    projects: Arc<dyn antre_projects::ProjectStore>,
}

impl GatewayMcpHost {
    pub fn new(
        state: Arc<GatewayState>,
        providers: Arc<RwLock<ProviderRegistry>>,
        approvals: Arc<ApprovalManager>,
        broadcaster: Arc<dyn ApprovalBroadcaster>,
        mcp: Arc<LiveMcpService>,
        projects: Arc<dyn antre_projects::ProjectStore>,
    ) -> Self {
        Self {
            state,
            providers,
            approvals,
            broadcaster,
            elicitations: mcp.elicitations(),
            mcp,
            projects,
        }
    }

    /// Ask the user through the shared approval flow (web UI and channels).
    /// With `review`, the session's auto mode may let the call run instead;
    /// sampling requests always go to the user. "Always allow" is reported,
    /// not stored as an approved command: the description holds call
    /// arguments and is never repeated as such.
    async fn ask(
        &self,
        review: Option<ReviewKind>,
        description: &str,
        session_key: Option<&str>,
        offer_always: bool,
    ) -> ToolApproval {
        let reason = match review {
            Some(kind) => match self
                .approvals
                .auto_review(kind, description, session_key)
                .await
            {
                AutoOutcome::Approved => return ToolApproval::Once,
                AutoOutcome::Ask { reason } => reason,
            },
            None => None,
        };
        let (request_id, rx) = self
            .approvals
            .create_external_request(description, session_key, reason.clone())
            .await;
        let view = PendingApprovalView {
            id: request_id.clone(),
            command: description.to_string(),
            reason,
            session_key: session_key.map(str::to_string),
            expires_at_ms: 0,
            always_options: if offer_always {
                vec![description.to_string()]
            } else {
                Vec::new()
            },
            site: None,
        };
        if let Err(error) = self.broadcaster.broadcast_pending(&view).await {
            warn!(%error, "failed to broadcast MCP approval request");
        }
        match self.approvals.wait_for_decision(rx).await {
            ApprovalDecision::Approved if self.approvals.take_always(&request_id).await => {
                ToolApproval::Always
            },
            ApprovalDecision::Approved => ToolApproval::Once,
            ApprovalDecision::Denied | ApprovalDecision::Timeout => ToolApproval::Denied,
        }
    }

    async fn resolve_provider(
        &self,
        model: Option<&str>,
        session_key: Option<&str>,
    ) -> antre_mcp::Result<Arc<dyn LlmProvider>> {
        let saved = match (session_key, self.state.services.session_metadata.as_ref()) {
            (Some(key), Some(metadata)) => metadata
                .get(key)
                .await
                .map(|session| crate::account_choice::model_of_session(&session)),
            _ => None,
        };
        let session = saved.unwrap_or_default();
        let registry = self.providers.read().await;
        if let Some(provider) = model
            .or(session.model.as_deref())
            .and_then(|id| registry.get_with_account(id, session.account.as_deref()))
        {
            return Ok(provider);
        }
        registry
            .first_with_tools()
            .or_else(|| registry.first())
            .ok_or_else(|| {
                antre_mcp::Error::message(
                    "no provider is configured: add one in Settings › Models and providers",
                )
            })
    }
}

/// The root of project `project_id`: its directory, named by its label.
pub(crate) async fn session_project_roots(
    projects: &dyn antre_projects::ProjectStore,
    project_id: &str,
) -> Vec<Root> {
    match projects.get(project_id).await {
        Ok(Some(project)) => Root::from_path(&project.directory, Some(project.label))
            .into_iter()
            .collect(),
        Ok(None) => Vec::new(),
        Err(error) => {
            warn!(%error, project_id, "could not load the session project for MCP roots");
            Vec::new()
        },
    }
}

/// Token estimate of a request's input, used when the provider reports no usage.
pub(crate) fn sampling_input_estimate(params: &CreateMessageParams) -> usize {
    let chars = params.system_prompt.as_deref().map_or(0, str::len)
        + params
            .messages
            .iter()
            .map(|message| message.text().len())
            .sum::<usize>();
    chars / CHARS_PER_TOKEN
}

/// Convert an MCP sampling request to provider messages.
pub(crate) fn sampling_chat_messages(params: &CreateMessageParams) -> Vec<ChatMessage> {
    let mut messages = Vec::with_capacity(params.messages.len() + 1);
    let limit = format!("Answer in at most {} tokens.", params.max_tokens);
    let system = match params.system_prompt.as_deref() {
        Some(prompt) if !prompt.trim().is_empty() => format!("{prompt}\n\n{limit}"),
        _ => limit,
    };
    messages.push(ChatMessage::system(system));
    for message in &params.messages {
        match message.role {
            Role::Assistant => messages.push(ChatMessage::assistant(message.text())),
            Role::User => {
                let parts: Vec<ContentPart> = message
                    .content
                    .iter()
                    .filter_map(|block| match block {
                        ContentBlock::Text { text } => Some(ContentPart::Text(text.clone())),
                        ContentBlock::Image { data, mime_type } => Some(ContentPart::Image {
                            media_type: mime_type.clone(),
                            data: data.clone(),
                        }),
                        _ => None,
                    })
                    .collect();
                let has_image = parts
                    .iter()
                    .any(|part| matches!(part, ContentPart::Image { .. }));
                if has_image {
                    messages.push(ChatMessage::user_multimodal(parts));
                } else {
                    messages.push(ChatMessage::user(message.text()));
                }
            },
        }
    }
    messages
}

/// Stream a completion and stop once the text reaches the token budget.
/// Returns the text, tokens to charge, and whether it was cut short.
pub(crate) async fn stream_sampling(
    provider: &dyn LlmProvider,
    messages: Vec<ChatMessage>,
    max_tokens: u32,
    input_estimate: usize,
) -> antre_mcp::Result<(String, u64, bool)> {
    let char_budget = usize::try_from(max_tokens)
        .unwrap_or(usize::MAX)
        .saturating_mul(CHARS_PER_TOKEN);
    let mut stream = provider.stream(messages);
    let mut text = String::new();
    while let Some(event) = stream.next().await {
        match event {
            StreamEvent::Delta(delta) => {
                text.push_str(&delta);
                if text.len() >= char_budget {
                    let cut = text.floor_char_boundary(char_budget);
                    text.truncate(cut);
                    let tokens = (input_estimate + text.len() / CHARS_PER_TOKEN) as u64;
                    return Ok((text, tokens, true));
                }
            },
            StreamEvent::Done(usage) => {
                let reported = u64::from(usage.input_tokens)
                    + u64::from(usage.output_tokens)
                    + u64::from(usage.cache_read_tokens)
                    + u64::from(usage.cache_write_tokens);
                let tokens = if reported > 0 {
                    reported
                } else {
                    (input_estimate + text.len() / CHARS_PER_TOKEN) as u64
                };
                return Ok((text, tokens, false));
            },
            StreamEvent::Error(error) => {
                return Err(antre_mcp::Error::message(format!("model error: {error}")));
            },
            _ => {},
        }
    }
    let tokens = (input_estimate + text.len() / CHARS_PER_TOKEN) as u64;
    Ok((text, tokens, false))
}

fn sampling_preview(request: &SamplingRequest) -> String {
    let last = request
        .params
        .messages
        .last()
        .map(|message| message.text())
        .unwrap_or_default();
    let preview = truncate_command_preview(&last, MAX_COMMAND_PREVIEW_LEN);
    format!(
        "MCP server '{}' wants to ask the model (max {} tokens): {preview}",
        request.server, request.params.max_tokens
    )
}

#[async_trait]
impl McpHost for GatewayMcpHost {
    async fn session_roots(&self, session_key: &str) -> Vec<Root> {
        let Some(metadata) = self.state.services.session_metadata.as_ref() else {
            return Vec::new();
        };
        let Some(project_id) = metadata
            .get(session_key)
            .await
            .and_then(|entry| entry.project_id)
        else {
            return Vec::new();
        };
        session_project_roots(self.projects.as_ref(), &project_id).await
    }

    async fn create_message(
        &self,
        request: SamplingRequest,
    ) -> antre_mcp::Result<SamplingResponse> {
        let session_key = request.session_key.as_deref();
        if request.requires_approval
            && self
                .ask(None, &sampling_preview(&request), session_key, true)
                .await
                == ToolApproval::Denied
        {
            return Err(antre_mcp::Error::message(
                "the user declined the sampling request",
            ));
        }
        let provider = self
            .resolve_provider(request.model.as_deref(), session_key)
            .await?;
        info!(
            server = %request.server,
            model = provider.id(),
            max_tokens = request.params.max_tokens,
            "answering MCP sampling request"
        );
        let messages = sampling_chat_messages(&request.params);
        let (text, tokens_used, truncated) = stream_sampling(
            provider.as_ref(),
            messages,
            request.params.max_tokens,
            sampling_input_estimate(&request.params),
        )
        .await?;
        let mut result = CreateMessageResult::text(provider.id(), text);
        if truncated {
            result.stop_reason = Some("maxTokens".into());
        }
        broadcast(
            &self.state,
            "mcp.sampling.completed",
            json!({
                "server": request.server,
                "sessionKey": request.session_key,
                "model": provider.id(),
                "tokens": tokens_used,
            }),
            BroadcastOpts::default(),
        )
        .await;
        Ok(SamplingResponse {
            result,
            tokens_used,
        })
    }

    async fn elicit(&self, request: ElicitationRequest) -> antre_mcp::Result<ElicitResult> {
        let (view, rx) = self
            .elicitations
            .create(
                &request.server,
                request.session_key.as_deref(),
                &request.message,
                request.schema,
            )
            .await;
        broadcast(
            &self.state,
            "mcp.elicitation.requested",
            serde_json::to_value(&view)?,
            BroadcastOpts::default(),
        )
        .await;
        let web_question = crate::web_questions::open_elicitation(
            &self.state,
            &view,
            Arc::clone(&self.elicitations),
        )
        .await;
        let (prompt, choices) = crate::channel_prompts::build::elicitation_prompt(&view);
        let handler = crate::channel_prompts::PromptHandler::Elicitation {
            store: Arc::clone(&self.elicitations),
            id: view.id.clone(),
            server: view.server.clone(),
            schema: view.schema.clone(),
            choices,
        };
        if let Err(error) = self
            .state
            .channel_prompts
            .ask(&self.state, view.session_key.as_deref(), prompt, handler)
            .await
        {
            warn!(%error, server = %view.server, "failed to send elicitation to channel");
        }
        let result = self.elicitations.wait(&view.id, rx).await;
        web_question
            .close(match result.action {
                antre_mcp::protocol::ElicitAction::Accept => {
                    crate::web_questions::QuestionOutcome::Answered
                },
                antre_mcp::protocol::ElicitAction::Decline => {
                    crate::web_questions::QuestionOutcome::Declined
                },
                antre_mcp::protocol::ElicitAction::Cancel => {
                    crate::web_questions::QuestionOutcome::Cancelled
                },
            })
            .await;
        broadcast(
            &self.state,
            "mcp.elicitation.resolved",
            json!({ "id": view.id, "server": view.server, "action": result.action }),
            BroadcastOpts::default(),
        )
        .await;
        let notice = if result.action == antre_mcp::protocol::ElicitAction::Cancel {
            format!(
                "MCP server '{}' stopped waiting for an answer.",
                view.server
            )
        } else {
            format!(
                "The question from MCP server '{}' was answered from another place.",
                view.server
            )
        };
        self.state
            .channel_prompts
            .close_elicitation(&self.state, &view.id, &notice)
            .await;
        Ok(result)
    }

    async fn on_notification(&self, server: &str, notification: ServerNotification) {
        match notification {
            ServerNotification::ToolsListChanged => {
                match self.mcp.manager().refresh_tools(server).await {
                    Ok(tools) => {
                        info!(server, tools = tools.len(), "MCP tools changed");
                        self.mcp.sync_tools_if_ready().await;
                    },
                    Err(error) => warn!(server, %error, "failed to refresh MCP tools"),
                }
                broadcast(
                    &self.state,
                    "mcp.tools.changed",
                    json!({ "server": server }),
                    BroadcastOpts::default(),
                )
                .await;
            },
            ServerNotification::ResourcesListChanged => {
                broadcast(
                    &self.state,
                    "mcp.resources.changed",
                    json!({ "server": server }),
                    BroadcastOpts::default(),
                )
                .await;
            },
            ServerNotification::ResourceUpdated { uri } => {
                broadcast(
                    &self.state,
                    "mcp.resource.updated",
                    json!({ "server": server, "uri": uri }),
                    BroadcastOpts::default(),
                )
                .await;
            },
            ServerNotification::PromptsListChanged => {
                broadcast(
                    &self.state,
                    "mcp.prompts.changed",
                    json!({ "server": server }),
                    BroadcastOpts::default(),
                )
                .await;
            },
            ServerNotification::Log { level, logger, .. } => {
                debug!(server, level, logger, "MCP server log message");
            },
            ServerNotification::Progress { .. } | ServerNotification::Other { .. } => {},
        }
    }
}

/// How a tool approval request is put to the user.
struct ToolPrompt {
    description: String,
    review: Option<ReviewKind>,
    offer_always: bool,
}

impl ToolPrompt {
    /// A view's call is not part of the agent's turn: it skips the auto
    /// reviewer and offers no "always allow".
    fn for_request(request: &ToolApprovalRequest, preview: &str) -> Self {
        let from_view = request.origin == ToolCallOrigin::AppView;
        let requested_by = if from_view {
            " requested by its app view"
        } else {
            ""
        };
        Self {
            description: format!(
                "MCP tool {}/{}{requested_by} ({} server) {preview}",
                request.server, request.tool, request.trust
            ),
            review: (!from_view).then_some(ReviewKind::McpTool),
            offer_always: !from_view,
        }
    }
}

#[async_trait]
impl McpToolApprover for GatewayMcpHost {
    async fn approve(&self, request: ToolApprovalRequest) -> antre_mcp::Result<ToolApproval> {
        let arguments = request.arguments.to_string();
        let preview = truncate_command_preview(&arguments, MAX_COMMAND_PREVIEW_LEN);
        let prompt = ToolPrompt::for_request(&request, &preview);
        let answer = self
            .ask(
                prompt.review,
                &prompt.description,
                request.session_key.as_deref(),
                prompt.offer_always,
            )
            .await;
        if request.origin == ToolCallOrigin::AppView {
            return Ok(match answer {
                ToolApproval::Denied => ToolApproval::Denied,
                ToolApproval::Once | ToolApproval::Always => ToolApproval::Once,
            });
        }
        if answer == ToolApproval::Always
            && let Err(error) = self
                .mcp
                .manager()
                .remember_tool(&request.server, &request.tool)
                .await
        {
            warn!(%error, server = %request.server, tool = %request.tool, "failed to remember MCP tool approval");
        }
        Ok(answer)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        antre_agents::model::{CompletionResponse, Usage, UserContent},
        futures::stream,
        std::pin::Pin,
    };

    struct ScriptedProvider {
        events: Vec<StreamEvent>,
    }

    #[async_trait]
    impl LlmProvider for ScriptedProvider {
        fn name(&self) -> &str {
            "scripted"
        }

        fn id(&self) -> &str {
            "scripted/model"
        }

        async fn complete(
            &self,
            _messages: &[ChatMessage],
            _tools: &[serde_json::Value],
        ) -> anyhow::Result<CompletionResponse> {
            anyhow::bail!("not used")
        }

        fn stream(
            &self,
            _messages: Vec<ChatMessage>,
        ) -> Pin<Box<dyn futures::Stream<Item = StreamEvent> + Send + '_>> {
            Box::pin(stream::iter(self.events.clone()))
        }
    }

    fn params(value: serde_json::Value) -> CreateMessageParams {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn messages_include_system_limit_roles_and_images() {
        let messages = sampling_chat_messages(&params(json!({
            "systemPrompt": "Be terse.",
            "maxTokens": 50,
            "messages": [
                {"role": "user", "content": {"type": "text", "text": "hi"}},
                {"role": "assistant", "content": {"type": "text", "text": "hello"}},
                {"role": "user", "content": [{"type": "text", "text": "look"}, {"type": "image", "data": "AAA", "mimeType": "image/png"}]}
            ]
        })));
        assert_eq!(messages.len(), 4);
        match &messages[0] {
            ChatMessage::System { content } => {
                assert!(content.starts_with("Be terse."));
                assert!(content.contains("at most 50 tokens"));
            },
            other => panic!("unexpected {other:?}"),
        }
        assert!(
            matches!(&messages[2], ChatMessage::Assistant { content: Some(text), .. } if text == "hello")
        );
        assert!(
            matches!(&messages[3], ChatMessage::User { content: UserContent::Multimodal(parts), .. } if parts.len() == 2)
        );

        let bare = sampling_chat_messages(&params(json!({"maxTokens": 5, "messages": []})));
        assert!(
            matches!(&bare[0], ChatMessage::System { content } if content == "Answer in at most 5 tokens.")
        );
    }

    #[tokio::test]
    async fn stream_sampling_uses_reported_usage() {
        let provider = ScriptedProvider {
            events: vec![
                StreamEvent::Delta("Hello ".into()),
                StreamEvent::Delta("world".into()),
                StreamEvent::Done(Usage {
                    input_tokens: 10,
                    output_tokens: 3,
                    ..Usage::default()
                }),
            ],
        };
        let (text, tokens, truncated) =
            stream_sampling(&provider, vec![ChatMessage::user("x")], 100, 0)
                .await
                .unwrap();
        assert_eq!(text, "Hello world");
        assert_eq!(tokens, 13);
        assert!(!truncated);
    }

    #[tokio::test]
    async fn stream_sampling_stops_at_budget_and_reports_errors() {
        let provider = ScriptedProvider {
            events: vec![
                StreamEvent::Delta("x".repeat(100)),
                StreamEvent::Delta("never".into()),
            ],
        };
        let (text, tokens, truncated) =
            stream_sampling(&provider, vec![ChatMessage::user("x")], 2, 1)
                .await
                .unwrap();
        assert_eq!(text.len(), 2 * CHARS_PER_TOKEN);
        assert!(truncated);
        assert!(tokens >= 2);

        let failing = ScriptedProvider {
            events: vec![StreamEvent::Error("quota".into())],
        };
        assert!(stream_sampling(&failing, vec![], 10, 0).await.is_err());

        let unfinished = ScriptedProvider {
            events: vec![StreamEvent::Delta("abcd".into())],
        };
        let (text, _, truncated) = stream_sampling(&unfinished, vec![], 10, 0).await.unwrap();
        assert_eq!(text, "abcd");
        assert!(!truncated);
    }

    #[test]
    fn sampling_preview_is_truncated() {
        let request = SamplingRequest {
            server: "notes".into(),
            session_key: None,
            params: params(
                json!({"maxTokens": 7, "messages": [{"role": "user", "content": {"type": "text", "text": "y".repeat(200)}}]}),
            ),
            requires_approval: true,
            model: None,
        };
        let preview = sampling_preview(&request);
        assert!(preview.starts_with("MCP server 'notes' wants to ask the model (max 7 tokens)"));
        assert!(preview.ends_with('…'));
    }

    #[tokio::test]
    async fn session_roots_are_the_session_project_only() {
        let dir = tempfile::tempdir().unwrap();
        let store = antre_projects::TomlProjectStore::new(dir.path().join("projects.toml"));
        let project: antre_projects::Project = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "label": "Shop",
            "directory": "/work/shop",
            "created_at": 0,
            "updated_at": 0,
        }))
        .unwrap();
        antre_projects::ProjectStore::upsert(&store, project)
            .await
            .unwrap();

        let roots = session_project_roots(&store, "p1").await;
        assert_eq!(roots, vec![Root {
            uri: "file:///work/shop/".into(),
            name: Some("Shop".into()),
        }]);
        assert!(session_project_roots(&store, "missing").await.is_empty());
    }

    #[test]
    fn tool_prompt_marks_app_view_calls_and_drops_review_and_always() {
        let mut request = ToolApprovalRequest {
            server: "charts".into(),
            tool: "refresh".into(),
            trust: antre_mcp::TrustTier::Ask,
            arguments: json!({}),
            session_key: None,
            origin: ToolCallOrigin::Agent,
        };
        let agent = ToolPrompt::for_request(&request, "{}");
        assert_eq!(agent.description, "MCP tool charts/refresh (ask server) {}");
        assert!(agent.offer_always);
        assert!(matches!(agent.review, Some(ReviewKind::McpTool)));

        request.origin = ToolCallOrigin::AppView;
        let view = ToolPrompt::for_request(&request, "{}");
        assert_eq!(
            view.description,
            "MCP tool charts/refresh requested by its app view (ask server) {}"
        );
        assert!(!view.offer_always);
        assert!(view.review.is_none());
    }
}
