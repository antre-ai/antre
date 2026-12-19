//! A session's lane (its single run permit and its FIFO) must always be
//! released and drained when a run ends, whatever routed the messages.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    antre_agents::{
        model::{
            AccountRef, ChatMessage, CompletionResponse, LlmProvider, StreamEvent, Usage,
            UserContent,
        },
        provider_accounts::{AccountPool, PoolAccount},
        provider_error::{LimitScope, ProviderError, ProviderFailure, QuotaWindow, Refusal},
    },
    antre_channels::{ChannelOutbound, ChannelReplyTarget},
    antre_chat::{ChatRuntime, DisabledModelsStore, LiveChatService, runtime::RunOutcome},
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
const CHAIN_REFUSAL: &str = r#"all providers in failover chain failed: openai: HTTP 401 {"error":{"message":"bad key sk-secret"}}; zai-code: HTTP 503 https://api.test/?key=sk-secret"#;

const KIMI_REFUSAL: &str = r#"HTTP 429 Too Many Requests: {"error":{"message":"You've reached your 5-hour usage limit.","type":"exceeded_current_quota_error"}}"#;
// This integration-test binary owns the process-wide config/data overrides.
static TEST_DIRECTORY: Mutex<Option<tempfile::TempDir>> = Mutex::const_new(None);

struct TestRuntime {
    /// Which session each WebSocket connection has open.
    connections: RwLock<HashMap<String, String>>,
    broadcasts: RwLock<Vec<Value>>,
    run_errors: RwLock<HashMap<String, String>>,
    outcomes: RwLock<Vec<RunOutcome>>,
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
            run_errors: RwLock::new(HashMap::new()),
            outcomes: RwLock::new(Vec::new()),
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

    async fn set_run_error(&self, run_id: &str, error: String) {
        self.run_errors.write().await.insert(run_id.into(), error);
    }

    async fn on_run_finished(&self, _session_key: &str, outcome: &RunOutcome) {
        self.outcomes.write().await.push(outcome.clone());
    }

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

    async fn last_run_error(&self, run_id: &str) -> Option<String> {
        self.run_errors.read().await.get(run_id).cloned()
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
/// `QUOTA` is refused like Kimi does, and `FAR` with a reset days away.
/// `BROKEN` fails like a whole chain, `MIXED` with one provider out of quota.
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
            if text.contains("BROKEN") {
                let refusal = |provider: &str, error| Refusal { provider: provider.into(), account: None, error };
                let mut refusals = vec![
                    refusal("openai", ProviderError::Auth),
                    refusal("zai-code", ProviderError::Server { status: 503 }),
                ];
                if text.contains("MIXED") {
                    refusals.push(refusal("kimi-code", ProviderError::QuotaExhausted {
                        resets_at: None,
                        window: QuotaWindow::Rolling5h,
                    }));
                }
                yield StreamEvent::Failure(ProviderFailure::from_refusals(refusals, CHAIN_REFUSAL));
                return;
            }
            if text.contains("QUOTA") {
                let resets_at = text
                    .contains("FAR")
                    .then(|| time::OffsetDateTime::now_utc() + time::Duration::days(3));
                yield StreamEvent::Failure(ProviderFailure::new(
                    ProviderError::QuotaExhausted { resets_at, window: QuotaWindow::Rolling5h },
                    "kimi-code",
                    KIMI_REFUSAL,
                ));
                return;
            }
            yield StreamEvent::Delta(answer.into());
            yield StreamEvent::Done(Usage { output_tokens: 1, ..Default::default() });
        })
    }
}

/// The account `slug` of a pool, answering with `provider`.
fn pooled(slug: &str, provider: Arc<dyn LlmProvider>) -> PoolAccount {
    PoolAccount {
        account: AccountRef {
            id: format!("acc_{slug}"),
            slug: slug.into(),
            label: format!("My {slug}"),
        },
        provider,
    }
}

/// An account that is always at its rate limit.
struct LimitedProvider;

#[async_trait]
impl LlmProvider for LimitedProvider {
    fn name(&self) -> &str {
        "test"
    }

