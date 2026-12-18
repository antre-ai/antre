#![allow(clippy::unwrap_used, clippy::expect_used)]
//! End-to-end tests of `/v1` driven by the `async-openai` client, so the wire
//! format is checked by an independent OpenAI SDK rather than by our own
//! types.

use std::{
    net::SocketAddr,
    pin::Pin,
    sync::{Arc, Mutex, OnceLock},
};

use {
    antre_agents::model::{ChatMessage, CompletionResponse, LlmProvider, StreamEvent, Usage},
    antre_auth::CredentialStore,
    antre_gateway::{
        auth,
        broadcast::{BroadcastOpts, broadcast},
        services::{ChatService, GatewayServices, ServiceResult},
        state::GatewayState,
    },
    antre_openai_api::{ApiState, v1_router},
    antre_providers::{ModelCapabilities, ModelInfo, ProviderRegistry},
    antre_sessions::metadata::SqliteSessionMetadata,
    async_openai::{
        Client,
        config::OpenAIConfig,
        types::{
            chat::{CreateChatCompletionRequest, CreateChatCompletionResponse},
            responses::{CreateResponse, ResponseStreamEvent},
        },
    },
    async_trait::async_trait,
    futures::{Stream, StreamExt},
    serde_json::{Value, json},
    tokio::net::TcpListener,
};

// ── Fakes ───────────────────────────────────────────────────────────────────

/// Streams "Hello world", or one tool call when the request carries tools.
struct EchoProvider;

#[async_trait]
impl LlmProvider for EchoProvider {
    fn name(&self) -> &str {
        "mock"
    }

    fn id(&self) -> &str {
        "echo"
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("streaming only")
    }

    fn supports_tools(&self) -> bool {
        true
    }

    fn stream(
        &self,
        messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        self.stream_with_tools(messages, Vec::new())
    }

    fn stream_with_tools(
        &self,
        _messages: Vec<ChatMessage>,
        tools: Vec<Value>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let usage = Usage {
            input_tokens: 3,
            output_tokens: 2,
            ..Usage::default()
        };
        let events = match tools.first().and_then(|tool| tool["name"].as_str()) {
            Some(name) => vec![
                StreamEvent::ToolCallStart {
                    id: "call_1".into(),
                    name: name.to_string(),
                    index: 0,
                    metadata: None,
                },
                StreamEvent::ToolCallArgumentsDelta {
                    index: 0,
                    delta: "{\"city\":".into(),
                },
                StreamEvent::ToolCallArgumentsDelta {
                    index: 0,
                    delta: "\"Paris\"}".into(),
                },
                StreamEvent::ToolCallComplete { index: 0 },
                StreamEvent::Done(usage),
            ],
            None => vec![
                StreamEvent::Delta("Hello".into()),
                StreamEvent::Delta(" world".into()),
                StreamEvent::Done(usage),
            ],
        };
        Box::pin(futures::stream::iter(events))
    }
}

/// Answers agent turns, broadcasting deltas the way the real chat service
/// does, and remembers the parameters it was called with.
#[derive(Default)]
struct FakeChat {
    state: OnceLock<Arc<GatewayState>>,
    calls: Mutex<Vec<Value>>,
}

#[async_trait]
impl ChatService for FakeChat {
    async fn send(&self, _params: Value) -> ServiceResult {
        Err("not used".into())
    }

    async fn send_sync(&self, params: Value) -> ServiceResult {
        self.calls.lock().unwrap().push(params.clone());
        let session_key = params["_session_key"].as_str().unwrap_or_default();
        if let Some(state) = self.state.get() {
            for text in ["Hello", " agent"] {
                broadcast(
                    state,
                    "chat",
                    json!({"sessionKey": session_key, "state": "delta", "text": text}),
                    BroadcastOpts::default(),
                )
                .await;
            }
        }
        Ok(json!({"text": "Hello agent", "inputTokens": 5, "outputTokens": 2}))
    }

