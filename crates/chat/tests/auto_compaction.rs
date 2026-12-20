#![allow(clippy::unwrap_used, clippy::expect_used)]

//! Automatic compaction before a turn, through `LiveChatService::send_sync`.

use {
    antre_agents::{
        model::{ChatMessage, CompletionResponse, LlmProvider, StreamEvent, Usage},
        tool_registry::{AgentTool, ToolRegistry},
    },
    antre_channels::{ChannelOutbound, ChannelReplyTarget},
    antre_chat::{ChatRuntime, DisabledModelsStore, LiveChatService},
    antre_providers::{ModelCapabilities, ModelInfo, ProviderRegistry},
    antre_service_traits::{ChatService, NoopMcpService, NoopProjectService, NoopTtsService},
    antre_sessions::{metadata::SqliteSessionMetadata, store::SessionStore},
    async_trait::async_trait,
    serde_json::{Value, json},
    std::{
        pin::Pin,
        sync::{
            Arc, OnceLock, Weak,
            atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
        },
    },
    tokio::sync::{Mutex, MutexGuard, RwLock, Semaphore},
    tokio_stream::Stream,
};

#[path = "auto_compaction/control.rs"]
mod control;
#[path = "auto_compaction/hooks.rs"]
mod hooks;
#[path = "auto_compaction/memory.rs"]
mod memory;
#[path = "auto_compaction/models.rs"]
mod models;
#[path = "auto_compaction/paused.rs"]
mod paused;
#[path = "auto_compaction/prepared.rs"]
mod prepared;

const SESSION: &str = "auto-compaction";
// This integration-test binary owns the process-wide config/data overrides.
static TEST_DIRECTORY: Mutex<Option<tempfile::TempDir>> = Mutex::const_new(None);

struct NoopTool;

#[async_trait]
impl AgentTool for NoopTool {
    fn name(&self) -> &str {
        "noop"
    }

    fn description(&self) -> &str {
        "Does nothing"
    }

    fn parameters_schema(&self) -> Value {
        json!({"type": "object"})
    }

    async fn execute(&self, _params: Value) -> anyhow::Result<Value> {
        Ok(Value::Null)
    }
}

struct TestRuntime {
    events: RwLock<Vec<Value>>,
    tts: NoopTtsService,
    project: NoopProjectService,
    mcp: NoopMcpService,
    chat: OnceLock<Weak<LiveChatService>>,
    memory: antre_memory::runtime::DynMemoryRuntime,
}

impl Default for TestRuntime {
    fn default() -> Self {
        Self {
            events: RwLock::new(Vec::new()),
            tts: NoopTtsService,
            project: NoopProjectService,
            mcp: NoopMcpService,
            chat: OnceLock::new(),
            memory: Arc::new(memory::FakeMemory),
        }
    }
}

impl TestRuntime {
    async fn auto_compact_phases(&self) -> Vec<String> {
        self.events
            .read()
            .await
            .iter()
            .filter(|event| event["state"] == "auto_compact")
            .filter_map(|event| event["phase"].as_str().map(str::to_string))
            .collect()
    }
}

#[async_trait]
impl ChatRuntime for TestRuntime {
    async fn broadcast(&self, topic: &str, payload: Value) {
        if topic == "chat" {
            self.events.write().await.push(payload);
        }
    }

    async fn push_channel_reply(&self, _session: &str, _target: ChannelReplyTarget) {}

    async fn drain_channel_replies(&self, _session: &str) -> Vec<ChannelReplyTarget> {
        Vec::new()
    }

    async fn peek_channel_replies(&self, _session: &str) -> Vec<ChannelReplyTarget> {
        Vec::new()
    }

    async fn push_channel_status_log(&self, _session: &str, _message: String) {}

    async fn drain_channel_status_log(&self, _session: &str) -> Vec<String> {
        Vec::new()
    }

    async fn set_run_error(&self, _run_id: &str, _error: String) {}

