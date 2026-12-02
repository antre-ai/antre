use std::{pin::Pin, sync::atomic::Ordering};

use {
    super::*,
    crate::{
        auth::{AuthMode, ResolvedAuth},
        services::GatewayServices,
    },
    antre_external_agents::{
        ExternalAgentTransport,
        types::{AcpPermissionOption, ExternalAgentStatus},
    },
    antre_service_traits::{ExternalAgentService, NoopChatService},
    antre_sessions::{metadata::SqliteSessionMetadata, store::SessionStore},
    futures::{Stream, stream},
};

#[derive(Default)]
struct FakeAgentState {
    starts: std::sync::atomic::AtomicUsize,
    prompts: std::sync::Mutex<Vec<String>>,
    models: std::sync::Mutex<Vec<Option<String>>>,
    efforts: std::sync::Mutex<Vec<Option<String>>>,
    binaries: std::sync::Mutex<Vec<Option<String>>>,
    shutdowns: std::sync::atomic::AtomicUsize,
}

struct FakeTransport {
    state: Arc<FakeAgentState>,
}

#[async_trait]
impl ExternalAgentTransport for FakeTransport {
    fn name(&self) -> &str {
        "fake"
    }

    async fn is_available(&self) -> bool {
        true
    }

    fn supported_kinds(&self) -> &[AgentTransportKind] {
        &[AgentTransportKind::Codex, AgentTransportKind::Acp]
    }

    async fn start_session(
        &self,
        spec: &ExternalAgentSpec,
    ) -> anyhow::Result<Box<dyn ExternalAgentSession>> {
        let start_index = self.state.starts.fetch_add(1, Ordering::SeqCst) + 1;
        self.state
            .models
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(spec.model.clone());
        self.state
            .efforts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(spec.effort.clone());
        self.state
            .binaries
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(spec.binary.clone());
        let replayed = match &spec.external_session_id {
            Some(_) => vec![
                ContextTurn {
                    role: "user".into(),
                    content: "earlier question".into(),
                },
                ContextTurn {
                    role: "assistant".into(),
                    content: "earlier answer".into(),
                },
            ],
            None => Vec::new(),
        };
        Ok(Box::new(FakeSession {
            state: Arc::clone(&self.state),
            external_session_id: spec
                .external_session_id
                .clone()
                .unwrap_or_else(|| format!("fake-session-{start_index}")),
            alive: true,
            replayed,
        }))
    }
}

struct FakeSession {
    state: Arc<FakeAgentState>,
    external_session_id: String,
    alive: bool,
    replayed: Vec<ContextTurn>,
}

#[async_trait]
impl ExternalAgentSession for FakeSession {
    fn external_session_id(&self) -> Option<&str> {
        Some(&self.external_session_id)
    }

    async fn send_prompt(
        &mut self,
        prompt: &str,
        _context: Option<&ContextSnapshot>,
    ) -> anyhow::Result<Pin<Box<dyn Stream<Item = ExternalAgentEvent> + Send>>> {
        if prompt == "fail" {
            anyhow::bail!("fake send failure");
        }
        if prompt == "use tools" {
            return Ok(Box::pin(stream::iter([
                ExternalAgentEvent::Plan(vec![antre_external_agents::PlanEntry {
                    content: "Edit the file".into(),
                    status: antre_external_agents::PlanEntryStatus::InProgress,
                }]),
                ExternalAgentEvent::ToolCallStart {
                    id: "call-1".into(),
                    name: "Edit".into(),
                    arguments: serde_json::json!({ "file_path": "a.rs" }),
                },
                ExternalAgentEvent::ToolCallEnd {
                    id: "call-1".into(),
                    name: "Edit".into(),
                    success: true,
                    arguments: Some(serde_json::json!({
                        "file_path": "a.rs",
                        "old_string": "a",
                        "new_string": "b",
                    })),
                    result: Some(serde_json::json!({})),
                },
                ExternalAgentEvent::TextDelta("edited".into()),
                ExternalAgentEvent::Done { usage: None },
            ])));
        }
        if prompt == "event-error" {
            return Ok(Box::pin(stream::iter([ExternalAgentEvent::Error(
                "fake event failure".to_string(),
            )])));
        }
        self.state
            .prompts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(prompt.to_string());
        Ok(Box::pin(stream::iter([
            ExternalAgentEvent::TextDelta(format!("reply to {prompt}")),
            ExternalAgentEvent::Done {
                usage: (prompt == "usage").then_some(antre_external_agents::types::TokenUsage {
                    input_tokens: 7,
                    output_tokens: 11,
                }),
            },
        ])))
    }

