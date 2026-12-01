//! End-to-end protocol coverage over an in-memory loopback.
//!
//! The SDK's v1 client drives `antre_acp::serve` over a duplex pipe, so these
//! exercise actual JSON-RPC framing, request/response correlation, and
//! notification ordering — no subprocess, no network.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};

use {
    agent_client_protocol::{
        self as sdk, Agent, Error as AcpError,
        v1::{ConnectionTo, schema as acp},
    },
    async_trait::async_trait,
    tokio::{
        io::{AsyncRead, AsyncWrite, DuplexStream, ReadBuf},
        sync::Notify,
        time::timeout,
    },
};

use antre_acp::{
    AcpBackend, BackendCapabilities, EchoBackend, LineLimits, SessionKey, SessionSetup,
    TurnUpdates, bounded_lines,
};

/// Every await in these tests should settle in milliseconds; the budget exists
/// to turn a hang into a failure rather than a stuck suite.
const TIMEOUT: Duration = Duration::from_secs(5);

// ---------------------------------------------------------------- test client

/// Records every `session/update` the client receives, in order.
#[derive(Clone, Default)]
struct TestClient {
    updates: Arc<Mutex<Vec<acp::SessionUpdate>>>,
}

impl TestClient {
    fn updates(&self) -> std::sync::MutexGuard<'_, Vec<acp::SessionUpdate>> {
        self.updates
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Concatenates the streamed agent message chunks.
    fn agent_text(&self) -> String {
        self.updates()
            .iter()
            .filter_map(|update| match update {
                acp::SessionUpdate::AgentMessageChunk(chunk) => match &chunk.content {
                    acp::ContentBlock::Text(text) => Some(text.text.clone()),
                    _ => None,
                },
                _ => None,
            })
            .collect()
    }

    fn kinds(&self) -> Vec<&'static str> {
        self.updates()
            .iter()
            .map(|update| match update {
                acp::SessionUpdate::UserMessageChunk(_) => "user",
                acp::SessionUpdate::AgentMessageChunk(_) => "message",
                acp::SessionUpdate::AgentThoughtChunk(_) => "thought",
                acp::SessionUpdate::ToolCall(_) => "tool_call",
                acp::SessionUpdate::ToolCallUpdate(_) => "tool_call_update",
                _ => "other",
            })
            .collect()
    }
}

// -------------------------------------------------------------- test backends

/// Backend whose turn blocks until released, so a cancel can be delivered while
/// `session/prompt` is genuinely in flight.
#[derive(Default)]
struct BlockingBackend {
    started: Arc<Notify>,
    release: Arc<Notify>,
}

#[async_trait]
impl AcpBackend for BlockingBackend {
    async fn create_session(&self, _setup: &SessionSetup) -> anyhow::Result<SessionKey> {
        Ok(SessionKey::namespaced("blocking"))
    }

    async fn prompt(
        &self,
        _key: &SessionKey,
        _prompt: String,
        updates: TurnUpdates,
    ) -> anyhow::Result<acp::StopReason> {
        updates.agent_message("working");
        self.started.notify_one();
        self.release.notified().await;
        // Reports success: the protocol layer is responsible for turning a
        // cancelled turn into `StopReason::Cancelled`.
        Ok(acp::StopReason::EndTurn)
    }

    async fn cancel(&self, _key: &SessionKey) -> anyhow::Result<()> {
        self.release.notify_one();
        Ok(())
    }
}

/// Backend that always fails, to check errors surface as JSON-RPC errors.
struct FailingBackend;

#[async_trait]
impl AcpBackend for FailingBackend {
    async fn create_session(&self, _setup: &SessionSetup) -> anyhow::Result<SessionKey> {
        Err(anyhow::anyhow!("no sessions today"))
    }

    async fn prompt(
        &self,
        _key: &SessionKey,
        _prompt: String,
        _updates: TurnUpdates,
    ) -> anyhow::Result<acp::StopReason> {
        Err(anyhow::anyhow!("turn exploded"))
    }

