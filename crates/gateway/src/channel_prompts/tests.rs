#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{collections::HashSet, time::Duration};

use {
    antre_channels::{
        ChannelRegistry, ChannelType, InteractiveMessage,
        config_view::ChannelConfigView,
        gating::{DmPolicy, GroupPolicy},
        plugin::{ChannelOutbound, ChannelPlugin, ChannelStatus, ChannelStreamOutbound},
    },
    antre_common::types::ReplyPayload,
    antre_mcp::PendingElicitations,
    antre_sessions::metadata::SqliteSessionMetadata,
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager},
        ask_user::{UserAnswer, UserAsker, UserQuestion},
    },
    async_trait::async_trait,
    serde_json::{Value, json},
    tokio::sync::RwLock,
};

use {
    super::*,
    crate::{
        approval::LiveExecApprovalService,
        auth::{AuthMode, ResolvedAuth},
        services::GatewayServices,
    },
};

const OPERATOR: &str = "op-1";
const FRIEND: &str = "friend-1";
const STRANGER: &str = "stranger-1";

#[derive(Debug, Clone)]
enum Sent {
    Text(String),
    Interactive(InteractiveMessage),
}

#[derive(Default)]
struct Recorder {
    sent: Mutex<Vec<Sent>>,
    fail_interactive: bool,
}

impl Recorder {
    async fn texts(&self) -> Vec<String> {
        self.sent
            .lock()
            .await
            .iter()
            .filter_map(|sent| match sent {
                Sent::Text(text) => Some(text.clone()),
                Sent::Interactive(_) => None,
            })
            .collect()
    }

    async fn interactive(&self) -> Vec<InteractiveMessage> {
        self.sent
            .lock()
            .await
            .iter()
            .filter_map(|sent| match sent {
                Sent::Interactive(message) => Some(message.clone()),
                Sent::Text(_) => None,
            })
            .collect()
    }
}

#[async_trait]
impl ChannelOutbound for Recorder {
    async fn send_text(
        &self,
        _account_id: &str,
        _to: &str,
        text: &str,
        _reply_to: Option<&str>,
    ) -> antre_channels::Result<()> {
        self.sent.lock().await.push(Sent::Text(text.to_string()));
        Ok(())
    }

    async fn send_media(
        &self,
        _account_id: &str,
        _to: &str,
        _payload: &ReplyPayload,
        _reply_to: Option<&str>,
    ) -> antre_channels::Result<()> {
        Ok(())
    }

    async fn send_interactive(
        &self,
        _account_id: &str,
        _to: &str,
        message: &InteractiveMessage,
        _reply_to: Option<&str>,
    ) -> antre_channels::Result<()> {
        if self.fail_interactive {
            return Err(antre_channels::Error::unavailable("buttons down"));
        }
        self.sent
            .lock()
            .await
            .push(Sent::Interactive(message.clone()));
        Ok(())
    }
}

#[async_trait]
impl ChannelStreamOutbound for Recorder {
    async fn send_stream(
        &self,
        _account_id: &str,
        _to: &str,
        _reply_to: Option<&str>,
        _stream: antre_channels::StreamReceiver,
    ) -> antre_channels::Result<()> {
        Ok(())
    }
}

#[derive(Debug)]
struct TestConfig {
    allowlist: Vec<String>,
    operators: Vec<String>,
}

impl ChannelConfigView for TestConfig {
    fn allowlist(&self) -> &[String] {
        &self.allowlist
    }

    fn group_allowlist(&self) -> &[String] {
        &[]
    }

    fn operators(&self) -> &[String] {
        &self.operators
    }

    fn dm_policy(&self) -> DmPolicy {
        DmPolicy::Allowlist
    }

    fn group_policy(&self) -> GroupPolicy {
        GroupPolicy::Open
    }

    fn model(&self) -> Option<&str> {
        None
    }

    fn model_provider(&self) -> Option<&str> {
        None
    }
}

struct TestPlugin {
    channel: ChannelType,
    accounts: HashSet<String>,
    outbound: Arc<Recorder>,
    allowlist: Vec<String>,
}

#[async_trait]
impl ChannelPlugin for TestPlugin {
    fn id(&self) -> &str {
        self.channel.as_str()
    }

    fn name(&self) -> &str {
        self.channel.display_name()
    }