    async fn is_alive(&self) -> bool {
        self.alive
    }

    async fn shutdown(&mut self) -> anyhow::Result<()> {
        self.alive = false;
        self.state.shutdowns.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn status(&self) -> ExternalAgentStatus {
        if self.alive {
            ExternalAgentStatus::Idle
        } else {
            ExternalAgentStatus::Stopped
        }
    }

    fn take_replayed_history(&mut self) -> Vec<ContextTurn> {
        std::mem::take(&mut self.replayed)
    }
}

#[test]
fn context_from_history_includes_project_context() {
    let history = vec![
        PersistedMessage::User {
            content: MessageContent::Text("hello".to_string()),
            created_at: None,
            audio: None,
            documents: None,
            channel: None,
            seq: None,
            run_id: None,
            steered: false,
            origin: None,
        }
        .to_value(),
    ];

    let context =
        context_from_history_with_project_context(&history, Some("dynamic context".into()));

    assert_eq!(context.project_context.as_deref(), Some("dynamic context"));
    assert_eq!(context.recent_turns.len(), 1);
}

async fn sqlite_pool() -> sqlx::SqlitePool {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_projects::run_migrations(&pool).await.unwrap();
    SqliteSessionMetadata::init(&pool).await.unwrap();
    pool
}

fn fake_external_agents(
    metadata: Arc<SqliteSessionMetadata>,
    state: Arc<FakeAgentState>,
) -> Arc<GatewayExternalAgentService> {
    fake_external_agents_with_config(
        ExternalAgentsConfig {
            enabled: true,
            ..ExternalAgentsConfig::default()
        },
        metadata,
        state,
    )
}

fn fake_external_agents_with_config(
    config: ExternalAgentsConfig,
    metadata: Arc<SqliteSessionMetadata>,
    state: Arc<FakeAgentState>,
) -> Arc<GatewayExternalAgentService> {
    let mut registry = ExternalAgentRegistry::new();
    registry.register(Box::new(FakeTransport { state }));
    Arc::new(GatewayExternalAgentService::with_registry(
        config, metadata, registry,
    ))
}

fn test_gateway_state() -> Arc<GatewayState> {
    test_gateway_state_with_services(GatewayServices::noop())
}

fn test_gateway_state_with_services(services: GatewayServices) -> Arc<GatewayState> {
    GatewayState::new(
        ResolvedAuth {
            mode: AuthMode::Token,
            token: None,
            password: None,
        },
        services,
    )
}

async fn test_chat_service(
    external_agents: Arc<GatewayExternalAgentService>,
    metadata: Arc<SqliteSessionMetadata>,
    session_store: Arc<SessionStore>,
) -> ExternalAgentChatService {
    ExternalAgentChatService::new(
        Arc::new(NoopChatService),
        external_agents,
        test_gateway_state(),
        session_store,
        metadata,
    )
}

#[derive(Default)]
struct RecordingOutbound {
    messages: Mutex<Vec<(String, String, String, Option<String>)>>,
}

#[async_trait]
impl antre_channels::ChannelOutbound for RecordingOutbound {
    async fn send_text(
        &self,
        account_id: &str,
        to: &str,
        text: &str,
        reply_to: Option<&str>,
    ) -> antre_channels::Result<()> {
        self.messages.lock().await.push((
            account_id.to_string(),
            to.to_string(),
            text.to_string(),
            reply_to.map(ToOwned::to_owned),
        ));
        Ok(())
    }