    async fn cancel(&self, _key: &SessionKey) -> anyhow::Result<()> {
        Ok(())
    }
}

/// Backend advertising and serving `session/load`.
struct ResumableBackend;

#[async_trait]
impl AcpBackend for ResumableBackend {
    async fn create_session(&self, _setup: &SessionSetup) -> anyhow::Result<SessionKey> {
        Ok(SessionKey::namespaced("resumable"))
    }

    async fn load_session(
        &self,
        key: &SessionKey,
        _setup: &SessionSetup,
    ) -> anyhow::Result<Vec<acp::SessionUpdate>> {
        if key.as_str() == "acp:missing" {
            return Err(antre_acp::SessionNotFound.into());
        }
        if key.as_str() == "acp:broken" {
            return Err(anyhow::anyhow!("history store unavailable"));
        }
        Ok(vec![
            acp::SessionUpdate::UserMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "earlier question".to_string(),
            ))),
            acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "earlier answer".to_string(),
            ))),
        ])
    }

    async fn prompt(
        &self,
        _key: &SessionKey,
        _prompt: String,
        _updates: TurnUpdates,
    ) -> anyhow::Result<acp::StopReason> {
        Ok(acp::StopReason::EndTurn)
    }

    async fn cancel(&self, _key: &SessionKey) -> anyhow::Result<()> {
        Ok(())
    }

    fn capabilities(&self) -> BackendCapabilities {
        BackendCapabilities { load_session: true }
    }
}

/// Backend that mints keys outside the ACP namespace, and records whether
/// `load_session` was reached.
#[derive(Default)]
struct EscapingBackend {
    loaded: Arc<AtomicBool>,
}

#[async_trait]
impl AcpBackend for EscapingBackend {
    async fn create_session(&self, _setup: &SessionSetup) -> anyhow::Result<SessionKey> {
        Ok(SessionKey::new("web:escaped"))
    }

    async fn load_session(
        &self,
        _key: &SessionKey,
        _setup: &SessionSetup,
    ) -> anyhow::Result<Vec<acp::SessionUpdate>> {
        self.loaded.store(true, Ordering::SeqCst);
        Ok(Vec::new())
    }

    async fn prompt(
        &self,
        _key: &SessionKey,
        _prompt: String,
        _updates: TurnUpdates,
    ) -> anyhow::Result<acp::StopReason> {
        Ok(acp::StopReason::EndTurn)
    }

    async fn cancel(&self, _key: &SessionKey) -> anyhow::Result<()> {
        Ok(())
    }

    fn capabilities(&self) -> BackendCapabilities {
        BackendCapabilities { load_session: true }
    }
}

// ------------------------------------------------------------------- plumbing

/// Duplex stream that records every byte written through it, so a test can
/// assert on exactly what the agent put on the wire.
struct Tee {
    inner: DuplexStream,
    seen: Arc<Mutex<Vec<u8>>>,
}