    async fn start_account(
        &mut self,
        account_id: &str,
        _config: Value,
    ) -> antre_channels::Result<()> {
        self.accounts.insert(account_id.to_string());
        Ok(())
    }

    async fn stop_account(&mut self, account_id: &str) -> antre_channels::Result<()> {
        self.accounts.remove(account_id);
        Ok(())
    }

    fn outbound(&self) -> Option<&dyn ChannelOutbound> {
        Some(self.outbound.as_ref())
    }

    fn status(&self) -> Option<&dyn ChannelStatus> {
        None
    }

    fn has_account(&self, account_id: &str) -> bool {
        self.accounts.contains(account_id)
    }

    fn account_ids(&self) -> Vec<String> {
        self.accounts.iter().cloned().collect()
    }

    async fn account_config(&self, _account_id: &str) -> Option<Box<dyn ChannelConfigView>> {
        Some(Box::new(TestConfig {
            allowlist: self.allowlist.clone(),
            operators: vec![OPERATOR.to_string()],
        }))
    }

    async fn update_account_config(
        &self,
        _account_id: &str,
        _config: Value,
    ) -> antre_channels::Result<()> {
        Ok(())
    }

    fn shared_outbound(&self) -> Arc<dyn ChannelOutbound> {
        self.outbound.clone()
    }

    fn shared_stream_outbound(&self) -> Arc<dyn ChannelStreamOutbound> {
        self.outbound.clone()
    }
}

struct Harness {
    state: Arc<GatewayState>,
    outbound: Arc<Recorder>,
    approvals: Arc<ApprovalManager>,
    target: ChannelReplyTarget,
}

fn target(channel: ChannelType, chat_id: &str) -> ChannelReplyTarget {
    ChannelReplyTarget {
        channel_type: channel,
        account_id: "bot".into(),
        chat_id: chat_id.into(),
        message_id: None,
        thread_id: None,
        ack_message_id: None,
        direct_chat: true,
    }
}

async fn harness_with(
    channel: ChannelType,
    chat_id: &str,
    allowlist: &[&str],
    recorder: Recorder,
) -> Harness {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_projects::run_migrations(&pool).await.unwrap();
    SqliteSessionMetadata::init(&pool).await.unwrap();
    let metadata = Arc::new(SqliteSessionMetadata::new(pool));
    let target = target(channel, chat_id);
    metadata.upsert("chat-session", None).await.unwrap();
    metadata
        .set_channel_binding(
            "chat-session",
            Some(serde_json::to_string(&target).unwrap()),
        )
        .await;
    metadata.upsert("web-session", None).await.unwrap();

    let outbound = Arc::new(recorder);
    let mut registry = ChannelRegistry::new();
    registry
        .register(Arc::new(RwLock::new(TestPlugin {
            channel,
            accounts: HashSet::new(),
            outbound: outbound.clone(),
            allowlist: allowlist.iter().map(|id| (*id).to_string()).collect(),
        })))
        .await;
    registry
        .start_account(channel.as_str(), "bot", json!({}))
        .await
        .unwrap();

    let approvals = Arc::new(ApprovalManager::default());
    let mut services = GatewayServices::noop()
        .with_session_metadata(metadata)
        .with_channel_registry(Arc::new(registry))
        .with_channel_outbound(outbound.clone());
    services.exec_approval = Arc::new(LiveExecApprovalService::new(Arc::clone(&approvals)));
    let state = GatewayState::new(
        ResolvedAuth {
            mode: AuthMode::Token,
            token: None,
            password: None,
        },
        services,
    );
    Harness {
        state,
        outbound,
        approvals,
        target,
    }
}

async fn harness(channel: ChannelType, chat_id: &str) -> Harness {
    harness_with(channel, chat_id, &[FRIEND], Recorder::default()).await
}

impl Harness {
    async fn ask_approval(
        &self,
        command: &str,
    ) -> (String, tokio::sync::oneshot::Receiver<ApprovalDecision>) {
        let (request_id, rx) = self
            .approvals
            .create_request(command, Some("chat-session"))
            .await;
        let asked = self
            .state
            .channel_prompts
            .ask(
                &self.state,
                Some("chat-session"),
                build::approval_prompt(command, Duration::from_secs(120)),
                PromptHandler::Approval {
                    request_id: request_id.clone(),
                    command: command.to_string(),
                },
            )
            .await
            .unwrap();
        assert!(asked);
        (request_id, rx)
    }

