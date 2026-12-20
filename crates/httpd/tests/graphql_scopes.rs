#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(all(feature = "graphql", feature = "web-ui"))]
//! API key scopes on `/graphql`, through the real router, over HTTP and WebSocket.

use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use {
    async_trait::async_trait,
    futures::{SinkExt, StreamExt},
    serde_json::{Value, json},
    tokio::net::{TcpListener, TcpStream},
    tokio_tungstenite::{
        MaybeTlsStream, WebSocketStream, connect_async,
        tungstenite::{Error as WsError, Message, client::IntoClientRequest},
    },
};

use {
    antre_gateway::{
        auth::{self, CredentialStore},
        broadcast::{BroadcastOpts, broadcast},
        methods::{MethodRegistry, authorize_method},
        services::{ChatService, GatewayServices, ServiceResult},
        state::GatewayState,
    },
    antre_graphql::operations::{Operation, all_operations},
    antre_httpd::server::{build_gateway_base, finalize_gateway_app},
};

const READ: &str = "operator.read";
const WRITE: &str = "operator.write";
const ADMIN: &str = "operator.admin";
const APPROVALS: &str = "operator.approvals";
const PAIRING: &str = "operator.pairing";

/// Records the calls that reach the chat service, so a test can tell a refusal
/// from an error raised after the work was done.
#[derive(Default)]
struct RecordingChat {
    calls: Mutex<Vec<&'static str>>,
}

impl RecordingChat {
    fn record(&self, method: &'static str, answer: Value) -> ServiceResult {
        self.calls
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(method);
        Ok(answer)
    }

    fn calls(&self) -> Vec<&'static str> {
        self.calls.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[async_trait]
impl ChatService for RecordingChat {
    async fn send(&self, _params: Value) -> ServiceResult {
        self.record("send", json!({ "ok": true }))
    }

    async fn abort(&self, _params: Value) -> ServiceResult {
        self.record("abort", json!({ "ok": true }))
    }

    async fn cancel_queued(&self, _params: Value) -> ServiceResult {
        self.record("cancel_queued", json!({ "ok": true }))
    }

    async fn history(&self, _params: Value) -> ServiceResult {
        self.record("history", json!([{ "content": "private words" }]))
    }

    async fn inject(&self, _params: Value) -> ServiceResult {
        self.record("inject", json!({ "ok": true }))
    }

    async fn clear(&self, _params: Value) -> ServiceResult {
        self.record("clear", json!({ "ok": true }))
    }

    async fn compact(&self, _params: Value) -> ServiceResult {
        self.record("compact", json!({ "ok": true }))
    }

    async fn context(&self, _params: Value) -> ServiceResult {
        self.record("context", json!({}))
    }

    async fn raw_prompt(&self, _params: Value) -> ServiceResult {
        self.record("raw_prompt", json!({}))
    }

    async fn full_context(&self, _params: Value) -> ServiceResult {
        self.record("full_context", json!([]))
    }
}

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct Server {
    addr: SocketAddr,
    store: Arc<CredentialStore>,
    state: Arc<GatewayState>,
    chat: Arc<RecordingChat>,
    client: reqwest::Client,
    _dir: tempfile::TempDir,
}

impl Server {
    /// A server with a password set, so that only credentials give access.
    async fn start() -> Self {
        let dir = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(dir.path().to_path_buf());
        antre_config::set_data_dir(dir.path().to_path_buf());

        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let store = Arc::new(
            CredentialStore::with_config(pool, &antre_config::AuthConfig::default())
                .await
                .unwrap(),
        );
        store
            .set_initial_password(&uuid::Uuid::new_v4().to_string())
            .await
            .unwrap();

        let state = GatewayState::with_options(
            auth::resolve_auth(None, None),
            GatewayServices::noop(),
            antre_config::AntreConfig::default(),
            antre_gateway::state::empty_provider_registry(),
            None,
            Some(Arc::clone(&store)),
            None,
            false,
            false,
            false,
            false,
            None,
            None,
            Arc::new(antre_code_index::CodeIndex::config_only(
                antre_code_index::CodeIndexConfig::default(),
            )),
            18789,
            false,
            None,
            None,
            #[cfg(feature = "metrics")]
            None,
            #[cfg(feature = "metrics")]
            None,
            #[cfg(feature = "vault")]
            None,
        );
        let chat = Arc::new(RecordingChat::default());
        state.set_chat(Arc::clone(&chat) as Arc<dyn ChatService>);

        let methods = Arc::new(MethodRegistry::new());
        #[cfg(feature = "push-notifications")]
        let (router, app_state) = build_gateway_base(Arc::clone(&state), methods, None, None);
        #[cfg(not(feature = "push-notifications"))]
        let (router, app_state) = build_gateway_base(Arc::clone(&state), methods, None);
        let app = finalize_gateway_app(router, app_state, false);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });

        Self {
            addr,
            store,
            state,
            chat,
            client: reqwest::Client::new(),
            _dir: dir,
        }
    }

    /// The `Authorization` header of a new key with these scopes.
    async fn key(&self, scopes: &[&str]) -> (&'static str, String) {
        let scopes: Vec<String> = scopes.iter().map(|scope| (*scope).to_string()).collect();
        let (_id, key) = self
            .store
            .create_api_key("test", Some(&scopes))
            .await
            .unwrap();
        ("authorization", format!("Bearer {key}"))
    }

    /// The `Cookie` header of a new password session.
    async fn session(&self) -> (&'static str, String) {
        let token = self.store.create_session().await.unwrap();
        ("cookie", format!("antre_session={token}"))
    }

    async fn post(&self, credential: &(&'static str, String), body: Value) -> reqwest::Response {
        self.client
            .post(format!("http://{}/graphql", self.addr))
            .header(credential.0, &credential.1)
            .json(&body)
            .send()
            .await
            .unwrap()
    }

    async fn query(&self, credential: &(&'static str, String), query: &str) -> Value {
        self.post(credential, json!({ "query": query }))
            .await
            .json()
            .await
            .unwrap()
    }

    async fn connect(&self, credential: &(&'static str, String)) -> Result<Socket, WsError> {
        let mut request = format!("ws://{}/graphql", self.addr).into_client_request()?;
        let headers = request.headers_mut();
        headers.insert(
            "sec-websocket-protocol",
            "graphql-transport-ws".parse().unwrap(),
        );
        headers.insert(credential.0, credential.1.parse().unwrap());
        let (mut socket, _) = connect_async(request).await?;
        socket
            .send(Message::text(
                json!({ "type": "connection_init" }).to_string(),
            ))
            .await?;
        assert_eq!(next_frame(&mut socket).await["type"], "connection_ack");
        Ok(socket)
    }

    /// Run one operation over a new WebSocket and return its first answer.
    async fn ws_query(&self, credential: &(&'static str, String), query: &str) -> Value {
        let mut socket = self.connect(credential).await.unwrap();
        subscribe(&mut socket, query).await;
        next_frame(&mut socket).await
    }

    async fn emit(&self, event: &str, payload: Value) {
        broadcast(&self.state, event, payload, BroadcastOpts::default()).await;
    }
}

async fn subscribe(socket: &mut Socket, query: &str) {
    let frame = json!({ "id": "1", "type": "subscribe", "payload": { "query": query } });
    socket.send(Message::text(frame.to_string())).await.unwrap();
}

async fn next_frame(socket: &mut Socket) -> Value {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await
            .expect("no answer on the WebSocket")
            .expect("WebSocket closed")
            .unwrap();
        if let Message::Text(text) = message {
            return serde_json::from_str(&text).unwrap();
        }
    }
}

const SEND: &str = r#"mutation { chat { send(message: "hi", sessionKey: "main") { ok } } }"#;

#[tokio::test]
async fn a_read_only_key_cannot_run_a_mutation_over_http() {
    let server = Server::start().await;
    let answer = server.query(&server.key(&[READ]).await, SEND).await;

    assert_eq!(server.chat.calls(), Vec::<&str>::new(), "answer: {answer}");
    assert_eq!(
        answer["errors"][0]["message"],
        "missing scope: operator.write"
    );
}

#[tokio::test]
async fn a_read_only_key_cannot_run_a_mutation_over_websocket() {
    let server = Server::start().await;
    let frame = server.ws_query(&server.key(&[READ]).await, SEND).await;

    assert_eq!(server.chat.calls(), Vec::<&str>::new(), "answer: {frame}");
    assert!(frame.to_string().contains("missing scope: operator.write"));
}

/// The refusal in an answer of `/graphql` or `/api/rpc`, if it is one of scope.
fn refusal(message: &Value) -> Option<String> {
    message
        .as_str()
        .filter(|message| message.starts_with("missing scope"))
        .map(ToString::to_string)
}

#[tokio::test]
async fn each_key_gets_what_the_same_method_gives_it_over_rpc() {
    let operations = [
        (
            "query { chat { history(sessionKey: \"main\") } }",
            "chat.history",
        ),
        ("query { logs { tail { subscribed } } }", "logs.tail"),
        ("query { config { get(path: \"auth\") } }", "config.get"),
        (
            "query { execApprovals { get { mode } } }",
            "exec.approvals.get",
        ),
        ("query { node { pairRequests } }", "node.pair.list"),
        ("query { device { pairRequests } }", "device.pair.list"),
        (SEND, "chat.send"),
        (
            "mutation { chat { inject(input: {}) { ok } } }",
            "chat.inject",
        ),
        (
            "mutation { config { set(path: \"a\", value: {}) { ok } } }",
            "config.set",
        ),
        (
            "mutation { sessions { delete(key: \"main\") { ok } } }",
            "sessions.delete",
        ),
        (
            "mutation { providers { saveKey(input: {}) { ok } } }",
            "providers.save_key",
        ),
        (
            "mutation { execApprovals { resolve(input: {}) { ok } } }",
            "exec.approval.resolve",
        ),
        (
            "mutation { device { tokenRevoke(deviceId: \"a\") { ok } } }",
            "device.token.revoke",
        ),
        ("mutation { node { invoke(input: {}) } }", "node.invoke"),
    ];
    let server = Server::start().await;
    for scopes in [
        &[READ][..],
        &[WRITE],
        &[READ, WRITE],
        &[APPROVALS],
        &[PAIRING],
        &[ADMIN],
    ] {
        let key = server.key(scopes).await;
        let mut refused = 0;
        for (document, method) in operations {
            let rpc: Value = server
                .client
                .post(format!("http://{}/api/rpc", server.addr))
                .header(key.0, &key.1)
                .json(&json!({ "method": method, "params": {} }))
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            let expected = refusal(&rpc["error"]["message"]);

            let http = server.query(&key, document).await;
            assert_eq!(
                refusal(&http["errors"][0]["message"]),
                expected,
                "{scopes:?} {method} over HTTP: {http}"
            );
            let frame = server.ws_query(&key, document).await;
            assert_eq!(frame["type"], "next", "{method}: {frame}");
            assert_eq!(
                refusal(&frame["payload"]["errors"][0]["message"]),
                expected,
                "{scopes:?} {method} over WebSocket: {frame}"
            );
            refused += usize::from(expected.is_some());
        }
        assert_eq!(refused == 0, scopes == [ADMIN], "{scopes:?}");
    }
}

#[tokio::test]
async fn a_write_key_sends_and_reads_but_has_no_admin_access() {
    let server = Server::start().await;
    let key = server.key(&[WRITE]).await;

    let sent = server.query(&key, SEND).await;
    assert_eq!(sent["data"]["chat"]["send"]["ok"], true, "{sent}");
    let read = server
        .query(&key, r#"{ chat { history(sessionKey: "main") } }"#)
        .await;
    assert_eq!(
        read["data"]["chat"]["history"][0]["content"],
        "private words"
    );
    let config = server.query(&key, "{ config { get } }").await;
    assert_eq!(
        config["errors"][0]["message"],
        "missing scope: operator.admin"
    );
}

#[tokio::test]
async fn a_refusal_names_the_scope_and_the_field_and_nothing_else() {
    let server = Server::start().await;
    let answer = server
        .query(
            &server.key(&[APPROVALS]).await,
            r#"{ chat { history(sessionKey: "main") } }"#,
        )
        .await;

    let error = &answer["errors"][0];
    assert_eq!(error["message"], "missing scope: operator.read");
    assert_eq!(error["path"], json!(["chat", "history"]));
    assert_eq!(error["extensions"], json!({ "code": "UNAUTHORIZED" }));
    assert!(!answer.to_string().contains("private words"));
    assert!(server.chat.calls().is_empty());
}

#[tokio::test]
async fn no_shape_of_document_gets_around_the_check() {
    let server = Server::start().await;
    let key = server.key(&[READ]).await;
    let documents = [
        (
            "aliases",
            r#"mutation { health: chat { history: send(message: "hi", sessionKey: "main") { ok } } }"#,
        ),
        (
            "named fragments",
            r#"mutation { ...A }
               fragment A on MutationRoot { chat { ...B } }
               fragment B on ChatMutation { send(message: "hi", sessionKey: "main") { ok } }"#,
        ),
        (
            "inline fragments",
            r#"mutation { ... on MutationRoot { chat { ... { send(message: "hi", sessionKey: "main") { ok } } } } }"#,
        ),
        (
            "directives",
            r#"mutation { chat @include(if: true) { send(message: "hi", sessionKey: "main") @skip(if: false) { ok } } }"#,
        ),
        (
            "several fields",
            r#"mutation { a: chat { __typename } b: chat { clear(sessionKey: "main") { ok } send(message: "hi", sessionKey: "main") { ok } } }"#,
        ),
    ];
    for (name, document) in documents {
        for answer in [
            server.query(&key, document).await,
            server.ws_query(&key, document).await["payload"].clone(),
        ] {
            assert_eq!(
                answer["errors"][0]["message"], "missing scope: operator.write",
                "{name}: {answer}"
            );
            assert_eq!(server.chat.calls(), Vec::<&str>::new(), "{name}");
        }
    }
}

#[tokio::test]
async fn the_chosen_operation_of_a_document_is_the_one_checked() {
    let server = Server::start().await;
    let key = server.key(&[READ]).await;
    let document = r#"
        query Look { chat { history(sessionKey: "main") } }
        mutation Act { chat { send(message: "hi", sessionKey: "main") { ok } } }
    "#;

    let act = json!({ "query": document, "operationName": "Act" });
    let answer: Value = server.post(&key, act).await.json().await.unwrap();
    assert_eq!(
        answer["errors"][0]["message"],
        "missing scope: operator.write"
    );

    let look = json!({ "query": document, "operationName": "Look" });
    let answer: Value = server.post(&key, look).await.json().await.unwrap();
    assert!(answer["errors"].is_null(), "{answer}");
    assert_eq!(server.chat.calls(), ["history"]);
}

#[tokio::test]
async fn a_batch_of_requests_runs_nothing() {
    let server = Server::start().await;
    let body = json!([{ "query": "{ health { ok } }" }, { "query": SEND }]);
    let response = server.post(&server.key(&[READ]).await, body).await;

    assert!(response.status().is_client_error(), "{}", response.status());
    assert!(server.chat.calls().is_empty());
}

#[tokio::test]
async fn a_key_without_scopes_is_refused_as_over_rpc() {
    let server = Server::start().await;
    let key = server.key(&[]).await;

    let response = server
        .post(
            &key,
            json!({ "query": "{ __schema { queryType { name } } }" }),
        )
        .await;
    assert_eq!(response.status(), 403);
    assert!(
        response
            .text()
            .await
            .unwrap()
            .contains("API key has no scopes")
    );

    let Err(WsError::Http(response)) = server.connect(&key).await else {
        panic!("the WebSocket must be refused");
    };
    assert_eq!(response.status(), 403);
}

#[tokio::test]
async fn a_password_session_keeps_full_access() {
    let server = Server::start().await;
    let session = server.session().await;

    let sent = server.query(&session, SEND).await;
    assert_eq!(sent["data"]["chat"]["send"]["ok"], true, "{sent}");
    let frame = server.ws_query(&session, SEND).await;
    assert_eq!(
        frame["payload"]["data"]["chat"]["send"]["ok"], true,
        "{frame}"
    );
    for document in [
        "{ config { get } }",
        "{ skills { bins } }",
        "{ node { pairRequests } }",
    ] {
        let answer = server.query(&session, document).await;
        assert!(answer["errors"].is_null(), "{document}: {answer}");
    }
}

#[tokio::test]
async fn a_subscription_needs_the_scope_of_its_events() {
    let server = Server::start().await;
    for (scopes, document, missing) in [
        (PAIRING, "subscription { sessionChanged { data } }", READ),
        (PAIRING, "subscription { allEvents { data } }", READ),
        (READ, "subscription { approvalEvent { data } }", APPROVALS),
        (
            WRITE,
            "subscription { x: approvalEvent { data } }",
            APPROVALS,
        ),
    ] {
        let frame = server
            .ws_query(&server.key(&[scopes]).await, document)
            .await;
        assert_eq!(
            frame["payload"]["errors"][0]["message"],
            format!("missing scope: {missing}"),
            "{document}: {frame}"
        );
    }
}

/// Open a subscription and wait until it listens to the gateway.
async fn listen(server: &Server, scopes: &[&str], document: &str) -> Socket {
    let before = server.state.broadcaster.graphql_broadcast.receiver_count();
    let mut socket = server.connect(&server.key(scopes).await).await.unwrap();
    subscribe(&mut socket, document).await;
    tokio::time::timeout(Duration::from_secs(5), async {
        while server.state.broadcaster.graphql_broadcast.receiver_count() == before {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("the subscription never listens");
    socket
}

#[tokio::test]
async fn all_events_leaves_out_what_the_key_may_not_see() {
    let server = Server::start().await;
    let document = "subscription { allEvents { data } }";
    let mut reader = listen(&server, &[READ], document).await;
    let mut approver = listen(&server, &[READ, APPROVALS], document).await;

    server
        .emit("exec.approval.requested", json!({ "command": "secret" }))
        .await;
    server.emit("session", json!({ "kind": "patch" })).await;

    let data = |frame: Value| frame["payload"]["data"]["allEvents"]["data"].clone();
    assert_eq!(
        data(next_frame(&mut reader).await),
        json!({ "kind": "patch" })
    );
    assert_eq!(
        data(next_frame(&mut approver).await),
        json!({ "command": "secret" })
    );
}

/// The scope comes from the RPC table, which answers "admin" for a name it does
/// not know: a typo would go unseen.
#[test]
fn every_declared_method_is_known_to_rpc() {
    let handled = MethodRegistry::new().method_names();
    for (type_name, field, operation) in all_operations() {
        if let Operation::Method(method) = operation {
            let in_scope_table =
                || authorize_method(method, "operator", &[WRITE.to_string()]).is_none();
            assert!(
                handled.iter().any(|name| name == method) || in_scope_table(),
                "{type_name}.{field} names {method}, which RPC does not know"
            );
        }
    }
}
