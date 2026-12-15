//! A session's lane (its single run permit and its FIFO) must always be
//! released and drained when a run ends, whatever routed the messages.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    antre_agents::model::{
        ChatMessage, CompletionResponse, LlmProvider, StreamEvent, Usage, UserContent,
    },
    antre_channels::{ChannelOutbound, ChannelReplyTarget},
    antre_chat::{ChatRuntime, DisabledModelsStore, LiveChatService},
    antre_providers::{ModelCapabilities, ModelInfo, ProviderRegistry},
    antre_service_traits::{ChatService, NoopMcpService, NoopProjectService, NoopTtsService},
    antre_sessions::{metadata::SqliteSessionMetadata, store::SessionStore},
    async_trait::async_trait,
    serde_json::{Value, json},
    std::{
        collections::HashMap,
        pin::Pin,
        sync::{Arc, OnceLock, Weak},
        time::Duration,
    },
    tokio::sync::{Mutex, MutexGuard, RwLock, Semaphore},
    tokio_stream::Stream,
};

const SESSION: &str = "oc:main:lane-test";
const CONN: &str = "conn-1";
// This integration-test binary owns the process-wide config/data overrides.
static TEST_DIRECTORY: Mutex<Option<tempfile::TempDir>> = Mutex::const_new(None);

struct TestRuntime {
    /// Which session each WebSocket connection has open.
    connections: RwLock<HashMap<String, String>>,
    broadcasts: RwLock<Vec<Value>>,
    tts: NoopTtsService,
    project: NoopProjectService,
    mcp: NoopMcpService,
    chat: OnceLock<Weak<LiveChatService>>,
}

impl Default for TestRuntime {
    fn default() -> Self {
        Self {
            connections: RwLock::new(HashMap::new()),
            broadcasts: RwLock::new(Vec::new()),
            tts: NoopTtsService,
            project: NoopProjectService,
            mcp: NoopMcpService,
            chat: OnceLock::new(),
        }
    }
}