    async fn pending_count(&self) -> usize {
        self.state.channel_prompts.pending.lock().await.len()
    }

    async fn newest_prompt(&self) -> ChannelPrompt {
        self.state
            .channel_prompts
            .pending
            .lock()
            .await
            .last()
            .map(|entry| entry.prompt.clone())
            .expect("a pending prompt")
    }

    async fn type_reply(&self, sender: &str, text: &str) -> TextAnswer {
        self.state
            .channel_prompts
            .answer_text(&self.state, text, &self.target, Some(sender))
            .await
    }
}

#[tokio::test]
async fn approvals_render_as_buttons_on_telegram_and_resolve_from_a_click() {
    let harness = harness(ChannelType::Telegram, "42").await;
    let (_, rx) = harness.ask_approval("cargo publish").await;

    let messages = harness.outbound.interactive().await;
    assert_eq!(messages.len(), 1);
    let buttons: Vec<_> = messages[0].button_rows.iter().flatten().collect();
    assert_eq!(buttons.len(), 3);
    assert_eq!(buttons[0].label, "Allow once");
    assert!(
        messages[0]
            .text
            .starts_with("Approval needed for `cargo publish`.")
    );

    let response = harness
        .state
        .channel_prompts
        .answer_interaction(
            &harness.state,
            &buttons[0].callback_data,
            &harness.target,
            Some(OPERATOR),
        )
        .await
        .expect("prompt callback");
    assert_eq!(response, "Allowed once: `cargo publish`");
    assert_eq!(
        harness.approvals.wait_for_decision(rx).await,
        ApprovalDecision::Approved
    );
    assert_eq!(harness.pending_count().await, 0);
}

#[tokio::test]
async fn approvals_fall_back_to_numbered_text_and_parse_typed_replies() {
    let harness = harness(ChannelType::Signal, "+15550001").await;
    let (_, rx) = harness.ask_approval("rm -rf build").await;

    assert!(harness.outbound.interactive().await.is_empty());
    let texts = harness.outbound.texts().await;
    assert!(
        texts[0].contains("1. Allow once\n2. Always allow\n3. Deny"),
        "{}",
        texts[0]
    );
    assert!(texts[0].contains("Reply with a number"));

    assert_eq!(
        harness.type_reply(OPERATOR, "no").await,
        TextAnswer::Handled("Denied: `rm -rf build`".into())
    );
    assert_eq!(
        harness.approvals.wait_for_decision(rx).await,
        ApprovalDecision::Denied
    );
}

#[tokio::test]
async fn failed_native_send_falls_back_to_text() {
    let harness = harness_with(ChannelType::Discord, "chan", &[FRIEND], Recorder {
        fail_interactive: true,
        ..Recorder::default()
    })
    .await;
    harness.ask_approval("deploy").await;
    let texts = harness.outbound.texts().await;
    assert_eq!(texts.len(), 1);
    assert!(texts[0].contains("1. Allow once"));
    assert_eq!(harness.pending_count().await, 1);
}

#[tokio::test]
async fn chat_answers_match_the_web_ui_once_and_always() {
    let harness = harness(ChannelType::Telegram, "42").await;
    for (reply, always, message) in [
        ("1", false, "Allowed once: `MCP tool srv/write`"),
        ("always", true, "Always allowed: `MCP tool srv/write`"),
    ] {
        let (request_id, rx) = harness
            .approvals
            .create_external_request("MCP tool srv/write", Some("chat-session"), None)
            .await;
        harness
            .state
            .channel_prompts
            .ask(
                &harness.state,
                Some("chat-session"),
                build::approval_prompt("MCP tool srv/write", Duration::from_secs(60)),
                PromptHandler::Approval {
                    request_id: request_id.clone(),
                    command: "MCP tool srv/write".into(),
                },
            )
            .await
            .unwrap();
        assert_eq!(
            harness.type_reply(OPERATOR, reply).await,
            TextAnswer::Handled(message.into())
        );
        assert_eq!(
            harness.approvals.wait_for_decision(rx).await,
            ApprovalDecision::Approved
        );
        assert_eq!(harness.approvals.take_always(&request_id).await, always);
    }
    assert!(harness.approvals.allowlist().await.is_empty());

    let (_, rx) = harness.ask_approval("cargo test").await;
    assert_eq!(
        harness.type_reply(OPERATOR, "2").await,
        TextAnswer::Handled("Always allowed: `cargo test`".into())
    );
    harness.approvals.wait_for_decision(rx).await;
    assert_eq!(harness.approvals.allowlist().await, vec!["cargo test"]);

    let (_, rx) = harness.ask_approval("rm -rf /").await;
    assert_eq!(
        harness.type_reply(OPERATOR, "always").await,
        TextAnswer::Handled("Allowed once: `rm -rf /` (it cannot be always-allowed)".into())
    );
    assert_eq!(
        harness.approvals.wait_for_decision(rx).await,
        ApprovalDecision::Approved
    );
    assert_eq!(harness.approvals.allowlist().await, vec!["cargo test"]);
}