    async fn send_media(
        &self,
        _account_id: &str,
        _to: &str,
        _payload: &antre_common::types::ReplyPayload,
        _reply_to: Option<&str>,
    ) -> antre_channels::Result<()> {
        Ok(())
    }
}

async fn test_chat_service_with_state(
    external_agents: Arc<GatewayExternalAgentService>,
    metadata: Arc<SqliteSessionMetadata>,
    session_store: Arc<SessionStore>,
    state: Arc<GatewayState>,
) -> ExternalAgentChatService {
    ExternalAgentChatService::new(
        Arc::new(NoopChatService),
        external_agents,
        state,
        session_store,
        metadata,
    )
}

#[tokio::test]
async fn bind_unbind_and_status_update_metadata() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let service = fake_external_agents(Arc::clone(&metadata), agent_state);

    let bound = service
        .bind(serde_json::json!({
            "sessionKey": "main",
            "kind": "codex",
            "model": "gpt-5.2-codex",
            "effort": "xhigh",
        }))
        .await
        .expect("bind external agent");
    assert_eq!(bound["kind"], "codex");
    assert_eq!(bound["model"], "gpt-5.2-codex");
    assert_eq!(bound["effort"], "xhigh");
    assert_eq!(
        bound["modelId"],
        "external-agent::codex::gpt-5.2-codex::xhigh"
    );

    let status = service
        .status(serde_json::json!({ "sessionKey": "main" }))
        .await
        .expect("status");
    assert_eq!(status["bound"], true);
    assert_eq!(status["kind"], "codex");
    assert_eq!(status["model"], "gpt-5.2-codex");
    assert_eq!(status["effort"], "xhigh");
    let entry = metadata.get("main").await.expect("session entry");
    assert_eq!(
        entry.model.as_deref(),
        Some("external-agent::codex::gpt-5.2-codex::xhigh")
    );

    service
        .unbind(serde_json::json!({ "sessionKey": "main" }))
        .await
        .expect("unbind external agent");
    let status = service
        .status(serde_json::json!({ "sessionKey": "main" }))
        .await
        .expect("status after unbind");
    assert_eq!(status["bound"], false);
    assert!(status["kind"].is_null());
}

#[tokio::test]
async fn selected_external_agent_model_is_passed_to_runtime() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({
            "sessionKey": "main",
            "kind": "codex",
            "model": "gpt-5.2-codex",
            "effort": "xhigh",
        }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "hello" }))
        .await
        .expect("send external prompt");

    let models = agent_state
        .models
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone();
    let efforts = agent_state
        .efforts
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone();
    assert_eq!(models, vec![Some("gpt-5.2-codex".to_string())]);
    assert_eq!(efforts, vec![Some("xhigh".to_string())]);
}

#[tokio::test]
async fn list_returns_empty_when_external_agents_disabled() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let service = fake_external_agents_with_config(
        ExternalAgentsConfig {
            enabled: false,
            ..ExternalAgentsConfig::default()
        },
        Arc::clone(&metadata),
        Arc::clone(&agent_state),
    );

    let agents = service.list().await.expect("list external agents");

    assert_eq!(agents, serde_json::json!([]));
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn list_uses_default_enabled_external_agent_detection() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let service = fake_external_agents_with_config(
        ExternalAgentsConfig::default(),
        Arc::clone(&metadata),
        Arc::clone(&agent_state),
    );

    let agents = service.list().await.expect("list external agents");

    let codex = agents
        .as_array()
        .expect("list is an array")
        .iter()
        .find(|agent| agent["kind"] == "codex")
        .expect("codex should be in list");
    assert_eq!(codex["name"], "Codex");
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn disabled_external_agents_do_not_route_stale_bindings() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    metadata.upsert("main", None).await.unwrap();
    metadata
        .set_external_agent("main", Some(AgentTransportKind::Codex), None)
        .await;
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents_with_config(
        ExternalAgentsConfig {
            enabled: false,
            ..ExternalAgentsConfig::default()
        },
        Arc::clone(&metadata),
        Arc::clone(&agent_state),
    );
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    let error = chat
        .send(serde_json::json!({ "sessionKey": "main", "text": "hello" }))
        .await
        .expect_err("disabled external agents should fall back to inner chat");

    assert_eq!(error.to_string(), "chat not configured");
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 0);
    assert!(
        agent_state
            .prompts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .is_empty()
    );
}

