#![allow(clippy::unwrap_used, clippy::expect_used)]

//! Automatic compaction before a turn, through `LiveChatService::send_sync`.

use {
    antre_agents::model::{ChatMessage, CompletionResponse, LlmProvider, StreamEvent, Usage},
    antre_channels::{ChannelOutbound, ChannelReplyTarget},
    antre_chat::{ChatRuntime, DisabledModelsStore, LiveChatService},
    antre_providers::{ModelCapabilities, ModelInfo, ProviderRegistry},
    antre_service_traits::{ChatService, NoopMcpService, NoopProjectService, NoopTtsService},
    antre_sessions::{metadata::SqliteSessionMetadata, store::SessionStore},
    async_trait::async_trait,
    serde_json::{Value, json},
    std::{
        pin::Pin,
        sync::{Arc, OnceLock, Weak},
    },
    tokio::sync::{Mutex, MutexGuard, RwLock},
    tokio_stream::Stream,
};

const SESSION: &str = "auto-compaction";
// This integration-test binary owns the process-wide config/data overrides.
static TEST_DIRECTORY: Mutex<Option<tempfile::TempDir>> = Mutex::const_new(None);

struct TestRuntime {
    events: RwLock<Vec<Value>>,
    tts: NoopTtsService,
    project: NoopProjectService,
    mcp: NoopMcpService,
    chat: OnceLock<Weak<LiveChatService>>,
}

impl Default for TestRuntime {
    fn default() -> Self {
        Self {
            events: RwLock::new(Vec::new()),
            tts: NoopTtsService,
            project: NoopProjectService,
            mcp: NoopMcpService,
            chat: OnceLock::new(),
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
        None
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

struct TestProvider {
    context_window: u32,
    /// Every stream fails like a provider out of credit.
    failing: bool,
}

#[async_trait]
impl LlmProvider for TestProvider {
    fn name(&self) -> &str {
        "test"
    }

    fn id(&self) -> &str {
        "compaction"
    }

    fn context_window(&self) -> u32 {
        self.context_window
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("auto-compaction tests use streaming")
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        if self.failing {
            return Box::pin(tokio_stream::iter(vec![StreamEvent::Error(
                "HTTP 429 Too Many Requests: insufficient balance".into(),
            )]));
        }
        let usage = Usage {
            input_tokens: 10,
            output_tokens: 1,
            ..Default::default()
        };
        Box::pin(tokio_stream::iter(vec![
            StreamEvent::Delta("ANSWER".into()),
            StreamEvent::Done(usage),
        ]))
    }
}

struct Fixture {
    directory: MutexGuard<'static, Option<tempfile::TempDir>>,
    service: Arc<LiveChatService>,
    runtime: Arc<TestRuntime>,
    store: Arc<SessionStore>,
}

impl Fixture {
    /// `compaction_toml` is written under `[chat.compaction]` in antre.toml.
    async fn new(context_window: u32, compaction_toml: &str) -> Self {
        Self::with_provider(context_window, compaction_toml, false).await
    }

    async fn with_provider(context_window: u32, compaction_toml: &str, failing: bool) -> Self {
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
        registry.register(
            ModelInfo {
                id: "compaction".into(),
                provider: "test".into(),
                display_name: "Compaction test".into(),
                created_at: None,
                recommended: false,
                capabilities: ModelCapabilities::infer("compaction"),
            },
            Arc::new(TestProvider {
                context_window,
                failing,
            }),
        );
        let runtime = Arc::new(TestRuntime::default());
        let service = Arc::new(
            LiveChatService::new(
                Arc::new(RwLock::new(registry)),
                Arc::new(RwLock::new(DisabledModelsStore::default())),
                runtime.clone(),
                Arc::clone(&store),
                metadata,
            )
            .with_config(antre_config::AntreConfig::default()),
        );
        assert!(runtime.chat.set(Arc::downgrade(&service)).is_ok());
        Self {
            directory,
            service,
            runtime,
            store,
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
    // 24 seeded messages were compacted before the new turn was appended.
    assert!(fixture.stored_messages().await < 24);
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
    assert!(fixture.stored_messages().await < 24);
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
async fn a_failing_summary_model_still_compacts_and_says_why() {
    let fixture = Fixture::with_provider(128_000, "mode = \"llm_replace\"", true).await;
    fixture.seed_history(3_000, 20_000).await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();

    assert!(fixture.stored_messages().await < 24);
    let events = fixture.runtime.events.read().await;
    let done = events
        .iter()
        .find(|event| event["state"] == "compact" && event["phase"] == "done")
        .expect("compaction finished");
    assert_eq!(done["mode"], "deterministic");
    let reason = done["fallbackReason"].as_str().unwrap();
    assert!(reason.contains("insufficient balance"), "{reason}");
}