#[tokio::test]
async fn approvals_need_an_operator_and_stay_pending_when_refused() {
    let harness = harness(ChannelType::Telegram, "42").await;
    harness.ask_approval("ls").await;
    let TextAnswer::Handled(refusal) = harness.type_reply(FRIEND, "1").await else {
        panic!("expected a refusal");
    };
    assert!(
        refusal.contains("restricted to this bot's operators"),
        "{refusal}"
    );
    assert!(refusal.contains(FRIEND));
    assert_eq!(harness.pending_count().await, 1);
}

#[tokio::test]
async fn unrelated_messages_get_a_reminder_and_pass_through() {
    let harness = harness(ChannelType::Telegram, "42").await;
    harness.ask_approval("ls").await;
    let TextAnswer::Reminder(reminder) = harness.type_reply(OPERATOR, "what is ls?").await else {
        panic!("expected a reminder");
    };
    assert!(reminder.starts_with("A question is still waiting"));
    assert_eq!(harness.pending_count().await, 1);

    let other_chat = target(ChannelType::Telegram, "43");
    assert_eq!(
        harness
            .state
            .channel_prompts
            .answer_text(&harness.state, "1", &other_chat, Some(OPERATOR))
            .await,
        TextAnswer::NotAnswer
    );
}

#[tokio::test]
async fn callbacks_from_another_chat_or_stale_prompts_are_refused() {
    let harness = harness(ChannelType::Telegram, "42").await;
    harness.ask_approval("ls").await;
    let prompt = harness.newest_prompt().await;
    let broker = &harness.state.channel_prompts;

    let other_chat = target(ChannelType::Telegram, "43");
    let response = broker
        .answer_interaction(
            &harness.state,
            &prompt.callback_data(0),
            &other_chat,
            Some(OPERATOR),
        )
        .await;
    assert_eq!(
        response.as_deref(),
        Some("This question belongs to another chat.")
    );

    let response = broker
        .answer_interaction(
            &harness.state,
            "prompt:deadbeef:0",
            &harness.target,
            Some(OPERATOR),
        )
        .await;
    assert_eq!(
        response.as_deref(),
        Some("This question is no longer waiting for an answer.")
    );
    assert!(
        broker
            .answer_interaction(&harness.state, "model_switch:1", &harness.target, None)
            .await
            .is_none()
    );
}

#[tokio::test]
async fn echoed_callback_text_answers_like_a_click() {
    // Teams `imBack` buttons post their callback data as a chat message.
    // Teams chats always count as shared, so approvals are refused there and
    // questions need an explicit allowlist entry.
    let harness = harness(ChannelType::MsTeams, "conv-1").await;
    harness.ask_approval("ls").await;
    let data = harness.newest_prompt().await.callback_data(0);
    let TextAnswer::Handled(refusal) = harness.type_reply(OPERATOR, &data).await else {
        panic!("expected a refusal");
    };
    assert!(refusal.contains("direct chats"), "{refusal}");

    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion =
        serde_json::from_value(json!({"question": "Pick", "options": ["a", "b"]})).unwrap();
    let task = tokio::spawn(async move { asker.ask("chat-session", &question).await });
    while harness.pending_count().await < 2 {
        tokio::task::yield_now().await;
    }
    let data = harness.newest_prompt().await.callback_data(1);
    assert_eq!(
        harness.type_reply(FRIEND, &data).await,
        TextAnswer::Handled("Answer sent: b".into())
    );
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Chose {
        option_index: 1,
        answer: "b".into()
    });
}

