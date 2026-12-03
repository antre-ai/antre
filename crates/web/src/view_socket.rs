//! Who may open a live view socket (browser, emulator, desktop): a
//! same-origin upgrade by a logged-in identity. The returned access says
//! whether it may also drive what it watches.

use std::net::SocketAddr;

use {
    antre_httpd::AppState,
    axum::{
        http::{HeaderMap, StatusCode, header},
        response::{IntoResponse, Response},
    },
};

use crate::terminal::{
    auth::{is_local_connection, is_same_origin},
    view_access::{Access, access},
};

/// Why a view socket was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rejection {
    CrossOrigin,
    Unauthorized,
    Forbidden,
}

impl IntoResponse for Rejection {
    fn into_response(self) -> Response {
        match self {
            Self::CrossOrigin => (
                StatusCode::FORBIDDEN,
                "cross-origin WebSocket connections are not allowed",
            )
                .into_response(),
            Self::Unauthorized => StatusCode::UNAUTHORIZED.into_response(),
            Self::Forbidden => StatusCode::FORBIDDEN.into_response(),
        }
    }
}

pub(crate) async fn authorize(
    headers: &HeaderMap,
    addr: SocketAddr,
    state: &AppState,
) -> Result<Access, Rejection> {
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        let host = headers
            .get(header::HOST)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        if !is_same_origin(origin, host) {
            return Err(Rejection::CrossOrigin);
        }
    }
    let is_local = is_local_connection(
        headers,
        addr,
        state.gateway.behind_proxy,
        state.gateway.trust_docker_loopback,
    );
    let Some(store) = state.gateway.credential_store.as_ref() else {
        return Err(Rejection::Unauthorized);
    };
    let identity = match antre_httpd::auth_middleware::check_auth(store, headers, is_local).await {
        antre_httpd::auth_middleware::AuthResult::Allowed(identity) => identity,
        _ => return Err(Rejection::Unauthorized),
    };
    match access(Some(&identity)) {
        Access::None => Err(Rejection::Forbidden),
        granted => Ok(granted),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn rejections_map_to_statuses() {
        assert_eq!(
            Rejection::CrossOrigin.into_response().status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            Rejection::Unauthorized.into_response().status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            Rejection::Forbidden.into_response().status(),
            StatusCode::FORBIDDEN
        );
    }
}