#[test]
fn acp_permission_selection_prefers_matching_decision_kind() {
    let request = AcpPermissionRequest {
        antre_session_key: Some("main".to_string()),
        acp_session_id: "acp-1".to_string(),
        tool_call: "run tool".to_string(),
        options: vec![
            AcpPermissionOption {
                id: "reject".to_string(),
                name: "Reject".to_string(),
                kind: AcpPermissionOptionKind::RejectOnce,
            },
            AcpPermissionOption {
                id: "allow".to_string(),
                name: "Allow".to_string(),
                kind: AcpPermissionOptionKind::AllowOnce,
            },
        ],
    };

    assert_eq!(
        select_allowed_acp_option(&request),
        Some("allow".to_string())
    );
    assert_eq!(
        select_rejected_acp_option(&request),
        Some("reject".to_string())
    );
}

#[tokio::test]
async fn bound_chat_send_reuses_live_external_session() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "one" }))
        .await
        .expect("first send");
    chat.send(serde_json::json!({ "sessionKey": "main", "text": "two" }))
        .await
        .expect("second send");

    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 1);
    assert_eq!(
        *agent_state
            .prompts
            .lock()
            .unwrap_or_else(|error| error.into_inner()),
        vec!["one".to_string(), "two".to_string()]
    );
    let history = session_store.read("main").await.expect("read history");
    assert_eq!(history.len(), 4);
    assert_eq!(history[1]["content"], "reply to one");
    assert_eq!(history[3]["provider"], "external-agent");
    assert_eq!(
        metadata
            .get("main")
            .await
            .and_then(|entry| entry.external_session_id),
        Some("fake-session-1".to_string())
    );
}

#[tokio::test]
async fn bound_chat_send_delivers_external_reply_to_channel_target() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "telegram:bot:123", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let outbound = Arc::new(RecordingOutbound::default());
    let state = test_gateway_state_with_services(
        GatewayServices::noop().with_channel_outbound(outbound.clone()),
    );
    let chat = test_chat_service_with_state(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
        state,
    )
    .await;

    chat.send(serde_json::json!({
        "sessionKey": "telegram:bot:123",
        "text": "hello",
        "_channel_reply_target": {
            "channel_type": "telegram",
            "account_id": "bot",
            "chat_id": "123",
            "message_id": "456",
            "thread_id": null,
        },
    }))
    .await
    .expect("send external agent turn");

    assert_eq!(*outbound.messages.lock().await, vec![(
        "bot".to_string(),
        "123".to_string(),
        "reply to hello".to_string(),
        Some("456".to_string()),
    )]);
}

#[tokio::test]
async fn full_context_for_bound_external_agent_uses_persisted_history() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;
    chat.send(serde_json::json!({ "sessionKey": "main", "text": "one" }))
        .await
        .expect("send external agent prompt");

    let full_context = chat
        .full_context(serde_json::json!({ "_conn_id": "conn-1", "sessionKey": "other" }))
        .await
        .expect("full context");

    assert_eq!(full_context["messageCount"], 2);
    assert_eq!(full_context["messages"][0]["role"], "user");
    assert_eq!(full_context["messages"][0]["content"], "one");
    assert_eq!(full_context["messages"][1]["role"], "assistant");
    assert_eq!(full_context["messages"][1]["content"], "reply to one");
    assert_eq!(full_context["externalAgent"]["kind"], "codex");
    assert_eq!(full_context["externalAgent"]["sessionId"], "fake-session-1");
}