    async fn abort(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn cancel_queued(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn history(&self, _params: Value) -> ServiceResult {
        Ok(json!([]))
    }

    async fn inject(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn clear(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn compact(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn context(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn raw_prompt(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }

    async fn full_context(&self, _params: Value) -> ServiceResult {
        Ok(json!({}))
    }
}

// ── Harness ─────────────────────────────────────────────────────────────────

struct Harness {
    addr: SocketAddr,
    store: Arc<CredentialStore>,
    state: Arc<GatewayState>,
    chat: Arc<FakeChat>,
    passthrough_key: String,
    passthrough_key_id: i64,
    agent_key: String,
    agent_key_id: i64,
    sessions: Arc<SqliteSessionMetadata>,
}

impl Harness {
    async fn start(requests_per_minute: u32) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(tmp.path().to_path_buf());
        antre_config::set_data_dir(tmp.path().to_path_buf());
        std::mem::forget(tmp);

        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let store = Arc::new(CredentialStore::new(pool).await.unwrap());
        let chat = Arc::new(FakeChat::default());
        let sessions_pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE projects (id TEXT PRIMARY KEY)")
            .execute(&sessions_pool)
            .await
            .unwrap();
        antre_accounts::run_migrations(&sessions_pool)
            .await
            .unwrap();
        antre_sessions::run_migrations(&sessions_pool)
            .await
            .unwrap();
        let sessions = Arc::new(SqliteSessionMetadata::new(sessions_pool));
        let services = GatewayServices::noop()
            .with_chat(Arc::clone(&chat) as Arc<dyn ChatService>)
            .with_session_metadata(Arc::clone(&sessions));
        let state = GatewayState::new(auth::resolve_auth(None, None), services);
        let _ = chat.state.set(Arc::clone(&state));

        let mut config = antre_config::AntreConfig::default();
        config.openai_api.enabled = true;
        config.openai_api.requests_per_minute = requests_per_minute;
        state.replace_config(config);

        let mut registry = ProviderRegistry::empty();
        registry.register(
            ModelInfo {
                id: "echo".into(),
                provider: "mock".into(),
                display_name: "Echo".into(),
                created_at: Some(1_700_000_000),
                recommended: false,
                capabilities: ModelCapabilities::default(),
            },
            Arc::new(EchoProvider),
        );
        *state.llm_providers().write().await = registry;

        let passthrough_scopes = vec!["openai.passthrough".to_string()];
        let (passthrough_key_id, passthrough_key) = store
            .create_api_key("ide", Some(&passthrough_scopes))
            .await
            .unwrap();
        let agent_scopes = vec!["openai.agent:main".to_string()];
        let (agent_key_id, agent_key) = store
            .create_api_key("bot", Some(&agent_scopes))
            .await
            .unwrap();

        let api = ApiState::with_credentials(Arc::clone(&state), Some(Arc::clone(&store)));
        let app: axum::Router = v1_router(api);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        Self {
            addr,
            store,
            state,
            chat,
            passthrough_key,
            passthrough_key_id,
            agent_key,
            agent_key_id,
            sessions,
        }
    }

    fn client(&self, key: &str) -> Client<OpenAIConfig> {
        Client::with_config(
            OpenAIConfig::new()
                .with_api_base(format!("http://{}/v1", self.addr))
                .with_api_key(key),
        )
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }
}

fn chat_request(value: Value) -> CreateChatCompletionRequest {
    serde_json::from_value(value).unwrap()
}

fn hello(model: &str) -> CreateChatCompletionRequest {
    chat_request(json!({"model": model, "messages": [{"role": "user", "content": "hi"}]}))
}

// ── Passthrough ─────────────────────────────────────────────────────────────

#[tokio::test]
async fn lists_only_what_the_key_may_use() {
    let h = Harness::start(0).await;
    let models = h.client(&h.passthrough_key).models().list().await.unwrap();
    let ids: Vec<_> = models.data.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, vec!["mock::echo"]);
    assert_eq!(models.data[0].owned_by, "mock");
    assert_eq!(models.data[0].created, 1_700_000_000);

    let models = h.client(&h.agent_key).models().list().await.unwrap();
    let ids: Vec<_> = models.data.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(ids, vec!["agent:main"]);

    let one: Value = reqwest::Client::new()
        .get(h.url("/v1/models/mock::echo"))
        .bearer_auth(&h.passthrough_key)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(one["id"], "mock::echo");
}

#[tokio::test]
async fn chat_completion_non_streaming() {
    let h = Harness::start(0).await;
    let response: CreateChatCompletionResponse = h
        .client(&h.passthrough_key)
        .chat()
        .create(hello("mock::echo"))
        .await
        .unwrap();
    assert_eq!(response.model, "mock::echo");
    assert_eq!(
        response.choices[0].message.content.as_deref(),
        Some("Hello world")
    );
    let usage = response.usage.unwrap();
    assert_eq!(
        (
            usage.prompt_tokens,
            usage.completion_tokens,
            usage.total_tokens
        ),
        (3, 2, 5)
    );
}

#[tokio::test]
async fn chat_completion_streaming_with_usage() {
    let h = Harness::start(0).await;
    let request = chat_request(json!({
        "model": "mock::echo",
        "stream": true,
        "stream_options": {"include_usage": true},
        "messages": [{"role": "user", "content": "hi"}]
    }));
    let mut stream = h
        .client(&h.passthrough_key)
        .chat()
        .create_stream(request)
        .await
        .unwrap();
    let mut text = String::new();
    let mut finish = None;
    let mut total = None;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.unwrap();
        for choice in &chunk.choices {
            text.push_str(choice.delta.content.as_deref().unwrap_or_default());
            if choice.finish_reason.is_some() {
                finish = choice.finish_reason;
            }
        }
        if let Some(usage) = chunk.usage {
            total = Some(usage.total_tokens);
        }
    }
    assert_eq!(text, "Hello world");
    assert!(finish.is_some());
    assert_eq!(total, Some(5));
}

#[tokio::test]
async fn client_tools_come_back_as_tool_calls() {
    let h = Harness::start(0).await;
    let tools = json!([{
        "type": "function",
        "function": {
            "name": "get_weather",
            "parameters": {"type": "object", "properties": {"city": {"type": "string"}}}
        }
    }]);
    let response = h
        .client(&h.passthrough_key)
        .chat()
        .create(chat_request(json!({
            "model": "mock::echo",
            "messages": [{"role": "user", "content": "weather?"}],
            "tools": tools
        })))
        .await
        .unwrap();
    let message = &response.choices[0].message;
    let calls = message.tool_calls.as_ref().unwrap();
    let raw = serde_json::to_value(&calls[0]).unwrap();
    assert_eq!(raw["function"]["name"], "get_weather");
    assert_eq!(raw["function"]["arguments"], "{\"city\":\"Paris\"}");
    assert_eq!(raw["id"], "call_1");

    let mut stream = h
        .client(&h.passthrough_key)
        .chat()
        .create_stream(chat_request(json!({
            "model": "mock::echo",
            "stream": true,
            "messages": [{"role": "user", "content": "weather?"}],
            "tools": tools
        })))
        .await
        .unwrap();
    let mut arguments = String::new();
    let mut name = None;
    while let Some(chunk) = stream.next().await {
        for choice in chunk.unwrap().choices {
            for call in choice.delta.tool_calls.unwrap_or_default() {
                let function = call.function.unwrap();
                if let Some(n) = function.name {
                    name = Some(n);
                }
                arguments.push_str(function.arguments.as_deref().unwrap_or_default());
            }
        }
    }
    assert_eq!(name.as_deref(), Some("get_weather"));
    assert_eq!(arguments, "{\"city\":\"Paris\"}");
}

#[tokio::test]
async fn responses_api_non_streaming_and_streaming() {
    let h = Harness::start(0).await;
    let request: CreateResponse = serde_json::from_value(json!({
        "model": "mock::echo",
        "instructions": "be brief",
        "input": "hi"
    }))
    .unwrap();
    let response = h
        .client(&h.passthrough_key)
        .responses()
        .create(request)
        .await
        .unwrap();
    assert_eq!(response.output_text().as_deref(), Some("Hello world"));
    assert_eq!(response.usage.unwrap().total_tokens, 5);

    let request: CreateResponse = serde_json::from_value(json!({
        "model": "mock::echo",
        "input": [{"role": "user", "content": "hi"}],
        "stream": true
    }))
    .unwrap();
    let mut stream = h
        .client(&h.passthrough_key)
        .responses()
        .create_stream(request)
        .await
        .unwrap();
    let mut deltas = String::new();
    let mut completed = None;
    while let Some(event) = stream.next().await {
        match event.unwrap() {
            ResponseStreamEvent::ResponseOutputTextDelta(delta) => deltas.push_str(&delta.delta),
            ResponseStreamEvent::ResponseCompleted(done) => completed = Some(done.response),
            _ => {},
        }
    }
    assert_eq!(deltas, "Hello world");
    assert_eq!(
        completed.unwrap().output_text().as_deref(),
        Some("Hello world")
    );
}

// ── Agent mode ──────────────────────────────────────────────────────────────

#[tokio::test]
async fn agent_mode_runs_an_antre_session() {
    let h = Harness::start(0).await;
    let response = h
        .client(&h.agent_key)
        .chat()
        .create(hello("agent:main"))
        .await
        .unwrap();
    assert_eq!(
        response.choices[0].message.content.as_deref(),
        Some("Hello agent")
    );
    assert_eq!(response.usage.unwrap().total_tokens, 7);

    let calls = h.chat.calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["agent_id"], "main");
    assert_eq!(calls[0]["text"], "hi");
    assert!(
        calls[0]["_session_key"]
            .as_str()
            .unwrap()
            .starts_with("openai:")
    );
    assert!(calls[0].get("_tool_audience").is_none());
}

#[tokio::test]
async fn agent_mode_streams_broadcast_deltas() {
    let h = Harness::start(0).await;
    let mut request = hello("agent:main");
    request.stream = Some(true);
    let mut stream = h
        .client(&h.agent_key)
        .chat()
        .create_stream(request)
        .await
        .unwrap();
    let mut text = String::new();
    while let Some(chunk) = stream.next().await {
        for choice in chunk.unwrap().choices {
            text.push_str(choice.delta.content.as_deref().unwrap_or_default());
        }
    }
    assert_eq!(text, "Hello agent");
    // The temporary broadcast client is removed once the turn ends.
    tokio::task::yield_now().await;
    assert!(
        h.state
            .client_registry
            .read()
            .await
            .clients
            .keys()
            .all(|id| !id.starts_with("openai-api-"))
    );
}

#[tokio::test]
async fn agent_session_header_continues_a_session() {
    let h = Harness::start(0).await;
    let response = reqwest::Client::new()
        .post(h.url("/v1/chat/completions"))
        .bearer_auth(&h.agent_key)
        .header("x-antre-session-id", "thread-42")
        .json(&json!({"model": "agent:main", "messages": [{"role": "user", "content": "hi"}]}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let calls = h.chat.calls.lock().unwrap().clone();
    let session_key = calls[0]["_session_key"].as_str().unwrap();
    assert!(session_key.ends_with(":thread-42"));
    // The session records the key that made it, for the web UI's grouping.
    let entry = h.sessions.get(session_key).await.unwrap();
    assert_eq!(entry.api_key_id, Some(h.agent_key_id));
}

// ── Access control and errors ───────────────────────────────────────────────

async fn post_status(h: &Harness, key: Option<&str>, body: Value) -> (u16, Value) {
    let mut request = reqwest::Client::new()
        .post(h.url("/v1/chat/completions"))
        .json(&body);
    if let Some(key) = key {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.unwrap();
    let status = response.status().as_u16();
    (status, response.json().await.unwrap_or(Value::Null))
}

#[tokio::test]
async fn refuses_missing_operator_and_out_of_scope_keys() {
    let h = Harness::start(0).await;
    let body = json!({"model": "mock::echo", "messages": [{"role": "user", "content": "hi"}]});

    let (status, error) = post_status(&h, None, body.clone()).await;
    assert_eq!(status, 401);
    assert_eq!(error["error"]["code"], "invalid_api_key");

    let (_, operator_key) = h.store.create_api_key("operator", None).await.unwrap();
    let (status, _) = post_status(&h, Some(&operator_key), body.clone()).await;
    assert_eq!(status, 401);

    let (status, error) = post_status(&h, Some(&h.agent_key), body).await;
    assert_eq!(status, 404);
    assert_eq!(error["error"]["code"], "model_not_found");

    let agent_body =
        json!({"model": "agent:main", "messages": [{"role": "user", "content": "hi"}]});
    let (status, _) = post_status(&h, Some(&h.passthrough_key), agent_body).await;
    assert_eq!(status, 404);

    let unknown = json!({"model": "mock::nope", "messages": [{"role": "user", "content": "hi"}]});
    let (status, _) = post_status(&h, Some(&h.passthrough_key), unknown).await;
    assert_eq!(status, 404);

    let (status, error) = post_status(&h, Some(&h.passthrough_key), json!({"model": 1})).await;
    assert_eq!(status, 400);
    assert_eq!(error["error"]["type"], "invalid_request_error");

    // Agent model, unknown model and malformed body; written by spawned tasks.
    let rejected = wait_for_usage(&h, "(rejected)", |row| row.errors == 3).await;
    assert_eq!(rejected.requests, 3);
}

async fn wait_for_usage(
    h: &Harness,
    model: &str,
    ready: impl Fn(&antre_auth::ApiKeyUsageRow) -> bool,
) -> antre_auth::ApiKeyUsageRow {
    for _ in 0..100 {
        let found = h
            .store
            .api_key_usage(1)
            .await
            .unwrap()
            .into_iter()
            .find(|row| row.key_id == h.passthrough_key_id && row.model == model);
        if let Some(row) = found.filter(|row| ready(row)) {
            return row;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    panic!("no usage row for {model}");
}

#[tokio::test]
async fn revoked_keys_stop_working() {
    let h = Harness::start(0).await;
    h.store.revoke_api_key(h.passthrough_key_id).await.unwrap();
    let error = h
        .client(&h.passthrough_key)
        .models()
        .list()
        .await
        .unwrap_err();
    assert!(error.to_string().contains("invalid"), "{error}");
}

#[tokio::test]
async fn disabled_api_answers_not_found() {
    let h = Harness::start(0).await;
    let mut config = (*h.state.config()).clone();
    config.openai_api.enabled = false;
    h.state.replace_config(config);
    let body = json!({"model": "mock::echo", "messages": [{"role": "user", "content": "hi"}]});
    let (status, error) = post_status(&h, Some(&h.passthrough_key), body).await;
    assert_eq!(status, 404);
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("turned off")
    );
}

#[tokio::test]
async fn rate_limit_is_per_key() {
    let h = Harness::start(2).await;
    let body = json!({"model": "mock::echo", "messages": [{"role": "user", "content": "hi"}]});
    for _ in 0..2 {
        let (status, _) = post_status(&h, Some(&h.passthrough_key), body.clone()).await;
        assert_eq!(status, 200);
    }
    let response = reqwest::Client::new()
        .post(h.url("/v1/chat/completions"))
        .bearer_auth(&h.passthrough_key)
        .json(&body)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 429);
    assert!(response.headers().contains_key("retry-after"));

    let agent_body =
        json!({"model": "agent:main", "messages": [{"role": "user", "content": "hi"}]});
    let (status, _) = post_status(&h, Some(&h.agent_key), agent_body).await;
    assert_eq!(status, 200);
}

#[tokio::test]
async fn usage_is_recorded_per_key_and_model() {
    let h = Harness::start(0).await;
    let client = h.client(&h.passthrough_key);
    client.chat().create(hello("mock::echo")).await.unwrap();
    client.chat().create(hello("mock::echo")).await.unwrap();
    let row = wait_for_usage(&h, "mock::echo", |row| row.requests == 2).await;
    assert_eq!((row.input_tokens, row.output_tokens, row.errors), (6, 4, 0));
}

#[tokio::test]
async fn embeddings_are_reported_as_unavailable() {
    let h = Harness::start(0).await;
    let response = reqwest::Client::new()
        .post(h.url("/v1/embeddings"))
        .bearer_auth(&h.passthrough_key)
        .json(&json!({"model": "x", "input": "y"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 404);
}