#[async_trait]
impl ChatRuntime for TestRuntime {
    async fn broadcast(&self, _topic: &str, payload: Value) {
        self.broadcasts.write().await.push(payload);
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

    async fn active_session_key(&self, conn_id: &str) -> Option<String> {
        self.connections.read().await.get(conn_id).cloned()
    }

    async fn active_project_id(&self, _conn_id: &str) -> Option<String> {
        None
    }

    fn hostname(&self) -> &str {
        "session-lane-test"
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

/// Answers `answer`, except that a message containing `HOLD` streams nothing
/// until the test releases it, `PANIC` then panics and `FAIL` fails.
struct TestProvider {
    id: &'static str,
    answer: &'static str,
    started: Arc<Semaphore>,
    release: Arc<Semaphore>,
}

#[async_trait]
impl LlmProvider for TestProvider {
    fn name(&self) -> &str {
        "test"
    }

    fn id(&self) -> &str {
        self.id
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("session lane tests use streaming")
    }

    fn stream(
        &self,
        messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let text = match messages.last() {
            Some(ChatMessage::User {
                content: UserContent::Text(text),
                ..
            }) => text.clone(),
            _ => String::new(),
        };
        let started = Arc::clone(&self.started);
        let release = Arc::clone(&self.release);
        let answer = self.answer;
        Box::pin(async_stream::stream! {
            if text.contains("HOLD") {
                started.add_permits(1);
                release.acquire().await.unwrap().forget();
            }
            assert!(!text.contains("PANIC"), "provider panicked on purpose");
            if text.contains("FAIL") {
                yield StreamEvent::Error("HTTP 500: provider down".into());
                return;
            }
            yield StreamEvent::Delta(answer.into());
            yield StreamEvent::Done(Usage { output_tokens: 1, ..Default::default() });
        })
    }
}

struct Fixture {
    _directory: MutexGuard<'static, Option<tempfile::TempDir>>,
    service: Arc<LiveChatService>,
    runtime: Arc<TestRuntime>,
    started: Arc<Semaphore>,
    release: Arc<Semaphore>,
}

impl Fixture {
    async fn new() -> Self {
        let mut directory = TEST_DIRECTORY.lock().await;
        let temporary = tempfile::tempdir().unwrap();
        let session_path = temporary.path().join("sessions");
        antre_config::set_config_dir(temporary.path().join("config"));
        antre_config::set_data_dir(temporary.path().join("data"));
        *directory = Some(temporary);
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)")
            .execute(&pool)
            .await
            .unwrap();
        SqliteSessionMetadata::init(&pool).await.unwrap();
        let started = Arc::new(Semaphore::new(0));
        let release = Arc::new(Semaphore::new(0));
        let mut registry = ProviderRegistry::empty();
        for (id, answer) in [("lane", "ANSWER"), ("other", "OTHER")] {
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
                    id,
                    answer,
                    started: Arc::clone(&started),
                    release: Arc::clone(&release),
                }),
            );
        }
        let runtime = Arc::new(TestRuntime::default());
        let service = Arc::new(
            LiveChatService::new(
                Arc::new(RwLock::new(registry)),
                Arc::new(RwLock::new(DisabledModelsStore::default())),
                runtime.clone(),
                Arc::new(SessionStore::new(session_path)),
                Arc::new(SqliteSessionMetadata::new(pool)),
            )
            .with_config(antre_config::AntreConfig::default()),
        );
        assert!(runtime.chat.set(Arc::downgrade(&service)).is_ok());
        Self {
            _directory: directory,
            service,
            runtime,
            started,
            release,
        }
    }

    /// A web message: the browser names no session, its connection does.
    fn web_params(text: &str) -> Value {
        json!({"_conn_id": CONN, "model": "test::lane", "text": text, "stream_only": true})
    }

    async fn wait_started(&self) {
        tokio::time::timeout(Duration::from_secs(5), self.started.acquire())
            .await
            .unwrap()
            .unwrap()
            .forget();
    }

    fn session_params(text: &str, model: &str) -> Value {
        json!({"sessionKey": SESSION, "model": model, "text": text, "stream_only": true})
    }

    async fn messages(&self, session: &str, role: &str) -> Vec<Value> {
        self.service
            .history(json!({ "sessionKey": session }))
            .await
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .filter(|message| message["role"] == role)
            .cloned()
            .collect()
    }

    async fn user_texts(&self, session: &str) -> Vec<String> {
        self.messages(session, "user")
            .await
            .iter()
            .filter_map(|message| message["content"].as_str().map(String::from))
            .collect()
    }

    async fn is_active(&self, session: &str) -> bool {
        self.service
            .peek(json!({ "sessionKey": session }))
            .await
            .unwrap()["active"]
            == true
    }

    /// Wait until the session has answered `count` user messages and is idle.
    async fn wait_answered(&self, session: &str, count: usize) {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if self.user_texts(session).await.len() >= count && !self.is_active(session).await {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{session} never answered {count} messages"));
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        antre_config::clear_config_dir();
        antre_config::clear_data_dir();
    }
}

/// Production incident: a web message queued behind a run was replayed after
/// its browser tab had closed. With no connection left to name its session it
/// ran in `main`, the real session's queue was left with nobody to drain it,
/// and the session stayed "active" for good.
#[tokio::test]
async fn a_queued_message_replays_in_its_own_session_after_its_tab_closed() {
    let fixture = Fixture::new().await;
    fixture
        .runtime
        .connections
        .write()
        .await
        .insert(CONN.into(), SESSION.into());

    fixture
        .service
        .send(Fixture::web_params("HOLD first"))
        .await
        .unwrap();
    fixture.wait_started().await;
    let queued = fixture
        .service
        .send(Fixture::web_params("second"))
        .await
        .unwrap();
    assert_eq!(queued["queued"], true);

    // The tab closes before the run ends.
    fixture.runtime.connections.write().await.clear();
    fixture.release.add_permits(1);

    fixture.wait_answered(SESSION, 2).await;
    assert_eq!(fixture.user_texts(SESSION).await, ["HOLD first", "second"]);
    assert!(fixture.user_texts("main").await.is_empty());

    // And the session takes new messages straight away.
    let next = fixture
        .service
        .send(Fixture::session_params("third", "test::lane"))
        .await
        .unwrap();
    assert!(next["runId"].is_string(), "{next}");
}