#[tokio::test]
async fn idle_live_external_sessions_are_evicted_before_reuse() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");

    let first = external_agents
        .session_for_binding("main", AgentTransportKind::Codex)
        .await
        .expect("first live session");
    drop(first);
    {
        let mut live_sessions = external_agents.live_sessions.lock().await;
        for entry in live_sessions.values_mut() {
            entry.last_used = std::time::Instant::now() - LIVE_SESSION_IDLE_TTL;
        }
    }

    let second = external_agents
        .session_for_binding("main", AgentTransportKind::Codex)
        .await
        .expect("second live session");
    drop(second);

    assert_eq!(agent_state.shutdowns.load(Ordering::SeqCst), 1);
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn send_failure_evicts_live_external_session() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "one" }))
        .await
        .expect("first send");
    let error = chat
        .send(serde_json::json!({ "sessionKey": "main", "text": "fail" }))
        .await
        .expect_err("failing send should error");
    assert_eq!(error.to_string(), "fake send failure");
    assert_eq!(agent_state.shutdowns.load(Ordering::SeqCst), 1);

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "two" }))
        .await
        .expect("send after eviction");
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn error_event_evicts_live_external_session() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    let error = chat
        .send(serde_json::json!({ "sessionKey": "main", "text": "event-error" }))
        .await
        .expect_err("error event should fail chat send");
    assert_eq!(error.to_string(), "fake event failure");
    assert_eq!(agent_state.shutdowns.load(Ordering::SeqCst), 1);

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "two" }))
        .await
        .expect("send after event-error eviction");
    assert_eq!(agent_state.starts.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn bound_chat_send_persists_external_token_usage() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), agent_state);
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "usage" }))
        .await
        .expect("send with usage");

    let history = session_store.read("main").await.expect("read history");
    assert_eq!(history[1]["inputTokens"], 7);
    assert_eq!(history[1]["outputTokens"], 11);
}

#[tokio::test]
async fn unbind_shuts_down_live_external_session() {
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    let chat = test_chat_service(
        Arc::clone(&external_agents),
        Arc::clone(&metadata),
        Arc::clone(&session_store),
    )
    .await;
    chat.send(serde_json::json!({ "sessionKey": "main", "text": "one" }))
        .await
        .expect("send starts live session");

    external_agents
        .unbind(serde_json::json!({ "sessionKey": "main" }))
        .await
        .expect("unbind external agent");

    assert_eq!(agent_state.shutdowns.load(Ordering::SeqCst), 1);
    assert!(external_agents.live_sessions.lock().await.is_empty());
}

#[test]
fn model_id_round_trips_through_parse() {
    let id = external_agent_model_id("claude-code", Some("opus"), Some("high"));
    let parsed = parse_external_agent_model_id(&id).unwrap();
    assert_eq!(parsed.kind, "claude-code");
    assert_eq!(parsed.model, Some("opus"));
    assert_eq!(parsed.effort, Some("high"));
}

#[test]
fn model_id_kind_only() {
    let id = external_agent_model_id("codex", None, None);
    assert_eq!(id, "external-agent::codex");
    let parsed = parse_external_agent_model_id(&id).unwrap();
    assert_eq!(parsed.kind, "codex");
    assert!(parsed.model.is_none());
    assert!(parsed.effort.is_none());
}

#[test]
fn model_id_with_model_only() {
    let id = external_agent_model_id("claude-code", Some("sonnet"), None);
    let parsed = parse_external_agent_model_id(&id).unwrap();
    assert_eq!(parsed.kind, "claude-code");
    assert_eq!(parsed.model, Some("sonnet"));
    assert!(parsed.effort.is_none());
}

#[test]
fn model_id_effort_only_uses_default_placeholder() {
    let id = external_agent_model_id("codex", None, Some("low"));
    assert!(id.contains("::default::"));
    let parsed = parse_external_agent_model_id(&id).unwrap();
    assert_eq!(parsed.kind, "codex");
    assert!(parsed.model.is_none());
    assert_eq!(parsed.effort, Some("low"));
}

#[test]
fn parse_rejects_non_external_agent_prefix() {
    assert!(parse_external_agent_model_id("openai::gpt-4").is_none());
}

#[test]
fn selected_external_agent_filters_by_kind() {
    let id = external_agent_model_id("claude-code", Some("opus"), None);
    let sel = selected_external_agent(Some(&id), AgentTransportKind::ClaudeCode).unwrap();
    assert_eq!(sel.model.as_deref(), Some("opus"));

    assert!(selected_external_agent(Some(&id), AgentTransportKind::Codex).is_none());
}