impl AsyncRead for Tee {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl AsyncWrite for Tee {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let written = std::task::ready!(Pin::new(&mut self.inner).poll_write(cx, buf))?;
        self.seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extend_from_slice(&buf[..written]);
        Poll::Ready(Ok(written))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// Serves `backend` on one end of a pipe and runs `body` as an ACP client on
/// the other. Returns what `body` returned and every byte the agent wrote.
async fn with_client<T>(
    backend: Arc<dyn AcpBackend>,
    client: TestClient,
    body: impl AsyncFnOnce(ConnectionTo<Agent>) -> T,
) -> (T, Vec<u8>) {
    let (agent_io, client_io) = tokio::io::duplex(64 * 1024);
    let wire = Arc::new(Mutex::new(Vec::new()));
    let (agent_read, agent_write) = tokio::io::split(Tee {
        inner: agent_io,
        seen: Arc::clone(&wire),
    });
    let agent = tokio::spawn(antre_acp::serve(backend, agent_read, agent_write));

    let (client_read, client_write) = tokio::io::split(client_io);
    let (transport, _drain) = bounded_lines(
        client_read,
        client_write,
        LineLimits::new(1024 * 1024, 1024 * 1024),
    );
    let output = sdk::Client
        .v1()
        .on_receive_notification(
            async move |notification: acp::SessionNotification, _cx| {
                client.updates().push(notification.update);
                Ok(())
            },
            sdk::on_receive_notification!(),
        )
        .on_receive_request(
            async move |_request: acp::RequestPermissionRequest, responder, _cx| {
                responder.respond(acp::RequestPermissionResponse::new(
                    acp::RequestPermissionOutcome::Cancelled,
                ))
            },
            sdk::on_receive_request!(),
        )
        .connect_with(
            transport,
            async |cx: ConnectionTo<Agent>| Ok(body(cx).await),
        )
        .await
        .expect("client connection");
    drop(timeout(TIMEOUT, agent).await);
    let bytes = wire
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    (output, bytes)
}

async fn request<Req: sdk::JsonRpcRequest>(
    cx: &ConnectionTo<Agent>,
    request: Req,
) -> Result<Req::Response, AcpError> {
    timeout(TIMEOUT, cx.send_request(request).block_task())
        .await
        .expect("request timed out")
}

async fn initialize(cx: &ConnectionTo<Agent>) -> acp::InitializeResponse {
    request(
        cx,
        acp::InitializeRequest::new(sdk::schema::ProtocolVersion::V1)
            .client_info(acp::Implementation::new("test-client", "0.0.0").title("Test Client")),
    )
    .await
    .expect("initialize failed")
}

async fn new_session(cx: &ConnectionTo<Agent>) -> acp::SessionId {
    request(cx, acp::NewSessionRequest::new(std::env::temp_dir()))
        .await
        .expect("session/new failed")
        .session_id
}

// ---------------------------------------------------------------------- tests

#[tokio::test]
async fn initialize_negotiates_version_and_reports_capabilities() {
    let (response, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| initialize(&cx).await,
    )
    .await;
    assert_eq!(response.protocol_version, sdk::schema::ProtocolVersion::V1);
    // The echo backend has nothing to resume, so it must not claim it can.
    assert!(!response.agent_capabilities.load_session);
    let info = response.agent_info.expect("agent_info advertised");
    assert_eq!(info.name, "antre");
}

#[tokio::test]
async fn initialize_reports_load_session_when_the_backend_supports_it() {
    let (response, _) = with_client(
        Arc::new(ResumableBackend),
        TestClient::default(),
        async |cx| initialize(&cx).await,
    )
    .await;
    assert!(response.agent_capabilities.load_session);
}

#[tokio::test]
async fn authenticate_succeeds_without_credentials() {
    let (result, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            request(
                &cx,
                acp::AuthenticateRequest::new(acp::AuthMethodId::from("none".to_string())),
            )
            .await
        },
    )
    .await;
    assert!(result.is_ok(), "local clients need no authentication");
}

#[tokio::test]
async fn prompt_streams_updates_before_returning_a_stop_reason() {
    let client = TestClient::default();
    let observed = client.clone();
    let (response, _) = with_client(Arc::new(EchoBackend::new()), client, async |cx| {
        initialize(&cx).await;
        let session_id = new_session(&cx).await;
        let response = request(
            &cx,
            acp::PromptRequest::new(session_id, vec![acp::ContentBlock::from(
                "hello world".to_string(),
            )]),
        )
        .await
        .expect("prompt failed");
        // Every update must already have arrived by the time the call resolves,
        // otherwise the agent looks mute and then dumps everything at once.
        (response, observed.agent_text(), observed.kinds())
    })
    .await;
    let (response, text, kinds) = response;
    assert_eq!(response.stop_reason, acp::StopReason::EndTurn);
    assert_eq!(text, "hello world");
    assert_eq!(
        kinds.first(),
        Some(&"thought"),
        "thought precedes the reply: {kinds:?}"
    );
    assert!(kinds.iter().filter(|kind| **kind == "message").count() > 1);
}

#[tokio::test]
async fn cancel_resolves_the_pending_prompt_as_cancelled() {
    let backend = Arc::new(BlockingBackend::default());
    let started = Arc::clone(&backend.started);
    let (response, _) = with_client(backend, TestClient::default(), async |cx| {
        initialize(&cx).await;
        let session_id = new_session(&cx).await;
        let turn = cx.send_request(acp::PromptRequest::new(session_id.clone(), vec![
            acp::ContentBlock::from("start working".to_string()),
        ]));

        // Cancel only once the turn is genuinely in flight.
        timeout(TIMEOUT, started.notified())
            .await
            .expect("turn never started");
        cx.send_notification(acp::CancelNotification::new(session_id))
            .expect("cancel sent");

        timeout(TIMEOUT, turn.block_task())
            .await
            .expect("prompt did not resolve promptly after cancel")
            .expect("prompt failed")
    })
    .await;
    assert_eq!(response.stop_reason, acp::StopReason::Cancelled);
}

#[tokio::test]
async fn a_long_turn_does_not_hold_other_sessions() {
    let backend = Arc::new(BlockingBackend::default());
    let started = Arc::clone(&backend.started);
    let release = Arc::clone(&backend.release);
    let (session, _) = with_client(backend, TestClient::default(), async |cx| {
        initialize(&cx).await;
        let first = new_session(&cx).await;
        let turn = cx.send_request(acp::PromptRequest::new(first, vec![
            acp::ContentBlock::from("busy".to_string()),
        ]));
        timeout(TIMEOUT, started.notified())
            .await
            .expect("turn never started");
        // Served while the first turn is still running.
        let second = new_session(&cx).await;
        release.notify_one();
        timeout(TIMEOUT, turn.block_task())
            .await
            .expect("turn resolves")
            .expect("prompt failed");
        second
    })
    .await;
    assert!(session.to_string().starts_with("acp:"));
}

#[tokio::test]
async fn unknown_session_id_is_rejected_with_invalid_params() {
    let (error, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            request(
                &cx,
                acp::PromptRequest::new(
                    acp::SessionId::from("acp:never-created".to_string()),
                    vec![acp::ContentBlock::from("hello".to_string())],
                ),
            )
            .await
            .expect_err("unknown session must be rejected")
        },
    )
    .await;
    assert_eq!(error.code, AcpError::invalid_params().code);
}