    fn id(&self) -> &str {
        "limited"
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
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Failure(
            ProviderFailure::new(
                ProviderError::RateLimited {
                    retry_after: None,
                    scope: LimitScope::Requests,
                },
                "test",
                "slow down",
            ),
        )))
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
        let started = Arc::new(Semaphore::new(0));
        let release = Arc::new(Semaphore::new(0));
        let mut registry = ProviderRegistry::empty();
        let info = |id: &str| ModelInfo {
            id: id.into(),
            provider: "test".into(),
            display_name: id.into(),
            created_at: None,
            recommended: false,
            capabilities: ModelCapabilities::infer(id),
        };
        let provider = |id, answer| {
            Arc::new(TestProvider {
                id,
                answer,
                started: Arc::clone(&started),
                release: Arc::clone(&release),
            })
        };
        for (id, answer) in [
            ("lane", "ANSWER"),
            ("other", "OTHER"),
            ("no-reset", "ANSWER"),
            ("far-reset", "ANSWER"),
        ] {
            registry.register(info(id), provider(id, answer));
        }
        let pools = [
            ("steady", vec![
                pooled("steady_first", provider("steady", "FROM FIRST")),
                pooled("steady_second", provider("steady", "FROM SECOND")),
            ]),
            ("rotating", vec![
                pooled("rotating_first", Arc::new(LimitedProvider)),
                pooled("rotating_second", provider("rotating", "FROM SECOND")),
            ]),
        ];
        for (id, accounts) in pools {
            let pool = AccountPool::new("test", accounts).unwrap();
            registry.register(info(id), Arc::new(pool));
        }
        Self::with_registry(registry, started, release).await
    }

    async fn with_registry(
        registry: ProviderRegistry,
        started: Arc<Semaphore>,
        release: Arc<Semaphore>,
    ) -> Self {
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
        let runtime = Arc::new(TestRuntime::default());
        // Providers out of quota are skipped process-wide: without failover a
        // refused model stays the business of its own test.
        let failover = antre_config::schema::FailoverConfig {
            enabled: false,
            ..Default::default()
        };
        let service = Arc::new(
            LiveChatService::new(
                Arc::new(RwLock::new(registry)),
                Arc::new(RwLock::new(DisabledModelsStore::default())),
                runtime.clone(),
                Arc::new(SessionStore::new(session_path)),
                Arc::new(SqliteSessionMetadata::new(pool)),
            )
            .with_failover(failover)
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
                // A queued message is stored before its run starts: only a reply
                // at the end of the history shows the last one was answered.
                let history = self
                    .service
                    .history(json!({ "sessionKey": session }))
                    .await
                    .unwrap();
                let messages = history.as_array().unwrap();
                let sent = messages
                    .iter()
                    .filter(|message| message["role"] == "user")
                    .count();
                if sent >= count
                    && messages
                        .last()
                        .is_some_and(|last| last["role"] == "assistant")
                    && !self.is_active(session).await
                {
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

    // And the session still answers. The last run may be releasing the lane, so
    // this message can start at once or queue behind it.
    fixture
        .service
        .send(Fixture::session_params("third", "test::lane"))
        .await
        .unwrap();
    fixture.wait_answered(SESSION, 3).await;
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

/// What each reply says and which account it names.
async fn replies(fixture: &Fixture) -> Vec<(String, String, String)> {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
    fixture
        .messages(SESSION, "assistant")
        .await
        .iter()
        .map(|message| {
            (
                text(&message["content"]),
                text(&message["accountId"]),
                text(&message["accountLabel"]),
            )
        })
        .collect()
}

fn reply(answer: &str, slug: &str) -> (String, String, String) {
    (answer.into(), format!("acc_{slug}"), format!("My {slug}"))
}

#[tokio::test]
async fn a_reply_names_the_account_that_answered_with_and_without_a_rotation() {
    let fixture = Fixture::new().await;
    for model in ["test::steady", "test::rotating"] {
        fixture
            .service
            .send_sync(Fixture::session_params("hello", model))
            .await
            .unwrap();
    }
    assert_eq!(replies(&fixture).await, [
        reply("FROM FIRST", "steady_first"),
        reply("FROM SECOND", "rotating_second"),
    ]);
    let finals: Vec<Value> = fixture
        .runtime
        .broadcasts
        .read()
        .await
        .iter()
        .filter(|payload| payload["state"] == "final")
        .map(|payload| payload["accountLabel"].clone())
        .collect();
    assert_eq!(finals, ["My steady_first", "My rotating_second"]);
}

/// Answers "FROM <key>", and refuses the key `lane_work` over its rate limit
/// when the conversation says LIMIT.
async fn completions(headers: axum::http::HeaderMap, body: String) -> axum::response::Response {
    use axum::response::IntoResponse;

    let key = headers["authorization"].to_str().unwrap();
    let key = key.trim_start_matches("Bearer ");
    if key == "lane_work" && body.contains("LIMIT") {
        return (axum::http::StatusCode::TOO_MANY_REQUESTS, "slow down").into_response();
    }
    let chunk = json!({ "choices": [{
        "index": 0, "delta": { "content": format!("FROM {key}") }, "finish_reason": "stop",
    }]});
    (
        [("content-type", "text/event-stream")],
        format!("data: {chunk}\n\ndata: [DONE]\n\n"),
    )
        .into_response()
}

/// A session keeps the account it was given until told otherwise, and one that
/// was deleted gives way to Automatic with a single notice.
#[tokio::test]
async fn the_chosen_account_answers() {
    use antre_config::schema::{
        ProviderAccount, ProviderEntry, ProvidersConfig, RemovedProviderAccount,
    };

    const MODEL: &str = "deepseek::deepseek-chat";
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = axum::Router::new().fallback(completions);
    let server = tokio::spawn(async move { axum::serve(listener, app).await });
    let account = |slug: &str| ProviderAccount {
        id: slug.into(),
        uid: Some(format!("acc_{slug}")),
        label: Some(format!("My {slug}")),
        api_key: Some(secrecy::SecretString::from(slug.to_string())),
        ..Default::default()
    };
    let config = ProvidersConfig {
        offered: vec!["deepseek".into()],
        accounts_resolved: true,
        providers: HashMap::from([("deepseek".into(), ProviderEntry {
            models: vec!["deepseek-chat".into()],
            fetch_models: false,
            base_url: Some(format!("http://{address}")),
            accounts: vec![account("lane_work"), account("lane_home")],
            ..Default::default()
        })]),
        removed_accounts: HashMap::from([("acc_lane_old".into(), RemovedProviderAccount {
            provider: "deepseek".into(),
            label: "Old".into(),
        })]),
        ..Default::default()
    };
    let registry = ProviderRegistry::from_config_with_static_catalogs(
        &config,
        &HashMap::new(),
        HashMap::new(),
    );
    let fixture = Fixture::with_registry(
        registry,
        Arc::new(Semaphore::new(0)),
        Arc::new(Semaphore::new(0)),
    )
    .await;
    let send = async |text: &str, account: Option<Value>| {
        let mut params = Fixture::session_params(text, MODEL);
        if let Some(account) = account {
            params["accountId"] = account;
        }
        fixture.service.send_sync(params).await
    };
    send("chosen", Some(json!("lane_home"))).await.unwrap();
    send("kept", None).await.unwrap();
    send("automatic", Some(Value::Null)).await.unwrap();
    let unknown = send("unknown", Some(json!("nobody"))).await.unwrap_err();
    assert!(
        unknown.to_string().contains("unknown account 'nobody'"),
        "{unknown}"
    );
    send("rotated LIMIT", None).await.unwrap();
    assert_eq!(replies(&fixture).await, [
        reply("FROM lane_home", "lane_home"),
        reply("FROM lane_home", "lane_home"),
        reply("FROM lane_work", "lane_work"),
        reply("FROM lane_home", "lane_home"),
    ]);
    server.abort();
}

/// A goal turn refused over a quota whose reset nobody knows is parked: the
/// goal hears neither a failure nor a completion, and the run is tried later.
#[tokio::test]
async fn a_quota_without_a_reset_parks_the_run_with_and_without_tools() {
    let fixture = Fixture::new().await;
    for stream_only in [true, false] {
        fixture.runtime.outcomes.write().await.clear();
        fixture.runtime.broadcasts.write().await.clear();
        let mut params = Fixture::session_params("QUOTA", "test::no-reset");
        params["stream_only"] = json!(stream_only);
        params["sessionKey"] = json!(format!("{SESSION}:{stream_only}"));
        fixture.service.send(params.clone()).await.unwrap();
        let session = params["sessionKey"].as_str().unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while fixture.runtime.outcomes.read().await.is_empty() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(
            fixture.runtime.outcomes.read().await.as_slice(),
            [RunOutcome::Parked],
            "stream_only={stream_only}"
        );
        assert!(antre_chat::quota_wait::pending(session).is_some());
        let broadcasts = fixture.runtime.broadcasts.read().await.clone();
        let waiting = broadcasts
            .iter()
            .find(|payload| payload["state"] == "quota_wait" && payload["sessionKey"] == session)
            .unwrap();
        assert_eq!(waiting["resetsAt"], Value::Null);
        assert!(waiting["nextAttemptAt"].is_i64());
        assert!(antre_chat::quota_wait::cancel(session));
    }
}

/// A quota that resets too late to wait for fails the run in plain words.
#[tokio::test]
async fn a_quota_too_far_away_fails_without_the_raw_answer() {
    let fixture = Fixture::new().await;
    for stream_only in [true, false] {
        fixture.runtime.run_errors.write().await.clear();
        let mut params = Fixture::session_params("QUOTA FAR", "test::far-reset");
        params["stream_only"] = json!(stream_only);
        let error = fixture.service.send_sync(params).await.unwrap_err();
        let error = error.to_string();
        assert!(
            error.contains("The 5-hour kimi-code quota is used up. It resets on"),
            "stream_only={stream_only}: {error}"
        );
        assert!(!error.contains('{'), "{error}");
        assert!(antre_chat::quota_wait::pending(SESSION).is_none());
    }
}

/// One provider is out of quota, the others failed otherwise: the run waits,
/// and says which key to fix.
#[tokio::test]
async fn a_quota_among_other_failures_parks_the_run() {
    let fixture = Fixture::new().await;
    for stream_only in [true, false] {
        fixture.runtime.outcomes.write().await.clear();
        fixture.runtime.broadcasts.write().await.clear();
        let session = format!("{SESSION}:mixed:{stream_only}");
        let mut params = Fixture::session_params("BROKEN MIXED", "test::no-reset");
        params["stream_only"] = json!(stream_only);
        params["sessionKey"] = json!(session);
        fixture.service.send(params).await.unwrap();
        tokio::time::timeout(Duration::from_secs(10), async {
            while fixture.runtime.outcomes.read().await.is_empty() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(
            fixture.runtime.outcomes.read().await.as_slice(),
            [RunOutcome::Parked],
            "stream_only={stream_only}"
        );
        let wait = antre_chat::quota_wait::pending(&session).unwrap();
        assert_eq!(wait.provider, "kimi-code");
        let delay = wait.resume_at - time::OffsetDateTime::now_utc();
        assert!(delay <= time::Duration::minutes(1), "{delay}");
        let broadcasts = fixture.runtime.broadcasts.read().await;
        let error = broadcasts
            .iter()
            .find(|payload| payload["state"] == "error" && payload["sessionKey"] == session)
            .unwrap()
            .to_string();
        assert!(error.contains("To fix: openai: key refused."), "{error}");
        assert!(!error.contains("sk-secret"), "{error}");
        drop(broadcasts);
        assert!(antre_chat::quota_wait::cancel(&session));
    }
}

#[tokio::test]
async fn a_chain_that_failed_without_a_quota_reads_well() {
    let fixture = Fixture::new().await;
    for stream_only in [true, false] {
        fixture.runtime.run_errors.write().await.clear();
        let mut params = Fixture::session_params("BROKEN", "test::far-reset");
        params["stream_only"] = json!(stream_only);
        let error = fixture
            .service
            .send_sync(params)
            .await
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("Every provider failed. openai: key refused; zai-code: unavailable."),
            "stream_only={stream_only}: {error}"
        );
        assert!(!error.contains("sk-secret"), "{error}");
        assert!(antre_chat::quota_wait::pending(SESSION).is_none());
    }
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

/// While the run waits for a quota nothing runs, so there is nothing to stop:
/// "Stop and send" ends the wait and sends the message.
#[tokio::test]
async fn stop_and_send_ends_a_quota_wait() {
    let fixture = Fixture::new().await;
    let session = format!("{SESSION}:stop-wait");
    let message = |text: &str, model: &str, seq: u64| {
        let mut params = Fixture::session_params(text, model);
        params["sessionKey"] = json!(session);
        params["_seq"] = json!(seq);
        params
    };
    fixture
        .service
        .send(message("QUOTA", "test::no-reset", 1))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while antre_chat::quota_wait::pending(&session).is_none() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let queued = fixture
        .service
        .send(message("now", "test::lane", 2))
        .await
        .unwrap();
    assert_eq!(queued["reason"], "quota_wait");
    fixture
        .service
        .steer(json!({ "sessionKey": session, "seq": 2 }))
        .await
        .unwrap();
    fixture.wait_answered(&session, 1).await;
    assert!(antre_chat::quota_wait::pending(&session).is_none());
    assert_eq!(fixture.user_texts(&session).await, ["QUOTA", "now"]);
}