#[tokio::test]
async fn approvals_closed_elsewhere_tell_the_chat() {
    let harness = harness(ChannelType::Telegram, "42").await;
    let (request_id, _rx) = harness.ask_approval("make deploy").await;
    harness
        .state
        .channel_prompts
        .close_approval(&harness.state, &request_id, |command| {
            format!("`{command}` expired")
        })
        .await;
    assert_eq!(harness.pending_count().await, 0);
    assert_eq!(harness.outbound.texts().await, vec![
        "`make deploy` expired"
    ]);
    harness
        .state
        .channel_prompts
        .close_approval(&harness.state, &request_id, |_| "again".into())
        .await;
    assert_eq!(harness.outbound.texts().await.len(), 1);
}

#[tokio::test]
async fn sessions_without_a_channel_are_not_asked() {
    let harness = harness(ChannelType::Telegram, "42").await;
    for session in [Some("web-session"), Some("missing"), None] {
        let asked = harness
            .state
            .channel_prompts
            .ask(
                &harness.state,
                session,
                build::approval_prompt("ls", Duration::from_secs(60)),
                PromptHandler::Approval {
                    request_id: "r".into(),
                    command: "ls".into(),
                },
            )
            .await
            .unwrap();
        assert!(!asked);
    }
    assert!(harness.outbound.sent.lock().await.is_empty());
}

#[tokio::test]
async fn elicitations_resolve_from_a_typed_answer() {
    let harness = harness(ChannelType::Whatsapp, "15550001@s.whatsapp.net").await;
    let store = Arc::new(PendingElicitations::new(Duration::from_secs(30)));
    let schema: antre_mcp::ElicitationSchema =
        serde_json::from_value(json!({"properties": {"age": {"type": "integer"}}})).unwrap();
    let (view, rx) = store
        .create("forms", Some("chat-session"), "How old?", schema)
        .await;
    let (prompt, choices) = build::elicitation_prompt(&view);
    harness
        .state
        .channel_prompts
        .ask(
            &harness.state,
            Some("chat-session"),
            prompt,
            PromptHandler::Elicitation {
                store: Arc::clone(&store),
                id: view.id.clone(),
                server: view.server.clone(),
                schema: view.schema.clone(),
                choices,
            },
        )
        .await
        .unwrap();
    let texts = harness.outbound.texts().await;
    assert!(texts[0].starts_with("MCP server 'forms' is asking: How old?"));
    assert!(texts[0].contains("1. Decline"));

    let TextAnswer::Handled(retry) = harness.type_reply(FRIEND, "old enough").await else {
        panic!("expected a validation message");
    };
    assert!(retry.contains("whole number"), "{retry}");
    assert_eq!(
        harness.type_reply(FRIEND, "36").await,
        TextAnswer::Handled("Sent to MCP server 'forms'.".into())
    );
    let result = store.wait(&view.id, rx).await;
    assert_eq!(result.content.unwrap()["age"], json!(36));
}

#[tokio::test]
async fn questions_reject_strangers_and_accept_allowlisted_senders() {
    let harness = harness(ChannelType::Slack, "C123").await;
    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion =
        serde_json::from_value(json!({"question": "Which branch?", "options": ["main", "dev"]}))
            .unwrap();
    let task = tokio::spawn(async move { asker.ask("chat-session", &question).await });
    while harness.pending_count().await == 0 {
        tokio::task::yield_now().await;
    }
    let message = harness.outbound.interactive().await.remove(0);
    assert_eq!(message.button_rows[0].len(), 2);

    let TextAnswer::Handled(refusal) = harness.type_reply(STRANGER, "dev").await else {
        panic!("expected a refusal");
    };
    assert!(refusal.contains("operators or allowlisted users"));
    assert_eq!(
        harness.type_reply(FRIEND, "dev").await,
        TextAnswer::Handled("Answer sent: dev".into())
    );
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Chose {
        option_index: 1,
        answer: "dev".into()
    });
}

