//! Live transcription WebSocket (`/api/stt/ws`).
//!
//! Bridges the browser socket to [`moltis_gateway::voice::stt_stream`], which
//! relays audio to the configured streaming STT provider.

use std::{net::SocketAddr, sync::LazyLock};

use {
    axum::{
        Extension, Json,
        extract::{
            ConnectInfo, State, WebSocketUpgrade,
            ws::{Message, WebSocket},
        },
        http::{HeaderMap, StatusCode, header},
        response::{IntoResponse, Response},
    },
    futures::{SinkExt, StreamExt},
    moltis_gateway::{
        auth::{AuthIdentity, CredentialStore},
        voice::stt_stream::{
            MAX_STREAMS_PER_IP, SttStreamFrame, SttStreamLimits, SttStreamSlot, SttStreamSlots,
            configured_limits, resolve_live_streaming_provider, run_stt_stream,
        },
    },
    moltis_httpd::{
        AppState,
        auth_middleware::{AuthResult, check_auth, require_scope},
    },
    std::sync::Arc,
    tokio::sync::mpsc,
    tracing::warn,
};

use crate::terminal::auth::{is_local_connection, is_same_origin, terminal_origin_host};

static STREAM_SLOTS: LazyLock<Arc<SttStreamSlots>> =
    LazyLock::new(|| SttStreamSlots::new(MAX_STREAMS_PER_IP));

type Rejection = (StatusCode, Json<serde_json::Value>);

fn reject(status: StatusCode, code: &str, message: &str) -> Rejection {
    (
        status,
        Json(serde_json::json!({ "code": code, "error": message })),
    )
}

/// Authenticate the upgrade and require the scope of the `stt.transcribe` RPC,
/// so a read-only API key cannot spend the provider's quota.
async fn authorize_stt_websocket(
    headers: &HeaderMap,
    existing_identity: Option<AuthIdentity>,
    credential_store: Option<&Arc<CredentialStore>>,
    is_local: bool,
) -> Result<(), Rejection> {
    let unauthenticated = || {
        reject(
            StatusCode::UNAUTHORIZED,
            "AUTH_NOT_AUTHENTICATED",
            "not authenticated",
        )
    };
    let identity = match existing_identity {
        Some(identity) => identity,
        None => {
            let store = credential_store.ok_or_else(unauthenticated)?;
            match check_auth(store, headers, is_local).await {
                AuthResult::Allowed(identity) => identity,
                AuthResult::SetupRequired | AuthResult::Unauthorized => {
                    return Err(unauthenticated());
                },
            }
        },
    };
    require_scope(Some(&identity), moltis_protocol::scopes::WRITE)
}

/// Upgrade to the live transcription socket after the same-origin check used
/// by the terminal socket and the scope check of `stt.transcribe`.
pub async fn api_stt_ws_upgrade_handler(
    ws: WebSocketUpgrade,
    identity: Option<Extension<AuthIdentity>>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(state): State<AppState>,
) -> Response {
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        let host = terminal_origin_host(&headers, state.gateway.behind_proxy).unwrap_or_default();
        if !is_same_origin(origin, &host) {
            warn!(origin, host = %host, remote = %addr, "rejected cross-origin STT WebSocket upgrade");
            return reject(
                StatusCode::FORBIDDEN,
                "CROSS_ORIGIN",
                "cross-origin WebSocket connections are not allowed",
            )
            .into_response();
        }
    }

    let is_local = is_local_connection(
        &headers,
        addr,
        state.gateway.behind_proxy,
        state.gateway.trust_docker_loopback,
    );
    if let Err(rejection) = authorize_stt_websocket(
        &headers,
        identity.map(|Extension(identity)| identity),
        state.gateway.credential_store.as_ref(),
        is_local,
    )
    .await
    {
        return rejection.into_response();
    }

    let Some(slot) = STREAM_SLOTS.try_acquire(addr.ip()) else {
        return reject(
            StatusCode::TOO_MANY_REQUESTS,
            "STT_STREAM_LIMIT",
            "too many live transcription streams",
        )
        .into_response();
    };
    let limits = configured_limits();
    ws.max_message_size(256 * 1024)
        .on_upgrade(move |socket| handle_stt_socket(socket, slot, limits))
}

async fn handle_stt_socket(socket: WebSocket, slot: SttStreamSlot, limits: SttStreamLimits) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let (frame_tx, frame_rx) = mpsc::channel(32);
    let (message_tx, mut message_rx) = mpsc::channel(32);

    let reader = tokio::spawn(async move {
        while let Some(Ok(message)) = ws_rx.next().await {
            let frame = match message {
                Message::Text(text) => SttStreamFrame::Text(text.to_string()),
                Message::Binary(audio) => SttStreamFrame::Binary(audio),
                Message::Close(_) => break,
                Message::Ping(_) | Message::Pong(_) => continue,
            };
            if frame_tx.send(frame).await.is_err() {
                break;
            }
        }
    });

    let writer = async move {
        while let Some(message) = message_rx.recv().await {
            let Ok(text) = serde_json::to_string(&message) else {
                continue;
            };
            if ws_tx.send(Message::Text(text.into())).await.is_err() {
                return;
            }
        }
        let _ = ws_tx.close().await;
    };

    tokio::join!(
        run_stt_stream(
            frame_rx,
            message_tx,
            resolve_live_streaming_provider,
            limits
        ),
        writer
    );
    reader.abort();
    drop(slot);
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    async fn status(headers: &HeaderMap, store: Option<&Arc<CredentialStore>>) -> StatusCode {
        match authorize_stt_websocket(headers, None, store, false).await {
            Ok(()) => StatusCode::SWITCHING_PROTOCOLS,
            Err((status, _)) => status,
        }
    }

    #[tokio::test]
    async fn upgrade_requires_write_scope() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let store = Arc::new(CredentialStore::new(pool).await.unwrap());
        let password = format!("test-{}", uuid::Uuid::new_v4());
        store.set_initial_password(&password).await.unwrap();

        assert_eq!(
            status(&HeaderMap::new(), Some(&store)).await,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            status(&HeaderMap::new(), None).await,
            StatusCode::UNAUTHORIZED
        );

        for (scope, expected) in [
            ("operator.read", StatusCode::FORBIDDEN),
            ("operator.write", StatusCode::SWITCHING_PROTOCOLS),
            ("operator.admin", StatusCode::SWITCHING_PROTOCOLS),
        ] {
            let (_, key) = store
                .create_api_key(scope, Some(&[scope.to_string()]))
                .await
                .unwrap();
            let mut headers = HeaderMap::new();
            headers.insert(
                header::AUTHORIZATION,
                format!("Bearer {key}").parse().unwrap(),
            );
            assert_eq!(status(&headers, Some(&store)).await, expected, "{scope}");
        }

        let session = store.create_session().await.unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            format!("moltis_session={session}").parse().unwrap(),
        );
        assert_eq!(
            status(&headers, Some(&store)).await,
            StatusCode::SWITCHING_PROTOCOLS
        );
    }
}