#[tokio::test]
async fn cancel_for_unknown_session_does_not_panic() {
    let (session_id, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            // Notifications carry no reply, so the check here is that the
            // connection survives and still serves the next request.
            cx.send_notification(acp::CancelNotification::new(acp::SessionId::from(
                "acp:never-created".to_string(),
            )))
            .expect("cancel sent");
            new_session(&cx).await
        },
    )
    .await;
    assert!(session_id.to_string().starts_with("acp:"));
}

#[tokio::test]
async fn backend_failures_surface_as_errors_not_panics() {
    let (error, _) = with_client(
        Arc::new(FailingBackend),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            request(&cx, acp::NewSessionRequest::new(std::env::temp_dir()))
                .await
                .expect_err("failing backend must produce an error")
        },
    )
    .await;
    assert_eq!(error.code, AcpError::internal_error().code);
}

#[tokio::test]
async fn load_session_replays_history_before_responding() {
    let client = TestClient::default();
    let observed = client.clone();
    let (kinds, _) = with_client(Arc::new(ResumableBackend), client, async |cx| {
        initialize(&cx).await;
        let session_id = new_session(&cx).await;
        request(
            &cx,
            acp::LoadSessionRequest::new(session_id, std::env::temp_dir()),
        )
        .await
        .expect("session/load failed");
        observed.kinds()
    })
    .await;
    assert_eq!(kinds, vec!["user", "message"]);
}

#[tokio::test]
async fn load_session_is_method_not_found_when_unsupported() {
    let (error, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            let session_id = new_session(&cx).await;
            request(
                &cx,
                acp::LoadSessionRequest::new(session_id, std::env::temp_dir()),
            )
            .await
            .expect_err("echo backend cannot resume")
        },
    )
    .await;
    assert_eq!(error.code, AcpError::method_not_found().code);
}