#[tokio::test]
async fn open_allowlists_only_answer_questions_in_direct_chats() {
    let harness = harness_with(ChannelType::Telegram, "-1001", &[], Recorder::default()).await;
    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion = serde_json::from_value(json!({"question": "Name?"})).unwrap();
    tokio::spawn(async move { asker.ask("chat-session", &question).await });
    while harness.pending_count().await == 0 {
        tokio::task::yield_now().await;
    }
    let TextAnswer::Handled(refusal) = harness.type_reply(STRANGER, "Ada").await else {
        panic!("expected a refusal");
    };
    assert!(refusal.contains("operators or allowlisted users"));
    assert_eq!(
        harness.type_reply(OPERATOR, "Ada").await,
        TextAnswer::Handled("Answer sent: Ada".into())
    );
}

#[tokio::test]
async fn unanswered_questions_time_out_with_a_notice() {
    let harness = harness(ChannelType::Signal, "+15550001").await;
    let asker =
        GatewayUserAsker::with_timeout(Arc::clone(&harness.state), Duration::from_millis(20));
    let question: UserQuestion = serde_json::from_value(json!({"question": "Name?"})).unwrap();
    assert_eq!(
        asker.ask("chat-session", &question).await.unwrap(),
        UserAnswer::TimedOut
    );
    let texts = harness.outbound.texts().await;
    assert!(texts[0].contains("or type your answer"));
    assert_eq!(texts[1], "No answer in time; the agent goes on without it.");
    assert_eq!(harness.pending_count().await, 0);
}

#[tokio::test]
async fn questions_in_web_sessions_wait_for_the_web_card() {
    let harness = harness(ChannelType::Telegram, "42").await;
    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion = serde_json::from_value(json!({"question": "Name?"})).unwrap();
    let task = tokio::spawn(async move { asker.ask("web-session", &question).await });
    let pending = loop {
        if let Some(pending) = harness.state.web_questions.list(Some("web-session")).pop() {
            break pending;
        }
        tokio::task::yield_now().await;
    };
    assert_eq!(harness.pending_count().await, 0);
    crate::web_questions::cancel_session(&harness.state, "web-session").await;
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Cancelled);
    assert!(harness.state.web_questions.list(None).is_empty());
    assert!(harness.outbound.sent.lock().await.is_empty());
    assert!(!pending.id.is_empty());
}

#[tokio::test]
async fn channel_questions_also_show_on_the_web_and_close_the_chat_when_answered_there() {
    let harness = harness(ChannelType::Telegram, "42").await;
    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion =
        serde_json::from_value(json!({"question": "Which branch?", "options": ["main", "dev"]}))
            .unwrap();
    let task = tokio::spawn(async move { asker.ask("chat-session", &question).await });
    while harness.pending_count().await == 0 {
        tokio::task::yield_now().await;
    }
    let web = harness
        .state
        .web_questions
        .list(Some("chat-session"))
        .remove(0);
    harness
        .state
        .client_registry
        .write()
        .await
        .active_sessions
        .insert("conn".into(), "chat-session".into());
    let params: crate::web_questions::AnswerParams = serde_json::from_value(json!({
        "id": web.id,
        "sessionKey": "chat-session",
        "reply": {"type": "choice", "index": 0}
    }))
    .unwrap();
    crate::web_questions::answer(
        &harness.state,
        &crate::web_questions::Answerer {
            caller: crate::methods::Caller::Interactive,
            conn_id: "conn",
        },
        params,
    )
    .await
    .unwrap();
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Chose {
        option_index: 0,
        answer: "main".into()
    });
    assert_eq!(harness.pending_count().await, 0);
    assert_eq!(harness.outbound.texts().await, vec![
        "Answered in the web UI."
    ]);
}

#[tokio::test]
async fn channel_answers_close_the_web_card() {
    let harness = harness(ChannelType::Telegram, "42").await;
    let asker = GatewayUserAsker::new(Arc::clone(&harness.state));
    let question: UserQuestion = serde_json::from_value(json!({"question": "Name?"})).unwrap();
    let task = tokio::spawn(async move { asker.ask("chat-session", &question).await });
    while harness.pending_count().await == 0 {
        tokio::task::yield_now().await;
    }
    assert_eq!(harness.state.web_questions.list(None).len(), 1);
    assert_eq!(
        harness.type_reply(FRIEND, "Ada").await,
        TextAnswer::Handled("Answer sent: Ada".into())
    );
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Answered {
        answer: "Ada".into()
    });
    assert!(harness.state.web_questions.list(None).is_empty());
}