/// A run that panics never reaches its own cleanup; the session must not stay
/// busy, and what queued behind it is still answered.
#[tokio::test]
async fn a_panicking_run_releases_its_session() {
    let fixture = Fixture::new().await;
    fixture
        .service
        .send(Fixture::session_params("HOLD PANIC", "test::lane"))
        .await
        .unwrap();
    fixture.wait_started().await;
    let queued = fixture
        .service
        .send(Fixture::session_params("after the crash", "test::lane"))
        .await
        .unwrap();
    assert_eq!(queued["queued"], true);
    fixture.release.add_permits(1);

    fixture.wait_answered(SESSION, 2).await;
    let assistants = fixture.messages(SESSION, "assistant").await;
    assert_eq!(assistants.last().unwrap()["content"], "ANSWER");
    let crashed = fixture
        .runtime
        .broadcasts
        .read()
        .await
        .iter()
        .any(|payload| payload["error"]["type"] == "run_crashed");
    assert!(crashed, "the user is told the reply failed");
}

/// The model picked with a new message applies to it, after a failed run and
/// when the message had to wait in the queue.
#[tokio::test]
async fn a_new_model_applies_to_the_next_message_after_a_failure() {
    let fixture = Fixture::new().await;
    let failed = fixture
        .service
        .send_sync(Fixture::session_params("FAIL", "test::lane"))
        .await;
    assert!(failed.is_err());

    fixture
        .service
        .send_sync(Fixture::session_params("switch", "test::other"))
        .await
        .unwrap();
    let last = fixture.messages(SESSION, "assistant").await;
    assert_eq!(last.last().unwrap()["content"], "OTHER");

    // Queued behind a run on the first model, the switch still holds.
    fixture
        .service
        .send(Fixture::session_params("HOLD", "test::lane"))
        .await
        .unwrap();
    fixture.wait_started().await;
    fixture
        .service
        .send(Fixture::session_params("queued switch", "test::other"))
        .await
        .unwrap();
    fixture.release.add_permits(1);
    fixture.wait_answered(SESSION, 4).await;
    let answers: Vec<Value> = fixture
        .messages(SESSION, "assistant")
        .await
        .iter()
        .map(|message| message["content"].clone())
        .collect();
    assert_eq!(answers[answers.len() - 2..], [
        json!("ANSWER"),
        json!("OTHER")
    ]);
}

/// Stop on a session with nothing running is harmless and says so.
#[tokio::test]
async fn stop_on_an_idle_session_recovers_nothing() {
    let fixture = Fixture::new().await;
    let stopped = fixture
        .service
        .abort(json!({ "sessionKey": SESSION }))
        .await
        .unwrap();
    assert_eq!(stopped["aborted"], false);
    assert_eq!(stopped["recovered"], false);
}

/// "Stop and send": the waiting message goes first once the reply stops.
#[tokio::test]
async fn stop_and_send_answers_the_chosen_message_next() {
    let fixture = Fixture::new().await;
    fixture
        .service
        .send(Fixture::session_params("HOLD", "test::lane"))
        .await
        .unwrap();
    fixture.wait_started().await;
    for (seq, text) in [(1, "later"), (2, "now")] {
        let mut params = Fixture::session_params(text, "test::lane");
        params["_seq"] = json!(seq);
        fixture.service.send(params).await.unwrap();
    }
    fixture
        .service
        .steer(json!({ "sessionKey": SESSION, "seq": 2 }))
        .await
        .unwrap();
    fixture.wait_answered(SESSION, 3).await;
    assert_eq!(fixture.user_texts(SESSION).await, ["HOLD", "now", "later"]);
}
