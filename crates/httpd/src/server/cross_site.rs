//! Refuses what a page of another site can send without a CORS preflight.
//!
//! CORS keeps other sites from reading answers, not from sending requests. A
//! gateway without a password trusts every local connection, so without this
//! any page open in the browser of that machine could act on it.

use {
    axum::{
        extract::{Request, State},
        http::{HeaderMap, StatusCode, header},
        middleware::Next,
        response::{IntoResponse, Json, Response},
    },
    tracing::warn,
};

use super::{
    AppState,
    handlers::{is_same_origin, websocket_origin_host},
};

/// Routes made for callers elsewhere, which check a key or a signature. They
/// never rely on a session or on a local connection.
fn serves_other_sites(path: &str) -> bool {
    path.starts_with("/v1/")
        || path.starts_with("/api/webhooks/ingest/")
        || path.starts_with("/api/channels/")
}

/// The `Origin` of another site. Clients that are not browsers send none.
fn foreign_origin(headers: &HeaderMap, behind_proxy: bool) -> Option<String> {
    let origin = headers.get(header::ORIGIN)?.to_str().unwrap_or("invalid");
    let host = websocket_origin_host(headers, behind_proxy).unwrap_or_default();
    (!is_same_origin(origin, &host)).then(|| origin.to_owned())
}

/// Refuse changes and WebSocket upgrades that come from another site, by the
/// rule of `/ws`.
pub(super) async fn cross_site_guard(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    let only_reads = request.method().is_safe() && !headers.contains_key(header::UPGRADE);
    if only_reads || serves_other_sites(request.uri().path()) {
        return next.run(request).await;
    }
    let Some(origin) = foreign_origin(headers, state.gateway.behind_proxy) else {
        return next.run(request).await;
    };
    warn!(
        origin,
        method = %request.method(),
        path = request.uri().path(),
        "refused a request from another site"
    );
    (
        StatusCode::FORBIDDEN,
        Json(serde_json::json!({
            "code": "CROSS_ORIGIN",
            "error": "requests from another site are not allowed",
        })),
    )
        .into_response()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(name, value)| ((*name).parse().unwrap(), value.parse().unwrap()))
            .collect()
    }

    #[test]
    fn only_another_site_is_foreign() {
        let host = ("host", "antre.local:18789");
        for (origin, foreign) in [
            ("https://antre.local:18789", false),
            ("https://evil.example", true),
            ("https://antre.local:1", true),
            ("null", true),
        ] {
            let headers = headers(&[host, ("origin", origin)]);
            assert_eq!(
                foreign_origin(&headers, false).is_some(),
                foreign,
                "{origin}"
            );
        }
        assert!(foreign_origin(&headers(&[host]), false).is_none());
    }

    #[test]
    fn the_public_host_counts_only_behind_a_proxy() {
        let headers = headers(&[
            ("host", "127.0.0.1:18789"),
            ("x-forwarded-host", "antre.example"),
            ("origin", "https://antre.example"),
        ]);
        assert!(foreign_origin(&headers, true).is_none());
        assert!(foreign_origin(&headers, false).is_some());
    }
}