    async fn active_session_key(&self, _conn_id: &str) -> Option<String> {
        None
    }

    async fn active_project_id(&self, _conn_id: &str) -> Option<String> {
        None
    }

    fn hostname(&self) -> &str {
        "auto-compaction-test"
    }

    fn sandbox_router(&self) -> Option<&Arc<antre_tools::sandbox::SandboxRouter>> {
        None
    }

    fn memory_manager(&self) -> Option<&antre_memory::runtime::DynMemoryRuntime> {
        Some(&self.memory)
    }

    async fn goal_and_plan(&self, _session: &str) -> Option<String> {
        Some("Plan (1/2 done)".into())
    }

    async fn cached_location(&self) -> Option<antre_config::GeoLocation> {
        None
    }

    async fn tts_overrides(
        &self,
        _session: &str,
        _channel: &str,
    ) -> (
        Option<antre_chat::TtsOverride>,
        Option<antre_chat::TtsOverride>,
    ) {
        (None, None)
    }

    fn channel_outbound(&self) -> Option<Arc<dyn ChannelOutbound>> {
        None
    }

    fn channel_stream_outbound(&self) -> Option<Arc<dyn antre_channels::ChannelStreamOutbound>> {
        None
    }

    fn tts_service(&self) -> &dyn antre_service_traits::TtsService {
        &self.tts
    }

    fn project_service(&self) -> &dyn antre_service_traits::ProjectService {
        &self.project
    }

    fn mcp_service(&self) -> &dyn antre_service_traits::McpService {
        &self.mcp
    }

    async fn chat_service(&self) -> Arc<dyn ChatService> {
        self.chat
            .get()
            .and_then(Weak::upgrade)
            .expect("fixture chat service is alive")
    }

    async fn last_run_error(&self, _run_id: &str) -> Option<String> {
        None
    }

    async fn send_push_notification(
        &self,
        _title: &str,
        _body: &str,
        _url: Option<&str>,
        _session: Option<&str>,
    ) -> antre_chat::error::Result<usize> {
        Ok(0)
    }

    async fn ensure_local_model_cached(&self, _model: &str) -> antre_chat::error::Result<bool> {
        Ok(false)
    }

    async fn connected_nodes(&self) -> Vec<antre_chat::runtime::ConnectedNodeSummary> {
        Vec::new()
    }
}

/// What the fixture's providers do, shared so a test can change it.
struct Behaviour {
    /// Input tokens reported for every turn.
    reported_input: AtomicU32,
    /// Summary requests wait for a permit.
    summaries: Semaphore,
    failing_summaries: AtomicBool,
    /// The next turn request is refused as too long.
    overflow_next_turn: AtomicBool,
    /// Silent memory turns asked for.
    memory_turns: AtomicUsize,
    /// The model of each memory turn and of each summary request.
    memory_models: std::sync::Mutex<Vec<&'static str>>,
    summary_models: std::sync::Mutex<Vec<&'static str>>,
}

impl Default for Behaviour {
    fn default() -> Self {
        Self {
            reported_input: AtomicU32::new(10),
            summaries: Semaphore::new(Semaphore::MAX_PERMITS),
            failing_summaries: AtomicBool::new(false),
            overflow_next_turn: AtomicBool::new(false),
            memory_turns: AtomicUsize::new(0),
            memory_models: std::sync::Mutex::default(),
            summary_models: std::sync::Mutex::default(),
        }
    }
}

fn is_summary_request(text: &str) -> bool {
    text.starts_with("<transcript>") || text.starts_with("Summarize the conversation")
}

struct TestProvider {
    behaviour: Arc<Behaviour>,
    id: &'static str,
    context_window: u32,
    /// Every stream fails like a provider out of credit.
    failing: bool,
    /// Last user message of every request this provider streamed.
    requests: Arc<std::sync::Mutex<Vec<String>>>,
}