#[tokio::test]
async fn session_wrapper_forwards_rewind_and_restarts_the_agent_on_truncate() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    metadata.upsert("main", None).await.unwrap();
    for (role, content) in [
        ("user", "one"),
        ("assistant", "first reply"),
        ("user", "two"),
        ("assistant", "second reply"),
    ] {
        store
            .append(
                "main",
                &serde_json::json!({ "role": role, "content": content }),
            )
            .await
            .unwrap();
    }
    let agent_state = Arc::new(FakeAgentState::default());
    let external_agents = fake_external_agents(Arc::clone(&metadata), Arc::clone(&agent_state));
    external_agents
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .expect("bind external agent");
    drop(
        external_agents
            .session_for_binding("main", AgentTransportKind::Codex)
            .await
            .expect("live session"),
    );
    let inner = Arc::new(crate::session::LiveSessionService::new(
        Arc::clone(&store),
        Arc::clone(&metadata),
    ));
    let wrapper = ExternalAgentSessionService::new(inner, Arc::clone(&external_agents));

    let points = wrapper
        .rewind_points(serde_json::json!({ "key": "main" }))
        .await
        .expect("rewind points");
    assert_eq!(points["points"].as_array().map(Vec::len), Some(2));

    wrapper
        .truncate(serde_json::json!({ "key": "main", "keep": 2 }))
        .await
        .expect("truncate");
    assert_eq!(store.read("main").await.unwrap().len(), 2);
    assert_eq!(agent_state.shutdowns.load(Ordering::SeqCst), 1);
}

fn config_with_custom_agent() -> ExternalAgentsConfig {
    let mut config = ExternalAgentsConfig::default();
    config.custom.insert("mock".into(), CustomAcpAgentConfig {
        name: "Mock agent".into(),
        command: "/opt/mock-acp".into(),
        args: vec!["--stdio".into()],
        ..CustomAcpAgentConfig::default()
    });
    config
}

#[tokio::test]
async fn custom_agents_are_listed_and_launch_with_their_command() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let service = fake_external_agents_with_config(
        config_with_custom_agent(),
        Arc::clone(&metadata),
        Arc::clone(&agent_state),
    );

    let listed = service.list().await.unwrap();
    let custom = listed
        .as_array()
        .unwrap()
        .iter()
        .find(|agent| agent["agentId"] == "mock")
        .expect("custom agent listed");
    assert_eq!(custom["name"], "Mock agent");
    assert_eq!(custom["kind"], "acp");

    let unknown = service
        .bind(serde_json::json!({ "sessionKey": "s1", "kind": "acp", "agentId": "gone" }))
        .await;
    assert!(unknown.is_err());
    let wrong_kind = service
        .bind(serde_json::json!({ "sessionKey": "s1", "kind": "codex", "agentId": "mock" }))
        .await;
    assert!(wrong_kind.is_err());

    service
        .bind(serde_json::json!({ "sessionKey": "s1", "kind": "acp", "agentId": "mock" }))
        .await
        .expect("bind custom agent");
    let entry = metadata.get("s1").await.unwrap();
    assert_eq!(entry.external_agent_id.as_deref(), Some("mock"));

    let chat = test_chat_service(Arc::clone(&service), Arc::clone(&metadata), session_store).await;
    chat.send(serde_json::json!({ "sessionKey": "s1", "text": "hi" }))
        .await
        .expect("send to custom agent");
    assert_eq!(
        agent_state
            .binaries
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_slice(),
        [Some("/opt/mock-acp".to_string())]
    );

    service
        .unbind(serde_json::json!({ "sessionKey": "s1" }))
        .await
        .unwrap();
    assert!(
        metadata
            .get("s1")
            .await
            .unwrap()
            .external_agent_id
            .is_none()
    );
}

