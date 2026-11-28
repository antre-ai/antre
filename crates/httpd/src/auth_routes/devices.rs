//! `/api/auth/devices`: the browser sessions signed in to this daemon,
//! named when they came from pairing, each revocable on its own.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};

use {
    super::{AuthState, clear_session_response, extract_session_token, should_secure_cookie},
    crate::auth_middleware::RequireAdmin,
    antre_gateway::auth::SessionEntry,
};

#[derive(serde::Serialize)]
struct DeviceSession {
    #[serde(flatten)]
    session: SessionEntry,
    current: bool,
}

async fn current_session_id(state: &AuthState, headers: &HeaderMap) -> Option<String> {
    let token = extract_session_token(headers)?;
    state
        .credential_store
        .session_id(token)
        .await
        .ok()
        .flatten()
}

pub(super) async fn list_devices(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    headers: HeaderMap,
) -> Response {
    let sessions = match state.credential_store.list_sessions().await {
        Ok(sessions) => sessions,
        Err(error) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response();
        },
    };
    let current = current_session_id(&state, &headers).await;
    let devices: Vec<DeviceSession> = sessions
        .into_iter()
        .map(|session| DeviceSession {
            current: current.as_deref() == Some(session.id.as_str()),
            session,
        })
        .collect();
    Json(serde_json::json!({ "devices": devices })).into_response()
}

/// Sign a session out everywhere it is open: its cookie stops working and
/// its live WebSocket connections are dropped.
pub(super) async fn revoke_device(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let is_current = current_session_id(&state, &headers).await.as_deref() == Some(id.as_str());
    match state.credential_store.revoke_session(&id).await {
        Ok(true) => {},
        Ok(false) => return StatusCode::NOT_FOUND.into_response(),
        Err(error) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response();
        },
    }
    state
        .credential_store
        .audit_log("session_revoked", None, Some(&id))
        .await;
    state
        .gateway_state
        .disconnect_auth_session(&id, "session_revoked")
        .await;
    if is_current {
        let behind_proxy = state.gateway_state.behind_proxy;
        let secure = should_secure_cookie(state.gateway_state.tls_active, behind_proxy, &headers);
        return clear_session_response(&headers, behind_proxy, secure);
    }
    Json(serde_json::json!({ "ok": true })).into_response()
}