#[async_trait]
impl LlmProvider for TestProvider {
    fn name(&self) -> &str {
        "test"
    }

    fn id(&self) -> &str {
        self.id
    }

    fn context_window(&self) -> u32 {
        self.context_window
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[Value],
    ) -> anyhow::Result<CompletionResponse> {
        // Only the silent memory turn does not stream.
        self.behaviour.memory_turns.fetch_add(1, Ordering::SeqCst);
        self.behaviour.memory_models.lock().unwrap().push(self.id);
        anyhow::bail!("nothing to remember")
    }

    fn stream(
        &self,
        messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let last_user = messages.iter().rev().find_map(|message| match message {
            ChatMessage::User {
                content: antre_agents::model::UserContent::Text(text),
                ..
            } => Some(text.clone()),
            _ => None,
        });
        let last_user = last_user.unwrap_or_default();
        let summary = is_summary_request(&last_user);
        if summary {
            self.behaviour.summary_models.lock().unwrap().push(self.id);
        }
        self.requests.lock().unwrap().push(last_user);
        if self.failing {
            return Box::pin(tokio_stream::iter(vec![StreamEvent::Error(
                "HTTP 429 Too Many Requests: insufficient balance".into(),
            )]));
        }
        let behaviour = Arc::clone(&self.behaviour);
        Box::pin(async_stream::stream! {
            if summary {
                behaviour.summaries.acquire().await.unwrap().forget();
                if behaviour.failing_summaries.load(Ordering::SeqCst) {
                    yield StreamEvent::Error("summary model is down".into());
                    return;
                }
                yield StreamEvent::Delta("## Current Work\nNOTES".into());
                yield StreamEvent::Done(Usage::default());
                return;
            }
            if behaviour.overflow_next_turn.swap(false, Ordering::SeqCst) {
                yield StreamEvent::Error("context_length_exceeded: the request is too long".into());
                return;
            }
            yield StreamEvent::Delta("ANSWER".into());
            yield StreamEvent::Done(Usage {
                input_tokens: behaviour.reported_input.load(Ordering::SeqCst),
                output_tokens: 1,
                ..Default::default()
            });
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Failing {
    None,
    /// The session's provider is out of credit; the other one works.
    Session,
    All,
}

struct ExtraModel {
    id: &'static str,
    window: u32,
    failing: bool,
}

struct Fixture {
    directory: MutexGuard<'static, Option<tempfile::TempDir>>,
    session_requests: Arc<std::sync::Mutex<Vec<String>>>,
    summary_requests: Arc<std::sync::Mutex<Vec<String>>>,
    behaviour: Arc<Behaviour>,
    service: Arc<LiveChatService>,
    runtime: Arc<TestRuntime>,
    store: Arc<SessionStore>,
    metadata: Arc<SqliteSessionMetadata>,
}

impl Fixture {
    /// `compaction_toml` is written under `[chat.compaction]` in antre.toml.
    async fn new(context_window: u32, compaction_toml: &str) -> Self {
        Self::with_provider(context_window, compaction_toml, Failing::None).await
    }

    async fn with_provider(context_window: u32, compaction_toml: &str, failing: Failing) -> Self {
        Self::with_models(context_window, compaction_toml, failing, &[]).await
    }

    /// `extra` adds working models to the session's and the summary one.
    async fn with_models(
        context_window: u32,
        compaction_toml: &str,
        failing: Failing,
        extra: &[ExtraModel],
    ) -> Self {
        Self::build(context_window, compaction_toml, failing, extra, None).await
    }

    async fn build(
        context_window: u32,
        compaction_toml: &str,
        failing: Failing,
        extra: &[ExtraModel],
        hooks: Option<Arc<antre_common::hooks::HookRegistry>>,
    ) -> Self {
        let mut directory = TEST_DIRECTORY.lock().await;
        let temporary = tempfile::tempdir().unwrap();
        let config_dir = temporary.path().join("config");
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::write(
            config_dir.join("antre.toml"),
            format!("[chat.compaction]\n{compaction_toml}\n"),
        )
        .unwrap();
        antre_config::set_config_dir(config_dir);
        antre_config::set_data_dir(temporary.path().join("data"));
        let store = Arc::new(SessionStore::new(temporary.path().join("sessions")));
        *directory = Some(temporary);

        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        // Session rows reference projects; the stand-in table lets them exist.
        sqlx::query("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)")
            .execute(&pool)
            .await
            .unwrap();
        SqliteSessionMetadata::init(&pool).await.unwrap();
        let metadata = Arc::new(SqliteSessionMetadata::new(pool));

        let mut registry = ProviderRegistry::empty();
        let behaviour = Arc::new(Behaviour::default());
        let session_requests = Arc::default();
        let summary_requests = Arc::default();
        let session_failing = failing != Failing::None;
        let models = [
            (
                "compaction",
                context_window,
                session_failing,
                &session_requests,
            ),
            (
                "summary",
                context_window,
                failing == Failing::All,
                &summary_requests,
            ),
        ];
        let extra = extra
            .iter()
            .map(|model| (model.id, model.window, model.failing, &summary_requests));
        for (id, context_window, failing, requests) in models.into_iter().chain(extra) {
            registry.register(
                ModelInfo {
                    id: id.into(),
                    provider: "test".into(),
                    display_name: id.into(),
                    created_at: None,
                    recommended: false,
                    capabilities: ModelCapabilities::infer(id),
                },
                Arc::new(TestProvider {
                    behaviour: Arc::clone(&behaviour),
                    id,
                    context_window,
                    failing,
                    requests: Arc::clone(requests),
                }),
            );
        }
        // Without any tool every turn is a plain stream, which never compacts
        // in the middle of a run.
        let mut tools = ToolRegistry::new();
        tools.register(Box::new(NoopTool));
        let runtime = Arc::new(TestRuntime::default());
        let mut service = LiveChatService::new(
            Arc::new(RwLock::new(registry)),
            Arc::new(RwLock::new(DisabledModelsStore::default())),
            runtime.clone(),
            Arc::clone(&store),
            Arc::clone(&metadata),
        )
        .with_config(antre_config::AntreConfig::default())
        .with_tools(Arc::new(RwLock::new(tools)));
        if let Some(hooks) = hooks {
            service = service.with_hooks_arc(hooks);
        }
        let service = Arc::new(service);
        assert!(runtime.chat.set(Arc::downgrade(&service)).is_ok());
        Self {
            directory,
            session_requests,
            summary_requests,
            behaviour,
            service,
            runtime,
            store,
            metadata,
        }
    }

    /// A conversation whose last request the provider reported as
    /// `fresh_input` new tokens plus `cached` tokens read from its cache.
    async fn seed_history(&self, fresh_input: u64, cached: u64) {
        self.seed(fresh_input, cached, false).await;
    }

    /// `public` marks every message as a shared-channel turn, the only
    /// history a public turn sees.
    async fn seed(&self, fresh_input: u64, cached: u64, public: bool) {
        let mark = |mut message: Value, turn: usize| {
            if public {
                message["run_id"] = json!(format!("run-{turn}"));
                message["channel"] = json!({"private_context": false});
            }
            message
        };
        for turn in 0..12 {
            self.store
                .append(
                    SESSION,
                    &mark(
                        json!({"role": "user", "content": format!("question {turn}")}),
                        turn,
                    ),
                )
                .await
                .unwrap();
            self.store
                .append(
                    SESSION,
                    &mark(
                        json!({
                            "role": "assistant",
                            "content": format!("answer {turn}"),
                            "inputTokens": fresh_input,
                            "outputTokens": 50,
                            "cacheReadTokens": cached,
                            "requestInputTokens": fresh_input,
                            "requestOutputTokens": 50,
                            "requestCacheReadTokens": cached,
                        }),
                        turn,
                    ),
                )
                .await
                .unwrap();
        }
    }

    async fn send(&self, extra: Value) {
        let mut params = json!({
            "sessionKey": SESSION,
            "model": "test::compaction",
            "message": "next question",
            "stream_only": true,
        });
        if let (Some(params), Some(extra)) = (params.as_object_mut(), extra.as_object()) {
            params.extend(extra.clone());
        }
        self.service.send_sync(params).await.unwrap();
    }

    async fn stored_messages(&self) -> usize {
        self.store.read(SESSION).await.unwrap().len()
    }

    /// Entries the model sees: from the last compaction boundary on.
    async fn context_messages(&self) -> usize {
        self.store
            .read_context(SESSION)
            .await
            .unwrap()
            .messages
            .len()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        antre_config::clear_config_dir();
        antre_config::clear_data_dir();
        self.directory.take();
    }
}

#[tokio::test]
async fn cached_tokens_trigger_compaction_on_a_cached_conversation() {
    // 3K fresh + 200K cached on a 128K window: the old fresh-only count never fired.
    let fixture = Fixture::new(128_000, "").await;
    fixture.seed_history(3_000, 200_000).await;
    fixture.send(json!({})).await;

    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
    // The model's context shrank, the transcript kept every message.
    assert!(fixture.context_messages().await < 24);
    // 24 seeded + user + boundary + assistant.
    assert_eq!(fixture.stored_messages().await, 27);
}

#[tokio::test]
async fn small_conversations_are_left_alone() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.seed_history(3_000, 20_000).await;
    fixture.send(json!({})).await;

    assert!(fixture.runtime.auto_compact_phases().await.is_empty());
    assert_eq!(fixture.stored_messages().await, 26);
}

#[tokio::test]
async fn stored_tool_results_fill_the_context() {
    // The provider last reported a small request: the results came after it.
    let fixture = Fixture::new(32_000, "").await;
    fixture.seed_history(1_000, 0).await;
    for call in 0..6 {
        let id = format!("call-{call}");
        for entry in [
            json!({"role": "assistant", "content": "", "tool_calls": [
                {"id": id, "type": "function", "function": {"name": "noop", "arguments": "{}"}}
            ]}),
            json!({
                "role": "tool_result", "tool_call_id": id, "tool_name": "noop",
                "success": true, "result": {"stdout": "line ".repeat(6_000)},
            }),
        ] {
            fixture.store.append(SESSION, &entry).await.unwrap();
        }
    }
    fixture.send(json!({})).await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
}

#[tokio::test]
async fn a_1m_window_compacts_at_the_default_ceiling() {
    let fixture = Fixture::new(1_000_000, "").await;
    fixture.seed_history(3_000, 450_000).await;
    fixture.send(json!({})).await;

    let events = fixture.runtime.events.read().await;
    let start = events
        .iter()
        .find(|event| event["state"] == "auto_compact" && event["phase"] == "start")
        .expect("auto-compaction started");
    assert_eq!(start["compactThreshold"], 400_000);
    assert_eq!(start["compactCeiling"], 400_000);
}

#[tokio::test]
async fn a_disabled_ceiling_waits_for_the_window() {
    let fixture = Fixture::new(1_000_000, "max_context_tokens = 0").await;
    fixture.seed_history(3_000, 450_000).await;
    fixture.send(json!({})).await;

    assert!(fixture.runtime.auto_compact_phases().await.is_empty());
}

#[tokio::test]
async fn public_channel_sessions_compact_too() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.seed(3_000, 200_000, true).await;
    fixture.send(json!({"_private_context": false})).await;

    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
    assert!(fixture.context_messages().await < 24);
}

#[tokio::test]
async fn chat_context_reports_the_trigger() {
    let fixture = Fixture::new(1_000_000, "max_context_tokens = 300000").await;
    fixture.seed_history(3_000, 20_000).await;
    let context = fixture
        .service
        .context(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    let usage = &context["tokenUsage"];
    assert_eq!(usage["compactThreshold"], 300_000);
    assert_eq!(usage["compactCeiling"], 300_000);
    assert_eq!(usage["estimatedNextInputTokens"], 23_050);
}

#[tokio::test]
async fn chat_context_estimates_from_what_the_model_sees_after_compaction() {
    let fixture = Fixture::new(1_000_000, "").await;
    fixture.seed_history(3_000, 200_000).await;
    let before = fixture
        .service
        .context(json!({"_session_key": SESSION}))
        .await
        .unwrap()["tokenUsage"]
        .clone();
    assert_eq!(before["estimatedNextInputTokens"], 203_050);

    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();

    let after = fixture
        .service
        .context(json!({"_session_key": SESSION}))
        .await
        .unwrap()["tokenUsage"]
        .clone();
    let estimate = after["estimatedNextInputTokens"].as_u64().unwrap();
    assert!(estimate < 10_000, "estimate after compaction: {estimate}");
    // Session totals still count every request of the transcript.
    assert_eq!(after["inputTokens"], before["inputTokens"]);
}

#[tokio::test]
async fn a_failing_summary_model_still_compacts_and_says_why() {
    let fixture = Fixture::with_provider(128_000, "mode = \"llm_replace\"", Failing::All).await;
    fixture.seed_history(3_000, 20_000).await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();

    assert!(fixture.context_messages().await < 24);
    let events = fixture.runtime.events.read().await;
    let done = events
        .iter()
        .find(|event| event["state"] == "compact" && event["phase"] == "done")
        .expect("compaction finished");
    assert_eq!(done["mode"], "deterministic");
    let reason = done["fallbackReason"].as_str().unwrap();
    assert!(reason.contains("insufficient balance"), "{reason}");
}

#[tokio::test]
async fn compact_uses_the_chosen_model_and_instructions() {
    let fixture = Fixture::new(128_000, "mode = \"llm_replace\"").await;
    fixture.seed_history(3_000, 20_000).await;
    fixture
        .service
        .compact(json!({
            "_session_key": SESSION,
            "model": "test::summary",
            "instructions": "keep the failing test names",
        }))
        .await
        .unwrap();

    // The chosen model summarizes, not the session's, and gets the instructions.
    let session = fixture.session_requests.lock().unwrap().clone();
    let requests = fixture.summary_requests.lock().unwrap();
    assert!(
        session.is_empty(),
        "session: {session:?} summary: {requests:?}"
    );
    assert!(
        requests
            .iter()
            .any(|text| text.contains("keep the failing test names")),
        "{requests:?}"
    );
}

#[tokio::test]
async fn auxiliary_compaction_model_is_the_default() {
    let fixture = Fixture::new(
        128_000,
        "mode = \"llm_replace\"\n[auxiliary]\ncompaction = \"test::summary\"",
    )
    .await;
    fixture.seed_history(3_000, 20_000).await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    assert!(fixture.session_requests.lock().unwrap().is_empty());
    assert_eq!(fixture.summary_requests.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_failing_session_provider_hands_compaction_to_the_next_one() {
    let fixture = Fixture::with_provider(128_000, "mode = \"llm_replace\"", Failing::Session).await;
    fixture.seed_history(3_000, 20_000).await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();

    assert_eq!(fixture.session_requests.lock().unwrap().len(), 1);
    assert_eq!(fixture.summary_requests.lock().unwrap().len(), 1);
    let events = fixture.runtime.events.read().await;
    let done = events
        .iter()
        .find(|event| event["state"] == "compact" && event["phase"] == "done")
        .expect("compaction finished");
    assert_eq!(done["mode"], "llm_replace");
    assert!(done.get("fallbackReason").is_none());
}