#[tokio::test]
async fn binding_an_earlier_agent_session_imports_its_history_once() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let mut registry = ExternalAgentRegistry::new();
    registry.register(Box::new(FakeTransport {
        state: Arc::clone(&agent_state),
    }));
    let service = Arc::new(
        GatewayExternalAgentService::with_registry(
            ExternalAgentsConfig::default(),
            Arc::clone(&metadata),
            registry,
        )
        .with_session_store(Arc::clone(&session_store)),
    );

    let bound = service
        .bind(serde_json::json!({
            "sessionKey": "imported",
            "kind": "codex",
            "externalSessionId": "agent-session-7",
        }))
        .await
        .expect("bind with resume");
    assert_eq!(bound["imported"], 2);
    assert_eq!(bound["externalSessionId"], "agent-session-7");
    let history = session_store.read("imported").await.unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0]["role"], "user");
    assert_eq!(history[1]["content"], "earlier answer");
    let entry = metadata.get("imported").await.unwrap();
    assert_eq!(
        entry.external_session_id.as_deref(),
        Some("agent-session-7")
    );
    assert_eq!(entry.message_count, 2);

    let again = service
        .bind(serde_json::json!({
            "sessionKey": "imported",
            "kind": "codex",
            "externalSessionId": "agent-session-7",
        }))
        .await
        .unwrap();
    assert_eq!(
        again["imported"], 0,
        "a session with history is not overwritten"
    );
    assert_eq!(session_store.read("imported").await.unwrap().len(), 2);
}

#[tokio::test]
async fn agent_tool_calls_and_plans_are_persisted_as_tool_results() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let agent_state = Arc::new(FakeAgentState::default());
    let dir = tempfile::tempdir().unwrap();
    let session_store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let service = fake_external_agents(Arc::clone(&metadata), agent_state);
    service
        .bind(serde_json::json!({ "sessionKey": "main", "kind": "codex" }))
        .await
        .unwrap();
    let chat = test_chat_service(service, Arc::clone(&metadata), Arc::clone(&session_store)).await;

    chat.send(serde_json::json!({ "sessionKey": "main", "text": "use tools" }))
        .await
        .expect("send");

    let history = session_store.read("main").await.unwrap();
    let roles = history
        .iter()
        .map(|message| message["role"].as_str().unwrap_or_default())
        .collect::<Vec<_>>();
    assert_eq!(roles, ["user", "tool_result", "tool_result", "assistant"]);
    assert_eq!(history[1]["tool_name"], "task_list");
    assert_eq!(history[1]["result"]["tasks"][0]["subject"], "Edit the file");
    assert_eq!(history[2]["tool_name"], "Edit");
    assert_eq!(history[2]["arguments"]["new_string"], "b");
    assert_eq!(metadata.get("main").await.unwrap().message_count, 4);
}

#[tokio::test]
async fn custom_agent_sessions_fail_clearly_once_the_agent_is_removed() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let service = fake_external_agents_with_config(
        config_with_custom_agent(),
        Arc::clone(&metadata),
        Arc::new(FakeAgentState::default()),
    );
    service
        .custom_agents
        .write()
        .unwrap_or_else(|error| error.into_inner())
        .clear();
    let error = service
        .spec_for_binding(AgentTransportKind::Acp, Some("mock"), None)
        .unwrap_err();
    assert!(error.to_string().contains("was removed"));
}

#[tokio::test]
async fn removing_a_custom_agent_unbinds_its_sessions() {
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    let service = fake_external_agents_with_config(
        config_with_custom_agent(),
        Arc::clone(&metadata),
        Arc::new(FakeAgentState::default()),
    );
    service
        .bind(serde_json::json!({ "sessionKey": "mock-session", "kind": "acp", "agentId": "mock" }))
        .await
        .unwrap();
    service
        .bind(serde_json::json!({ "sessionKey": "codex-session", "kind": "codex" }))
        .await
        .unwrap();

    let unbound = service.unbind_custom_agent_sessions("mock").await;

    assert_eq!(unbound, ["mock-session"]);
    let cleared = metadata.get("mock-session").await.unwrap();
    assert_eq!(cleared.external_agent_kind, None);
    assert_eq!(cleared.external_agent_id, None);
    assert!(
        metadata
            .get("codex-session")
            .await
            .unwrap()
            .external_agent_kind
            .is_some()
    );
}
