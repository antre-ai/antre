//! API key scopes on the RPC, over `/api/rpc` and the WebSocket.

use std::{collections::HashMap, sync::Arc, time::Duration};

use {
    futures::{SinkExt, StreamExt},
    serde_json::{Value, json},
    tokio::{net::TcpStream, sync::broadcast::error::RecvError},
    tokio_tungstenite::{
        MaybeTlsStream, WebSocketStream, connect_async,
        tungstenite::{Message, client::IntoClientRequest},
    },
    tracing_subscriber::{Layer, filter::LevelFilter, layer::SubscriberExt},
};

use {
    super::{ADMIN, APPROVALS, Credential, PAIRING, READ, Server, WRITE, authorize_method},
    antre_gateway::{
        approval::GatewayApprovalBroadcaster,
        broadcast::{BroadcastOpts, broadcast},
        logs::{LiveLogsService, LogBroadcastLayer, LogBuffer},
        mcp_host::GatewayMcpHost,
        mcp_service::LiveMcpService,
        services::GatewayServices,
        state::{GatewayState, empty_provider_registry},
    },
    antre_mcp::{
        ElicitationRequest, ElicitationSchema, McpHost, McpManager, McpRegistry,
        PendingElicitations, protocol::ElicitResult,
    },
    antre_projects::TomlProjectStore,
    antre_tools::approval::ApprovalManager,
};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Methods of every scope, called with empty parameters: a refusal comes
/// before the parameters are read.
const METHODS: &[&str] = &[
    "chat.history",
    "logs.tail",
    "config.get",
    "exec.approvals.get",
    "node.pair.list",
    "device.pair.list",
    "chat.send",
    "chat.inject",
    "config.set",
    "sessions.delete",
    "providers.save_key",
    "exec.approval.resolve",
    "device.token.revoke",
    "node.invoke",
];

fn refusal(answer: &Value) -> Option<String> {
    answer["error"]["message"]
        .as_str()
        .filter(|message| message.starts_with("missing scope"))
        .map(ToString::to_string)
}

impl Server {
    async fn rpc(&self, credential: &Credential, method: &str) -> Value {
        self.rpc_with(credential, method, json!({})).await
    }