#[tokio::test]
async fn load_session_classifies_missing_and_operational_failures() {
    let ((missing, broken), _) = with_client(
        Arc::new(ResumableBackend),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            let missing = request(
                &cx,
                acp::LoadSessionRequest::new(
                    acp::SessionId::from("acp:missing".to_string()),
                    std::env::temp_dir(),
                ),
            )
            .await
            .expect_err("missing session should fail");
            let broken = request(
                &cx,
                acp::LoadSessionRequest::new(
                    acp::SessionId::from("acp:broken".to_string()),
                    std::env::temp_dir(),
                ),
            )
            .await
            .expect_err("history read failure should fail");
            (missing, broken)
        },
    )
    .await;
    assert_eq!(missing.code, AcpError::invalid_params().code);
    assert_eq!(broken.code, AcpError::internal_error().code);
}

#[tokio::test]
async fn load_session_refuses_ids_outside_the_acp_namespace() {
    let backend = Arc::new(EscapingBackend::default());
    let loaded = Arc::clone(&backend.loaded);
    let (error, _) = with_client(backend, TestClient::default(), async |cx| {
        initialize(&cx).await;
        // A Web UI session key, named directly by the client. Nothing in the
        // registry rules it out — only the namespace does.
        request(
            &cx,
            acp::LoadSessionRequest::new(
                acp::SessionId::from("web:someone-elses-session".to_string()),
                std::env::temp_dir(),
            ),
        )
        .await
        .expect_err("foreign session ids must be refused")
    })
    .await;
    assert_eq!(error.code, AcpError::invalid_params().code);
    assert!(
        !loaded.load(Ordering::SeqCst),
        "backend must never be asked to resolve an out-of-namespace key"
    );
}

#[tokio::test]
async fn new_session_rejects_a_backend_key_outside_the_acp_namespace() {
    let (error, _) = with_client(
        Arc::new(EscapingBackend::default()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            request(&cx, acp::NewSessionRequest::new(std::env::temp_dir()))
                .await
                .expect_err("an out-of-namespace backend key must not reach the client")
        },
    )
    .await;
    assert_eq!(error.code, AcpError::internal_error().code);
}

#[tokio::test]
async fn sessions_are_namespaced_so_they_cannot_collide_with_other_surfaces() {
    let (session_id, _) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            new_session(&cx).await
        },
    )
    .await;
    assert!(
        session_id.to_string().starts_with("acp:"),
        "ACP sessions must live in their own namespace: {session_id}"
    );
}

/// stdout is the wire: with a subscriber installed and `#[instrument]` spans
/// firing throughout the turn, every byte the agent emits must still be
/// protocol framing.
#[tokio::test]
async fn wire_carries_only_protocol_framing_while_tracing_is_active() {
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_max_level(tracing::Level::TRACE)
        .try_init();

    let ((), bytes) = with_client(
        Arc::new(EchoBackend::new()),
        TestClient::default(),
        async |cx| {
            initialize(&cx).await;
            let session_id = new_session(&cx).await;
            request(
                &cx,
                acp::PromptRequest::new(session_id, vec![acp::ContentBlock::from(
                    "trace me".to_string(),
                )]),
            )
            .await
            .expect("prompt failed");
        },
    )
    .await;

    let text = String::from_utf8(bytes).expect("wire must be UTF-8");
    assert!(!text.is_empty(), "expected protocol traffic");

    let mut frames = 0;
    for line in text.split('\n').filter(|line| !line.is_empty()) {
        let frame: serde_json::Value = serde_json::from_str(line)
            .unwrap_or_else(|error| panic!("non-JSON byte on the wire: {error}: {line:?}"));
        assert_eq!(
            frame.get("jsonrpc").and_then(serde_json::Value::as_str),
            Some("2.0"),
            "every frame must be JSON-RPC: {line}"
        );
        frames += 1;
    }
    assert!(frames >= 3, "expected initialize + session/new + prompt");
}
