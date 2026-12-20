//! API key scopes on the RPC, over `/api/rpc` and the WebSocket.

use std::time::Duration;

use {
    futures::{SinkExt, StreamExt},
    serde_json::{Value, json},
    tokio::net::TcpStream,
    tokio_tungstenite::{
        MaybeTlsStream, WebSocketStream, connect_async,
        tungstenite::{Message, client::IntoClientRequest},
    },
};

use {
    super::{ADMIN, APPROVALS, Credential, PAIRING, READ, Server, WRITE, authorize_method},
    antre_gateway::broadcast::{BroadcastOpts, broadcast},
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
        self.client
            .post(format!("http://{}/api/rpc", self.addr))
            .header(credential.0, &credential.1)
            .json(&json!({ "method": method, "params": {} }))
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

#[tokio::test]
async fn only_a_key_that_answers_mcp_questions_receives_them() {
    let server = Server::start().await;
    let writer = server.key(&[READ, WRITE]).await;
    let mut writers = [
        server.socket_at("/ws", &writer).await,
        server.socket_at("/ws/chat", &writer).await,
    ];
    let mut approver = server.socket(&server.key(&[READ, APPROVALS]).await).await;

    for (event, payload) in [
        (
            "mcp.elicitation.requested",
            json!({ "id": "q1", "message": "secret" }),
        ),
        ("mcp.elicitation.resolved", json!({ "id": "q1" })),
        ("session", json!({ "kind": "patch" })),
    ] {
        broadcast(&server.state, event, payload, BroadcastOpts::default()).await;
    }

    let watched = [
        "mcp.elicitation.requested",
        "mcp.elicitation.resolved",
        "session",
    ];
    let next = |frame: Value| frame["event"].as_str().map(ToString::to_string);
    for socket in &mut writers {
        assert_eq!(
            next(next_event_among(socket, &watched).await).as_deref(),
            Some("session")
        );
    }
    for event in watched {
        assert_eq!(
            next(next_event_among(&mut approver, &watched).await).as_deref(),
            Some(event)
        );
    }
}