    async fn rpc_with(&self, credential: &Credential, method: &str, params: Value) -> Value {
        self.client
            .post(format!("http://{}/api/rpc", self.addr))
            .header(credential.0, &credential.1)
            .json(&json!({ "method": method, "params": params }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap()
    }

    async fn socket(&self, credential: &Credential) -> Socket {
        self.socket_at("/ws/chat", credential).await
    }

    /// A WebSocket past its handshake, authenticated by the header.
    async fn socket_at(&self, path: &str, credential: &Credential) -> Socket {
        let mut request = format!("ws://{}{path}", self.addr)
            .into_client_request()
            .unwrap();
        request
            .headers_mut()
            .insert(credential.0, credential.1.parse().unwrap());
        let (mut socket, _) = connect_async(request).await.unwrap();
        let hello = ws_call(&mut socket, "connect", json!({
            "minProtocol": 3,
            "maxProtocol": 4,
            "client": { "id": "test", "version": "0.0.1", "platform": "test", "mode": "operator" },
        }))
        .await;
        assert_eq!(hello["ok"], true, "{hello}");
        socket
    }
}

async fn next_frame(socket: &mut Socket) -> Value {
    let message = tokio::time::timeout(Duration::from_secs(5), socket.next())
        .await
        .expect("no frame within five seconds")
        .unwrap()
        .unwrap();
    serde_json::from_str(message.to_text().unwrap()).unwrap()
}

/// Send a request and return its answer, skipping the events in between.
async fn ws_call(socket: &mut Socket, method: &str, params: Value) -> Value {
    let id = format!("call-{method}");
    let frame = json!({ "type": "req", "id": id, "method": method, "params": params });
    socket.send(Message::text(frame.to_string())).await.unwrap();
    loop {
        let frame = next_frame(socket).await;
        if frame["type"] == "res" && frame["id"] == id {
            return frame;
        }
    }
}

/// The first of these events that reaches the socket.
async fn next_event_among(socket: &mut Socket, events: &[&str]) -> Value {
    loop {
        let frame = next_frame(socket).await;
        if frame["type"] == "event" && events.iter().any(|event| frame["event"] == *event) {
            return frame;
        }
    }
}

#[tokio::test]
async fn each_key_gets_what_its_scopes_give_over_http_and_websocket() {
    let server = Server::start().await;
    for scopes in [
        &[READ][..],
        &[WRITE],
        &[READ, WRITE],
        &[APPROVALS],
        &[PAIRING],
        &[ADMIN],
    ] {
        let owned: Vec<String> = scopes.iter().map(|scope| (*scope).to_string()).collect();
        let key = server.key(scopes).await;
        let mut socket = server.socket(&key).await;
        let mut refused = 0;
        for method in METHODS {
            let expected = authorize_method(method, "operator", &owned).map(|error| error.message);
            let http = server.rpc(&key, method).await;
            assert_eq!(
                refusal(&http),
                expected,
                "{scopes:?} {method} over HTTP: {http}"
            );
            let ws = ws_call(&mut socket, method, json!({})).await;
            assert_eq!(
                refusal(&ws),
                expected,
                "{scopes:?} {method} over WebSocket: {ws}"
            );
            refused += usize::from(expected.is_some());
        }
        assert_eq!(refused == 0, scopes == [ADMIN], "{scopes:?}");
    }

    let reader = server.key(&[READ]).await;
    assert_eq!(refusal(&server.rpc(&reader, "chat.history").await), None);
    assert_eq!(
        refusal(&server.rpc(&reader, "chat.send").await).as_deref(),
        Some("missing scope: operator.write")
    );
}

#[tokio::test]
async fn a_key_receives_only_the_events_of_its_scopes() {
    let server = Server::start().await;
    let mut reader = server.socket(&server.key(&[READ]).await).await;
    let mut approver = server.socket(&server.key(&[READ, APPROVALS]).await).await;
    let mut pairer = server.socket(&server.key(&[READ, PAIRING]).await).await;

    for (event, payload) in [
        ("exec.approval.requested", json!({ "command": "secret" })),
        ("node.pair.requested", json!({ "nodeId": "phone" })),
        ("session", json!({ "kind": "patch" })),
    ] {
        broadcast(&server.state, event, payload, BroadcastOpts::default()).await;
    }

    let watched = ["exec.approval.requested", "node.pair.requested", "session"];
    let next = |frame: Value| frame["event"].as_str().map(ToString::to_string);
    assert_eq!(
        next(next_event_among(&mut reader, &watched).await).as_deref(),
        Some("session")
    );
    assert_eq!(
        next(next_event_among(&mut approver, &watched).await).as_deref(),
        Some("exec.approval.requested")
    );
    assert_eq!(
        next(next_event_among(&mut approver, &watched).await).as_deref(),
        Some("session")
    );
    assert_eq!(
        next(next_event_among(&mut pairer, &watched).await).as_deref(),
        Some("node.pair.requested")
    );
}

/// An MCP service without servers, which keeps the questions they ask.
fn mcp_service() -> Arc<LiveMcpService> {
    Arc::new(LiveMcpService::new(
        Arc::new(McpManager::new(McpRegistry::new())),
        HashMap::new(),
        None,
    ))
}

/// An MCP server's question through the real host, with the store of `live`
/// that it waits in.
fn ask_mcp_question(
    state: &Arc<GatewayState>,
    live: Arc<LiveMcpService>,
    schema: ElicitationSchema,
) -> (
    tokio::task::JoinHandle<ElicitResult>,
    Arc<PendingElicitations>,
) {
    let projects = tempfile::tempdir().unwrap();
    let host = GatewayMcpHost::new(
        Arc::clone(state),
        empty_provider_registry(),
        Arc::new(ApprovalManager::default()),
        Arc::new(GatewayApprovalBroadcaster::new(Arc::clone(state))),
        Arc::clone(&live),
        Arc::new(TomlProjectStore::new(projects.path().join("projects.toml"))),
    );
    let question = tokio::spawn(async move {
        let _projects = projects;
        host.elicit(ElicitationRequest {
            server: "forms".into(),
            session_key: Some("main".into()),
            message: "secret".into(),
            schema,
        })
        .await
        .unwrap()
    });
    (question, live.elicitations())
}

#[tokio::test]
async fn only_a_key_that_answers_mcp_questions_receives_them() {
    let server = Server::start().await;
    let reader = server.key(&[READ]).await;
    let writer = server.key(&[READ, WRITE]).await;
    let approver = server.key(&[READ, APPROVALS]).await;
    let switcher = server.key(&[WRITE, APPROVALS]).await;
    let mut others = [
        server.socket(&reader).await,
        server.socket_at("/ws", &writer).await,
        server.socket_at("/ws/chat", &writer).await,
    ];
    let mut approver_socket = server.socket(&approver).await;

    let (question, store) =
        ask_mcp_question(&server.state, mcp_service(), ElicitationSchema::default());
    let requested = next_event_among(&mut approver_socket, &["questions.requested"]).await;
    assert_eq!(requested["payload"]["kind"], "elicitation", "{requested}");
    assert_eq!(requested["payload"]["message"], "secret", "{requested}");

    for (name, key, sees) in [
        ("read", &reader, false),
        ("write", &writer, false),
        ("approvals", &approver, true),
    ] {
        let listed = server.rpc_with(key, "questions.list", json!({})).await;
        assert_eq!(
            listed["payload"]["questions"].as_array().map(Vec::len),
            Some(usize::from(sees)),
            "{name}: {listed}"
        );
    }
    for (name, key, sees) in [("write", &writer, false), ("approvals", &switcher, true)] {
        let switched = server
            .rpc_with(key, "sessions.switch", json!({ "key": "main" }))
            .await;
        assert_eq!(
            switched["payload"]["pendingQuestions"]
                .as_array()
                .map(Vec::len),
            Some(usize::from(sees)),
            "{name}: {switched}"
        );
    }

    let id = requested["payload"]["id"].as_str().unwrap();
    store.resolve(id, ElicitResult::decline()).await.unwrap();
    question.await.unwrap();
    broadcast(
        &server.state,
        "session",
        json!({ "kind": "patch" }),
        BroadcastOpts::default(),
    )
    .await;

    let watched = [
        "mcp.elicitation.requested",
        "questions.requested",
        "questions.resolved",
        "mcp.elicitation.resolved",
        "session",
    ];
    let next = |frame: Value| frame["event"].as_str().map(ToString::to_string);
    for socket in &mut others {
        assert_eq!(
            next(next_event_among(socket, &watched).await).as_deref(),
            Some("session")
        );
    }
    for event in &watched[2..] {
        assert_eq!(
            next(next_event_among(&mut approver_socket, &watched).await).as_deref(),
            Some(*event)
        );
    }
}

/// A form whose refusals name its fields, a limit, the allowed values and the
/// rejected one.
fn launch_form() -> ElicitationSchema {
    serde_json::from_value(json!({
        "type": "object",
        "properties": {
            "launch_code": { "type": "string", "maxLength": 4 },
            "colours": { "type": "array", "items": { "enum": ["ultraviolet"] } },
        },
    }))
    .unwrap()
}

/// What of `launch_form` and its answers shows in `text`.
fn form_details_in(text: &str) -> Vec<&'static str> {
    [
        "launch_code",
        "colours",
        "ultraviolet",
        "chartreuse",
        "Some(4)",
    ]
    .into_iter()
    .filter(|detail| text.contains(detail))
    .collect()
}

/// Send the log lines to the WebSocket clients, as the gateway runtime does.
fn forward_logs(state: &Arc<GatewayState>, buffer: &LogBuffer) {
    let state = Arc::clone(state);
    let mut entries = buffer.subscribe();
    tokio::spawn(async move {
        loop {
            match entries.recv().await {
                Ok(entry) => {
                    let payload = serde_json::to_value(entry).unwrap();
                    broadcast(&state, "logs.entry", payload, BroadcastOpts {
                        drop_if_slow: true,
                        ..Default::default()
                    })
                    .await;
                },
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => break,
            }
        }
    });
}

#[tokio::test]
async fn the_logs_never_show_a_read_key_the_form_of_an_mcp_server() {
    let buffer = LogBuffer::new(4096);
    // The test runtime runs every task on this thread, the server's included.
    let _subscriber = tracing::subscriber::set_default(
        tracing_subscriber::registry()
            .with(LogBroadcastLayer::new(buffer.clone()).with_filter(LevelFilter::DEBUG)),
    );
    let live = mcp_service();
    let mut services = GatewayServices::noop();
    services.mcp = Arc::clone(&live) as _;
    services.logs = Arc::new(LiveLogsService::new(buffer.clone()));
    let server = Server::start_with(services).await;
    forward_logs(&server.state, &buffer);
    let end = "every answer was sent";
    let reader = server.key(&[READ]).await;
    let mut reader_socket = server.socket(&reader).await;
    let watcher = tokio::spawn(async move {
        let mut seen = Vec::new();
        loop {
            let entry =
                next_event_among(&mut reader_socket, &["logs.entry"]).await["payload"].take();
            if entry["message"] == end {
                return seen;
            }
            seen.push(entry);
        }
    });

    let mut approver = server.socket(&server.key(&[READ, APPROVALS]).await).await;
    let mut browser = server.socket(&server.session().await).await;
    let switched = ws_call(&mut browser, "sessions.switch", json!({ "key": "main" })).await;
    assert_eq!(switched["ok"], true, "{switched}");
    let (question, store) = ask_mcp_question(&server.state, live, launch_form());
    let requested = next_event_among(&mut approver, &["questions.requested"]).await;
    let id = requested["payload"]["id"].as_str().unwrap().to_string();

    let resolved = ws_call(
        &mut approver,
        "mcp.elicitation.resolve",
        json!({ "requestId": id, "action": "accept", "content": { "colours": ["chartreuse"] } }),
    )
    .await;
    assert_eq!(
        form_details_in(&resolved["error"]["message"].to_string()),
        ["colours", "ultraviolet", "chartreuse"],
        "{resolved}"
    );
    for (content, quoted) in [
        (
            json!({ "launch_code": "12345" }),
            &["launch_code", "Some(4)"][..],
        ),
        // Not even a form: the parameters are refused before the schema is read.
        (json!("chartreuse"), &["chartreuse"]),
    ] {
        let answered = ws_call(
            &mut browser,
            "questions.answer",
            json!({
                "id": id,
                "sessionKey": "main",
                "reply": { "type": "form", "content": content },
            }),
        )
        .await;
        assert_eq!(
            form_details_in(&answered["error"]["message"].to_string()),
            quoted,
            "{answered}"
        );
    }
    store.resolve(&id, ElicitResult::decline()).await.unwrap();
    question.await.unwrap();
    tracing::info!("{end}");

    let seen = watcher.await.unwrap();
    for method in ["mcp.elicitation.resolve", "questions.answer"] {
        assert!(
            seen.iter()
                .any(|entry| entry["level"] == "WARN" && entry["fields"]["method"] == method),
            "the refused {method} is not in the logs"
        );
    }
    let mut kept = Vec::new();
    for method in ["logs.tail", "logs.list"] {
        let answer = server
            .rpc_with(&reader, method, json!({ "limit": 4096 }))
            .await;
        let entries = answer["payload"]["entries"].as_array().cloned();
        let entries = entries.unwrap_or_default();
        assert!(!entries.is_empty(), "{method}: {answer}");
        kept.extend(entries);
    }
    for entry in seen.iter().chain(&kept) {
        assert_eq!(
            form_details_in(&entry.to_string()),
            Vec::<&str>::new(),
            "{entry}"
        );
    }
}
