//! What an API key needs on each HTTP and WebSocket route.
//!
//! A route takes the same scope as the RPC method that does the same thing.
//! A route that is missing from [`ROUTES`] is refused to every API key, so a
//! new route has to be declared here. Sessions and local connections are not
//! limited.

use std::net::SocketAddr;

use {
    antre_auth::locality::is_local_connection,
    antre_gateway::{
        auth::{AuthIdentity, AuthMethod},
        methods::authorize_method,
    },
    antre_protocol::{roles, scopes},
    axum::{
        Json,
        extract::{ConnectInfo, MatchedPath, Request, State},
        http::{HeaderMap, Method, StatusCode},
        middleware::Next,
        response::{IntoResponse, Response},
    },
    tracing::debug,
};

use crate::{
    auth_middleware::{AuthResult, bearer_token, check_auth, grants},
    server::AppState,
};

/// What an API key needs to use a route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RouteAccess {
    /// Anyone, or the handler checks each caller by itself.
    Open,
    /// What this RPC method takes.
    Method(&'static str),
    /// This scope, for a route without an RPC method.
    Scope(&'static str),
}

use RouteAccess::{Method as Rpc, Open, Scope};

const READ: RouteAccess = Scope(scopes::READ);
const WRITE: RouteAccess = Scope(scopes::WRITE);
const ADMIN: RouteAccess = Scope(scopes::ADMIN);

const GET: Method = Method::GET;
const POST: Method = Method::POST;
const PUT: Method = Method::PUT;
const PATCH: Method = Method::PATCH;
const DELETE: Method = Method::DELETE;

static ROUTES: &[(Method, &str, RouteAccess)] = &[
    (GET, "/health", Open),
    // The RPC, GraphQL and OpenAI-compatible APIs check each operation.
    (POST, "/api/rpc", Open),
    (GET, "/ws", Open),
    (GET, "/ws/chat", Open),
    (GET, "/graphql", Open),
    (POST, "/graphql", Open),
    (GET, "/v1/models", Open),
    (GET, "/v1/models/{*model}", Open),
    (POST, "/v1/chat/completions", Open),
    (POST, "/v1/responses", Open),
    (POST, "/v1/embeddings", Open),
    // Logging in, first setup and pairing: the caller has no session yet.
    (GET, "/api/auth/status", Open),
    (POST, "/api/auth/setup", Open),
    (POST, "/api/auth/setup/passkey/register/begin", Open),
    (POST, "/api/auth/setup/passkey/register/finish", Open),
    (POST, "/api/auth/login", Open),
    (POST, "/api/auth/logout", Open),
    (POST, "/api/auth/passkey/auth/begin", Open),
    (POST, "/api/auth/passkey/auth/finish", Open),
    (GET, "/api/auth/session-ticket/redeem", Open),
    (POST, "/api/auth/pairing/redeem", Open),
    (POST, "/api/auth/pairing/requests", Open),
    (POST, "/api/auth/pairing/requests/poll", Open),
    (GET, "/api/auth/vault/status", Open),
    // Credentials. Admin only, so that a key never makes a stronger one.
    (POST, "/api/auth/password/change", ADMIN),
    (GET, "/api/auth/api-keys", ADMIN),
    (POST, "/api/auth/api-keys", ADMIN),
    (DELETE, "/api/auth/api-keys/{id}", ADMIN),
    (GET, "/api/auth/passkeys", ADMIN),
    (DELETE, "/api/auth/passkeys/{id}", ADMIN),
    (PATCH, "/api/auth/passkeys/{id}", ADMIN),
    (POST, "/api/auth/passkey/register/begin", ADMIN),
    (POST, "/api/auth/passkey/register/finish", ADMIN),
    (POST, "/api/auth/reset", ADMIN),
    (POST, "/api/auth/session-ticket", ADMIN),
    (POST, "/api/auth/pairing/offers", ADMIN),
    (GET, "/api/auth/pairing/offers/{id}", ADMIN),
    (DELETE, "/api/auth/pairing/offers/{id}", ADMIN),
    (POST, "/api/auth/pairing/requests/inspect", ADMIN),
    (POST, "/api/auth/pairing/requests/approve", ADMIN),
    (POST, "/api/auth/pairing/requests/deny", ADMIN),
    (GET, "/api/auth/devices", ADMIN),
    (DELETE, "/api/auth/devices/{id}", ADMIN),
    (POST, "/api/auth/vault/initialize", ADMIN),
    (POST, "/api/auth/vault/unlock", ADMIN),
    (POST, "/api/auth/vault/recovery", ADMIN),
    (POST, "/api/auth/vault/disable", ADMIN),
    (GET, "/api/openai-api/settings", ADMIN),
    (PUT, "/api/openai-api/settings", ADMIN),
    (GET, "/api/openai-api/keys", ADMIN),
    (POST, "/api/openai-api/keys", ADMIN),
    (DELETE, "/api/openai-api/keys/{id}", ADMIN),
    // Public pages and assets.
    (GET, "/api/public/identity", Open),
    (GET, "/auth/callback", Open),
    (GET, "/share/{share_id}", Open),
    (GET, "/share/{share_id}/og-image.svg", Open),
    (GET, "/login", Open),
    (GET, "/setup-required", Open),
    (GET, "/assets/v/{version}/{*path}", Open),
    (GET, "/assets/{*path}", Open),
    (GET, "/manifest.json", Open),
    (GET, "/sw.js", Open),
    (GET, "/offline.html", Open),
    (GET, "/certs/ca.pem", Open),
    // The page holds the same data as `/api/gon`.
    (GET, "/", READ),
    (GET, "/onboarding", READ),
    // Callbacks: each handler checks the signature or the secret.
    (POST, "/api/channels/msteams/{account_id}/webhook", Open),
    (POST, "/api/channels/slack/{account_id}/events", Open),
    (POST, "/api/channels/slack/{account_id}/interactions", Open),
    (POST, "/api/channels/slack/{account_id}/commands", Open),
    (POST, "/api/channels/telephony/{account_id}/status", Open),
    (POST, "/api/channels/telephony/{account_id}/answer", Open),
    (POST, "/api/channels/telephony/{account_id}/gather", Open),
    (Method::OPTIONS, "/api/webhooks/ingest/{public_id}", Open),
    (POST, "/api/webhooks/ingest/{public_id}", Open),
    // State of the gateway.
    (GET, "/api/bootstrap", READ),
    (GET, "/api/gon", READ),
    (GET, "/api/skills", Rpc("skills.list")),
    (GET, "/api/skills/search", Rpc("skills.list")),
    (GET, "/api/mcp", Rpc("mcp.list")),
    (GET, "/api/hooks", Rpc("hooks.list")),
    (GET, "/api/logs/download", Rpc("logs.tail")),
    (GET, "/metrics", READ),
    (GET, "/api/metrics", READ),
    (GET, "/api/metrics/summary", READ),
    (GET, "/api/metrics/history", READ),
    (GET, "/api/metrics/insights", READ),
    // Sessions.
    (GET, "/api/sessions", Rpc("sessions.list")),
    (
        GET,
        "/api/sessions/{session_key}/history",
        Rpc("chat.history"),
    ),
    (POST, "/api/sessions/{session_key}/upload", Rpc("chat.send")),
    (
        GET,
        "/api/sessions/{session_key}/media/{filename}",
        Rpc("chat.history"),
    ),
    (GET, "/api/stt/ws", Rpc("stt.transcribe")),
    // Configuration, secrets and the process.
    (GET, "/api/env", ADMIN),
    (POST, "/api/env", ADMIN),
    (DELETE, "/api/env/{id}", ADMIN),
    (GET, "/api/config", ADMIN),
    (POST, "/api/config", ADMIN),
    (POST, "/api/config/validate", ADMIN),
    (GET, "/api/config/template", ADMIN),
    (GET, "/api/config/provenance", ADMIN),
    (GET, "/api/data/export", ADMIN),
    (POST, "/api/data/import", ADMIN),
    (POST, "/api/data/import/preview", ADMIN),
    (POST, "/api/restart", ADMIN),
    (POST, "/api/system/update", ADMIN),
    // SSH and tunnels.
    (GET, "/api/ssh", ADMIN),
    (GET, "/api/ssh/doctor", ADMIN),
    (POST, "/api/ssh/host-key/scan", ADMIN),
    (POST, "/api/ssh/doctor/test-active", ADMIN),
    (POST, "/api/ssh/keys/generate", ADMIN),
    (POST, "/api/ssh/keys/import", ADMIN),
    (DELETE, "/api/ssh/keys/{id}", ADMIN),
    (POST, "/api/ssh/targets", ADMIN),
    (DELETE, "/api/ssh/targets/{id}", ADMIN),
    (POST, "/api/ssh/targets/{id}/default", ADMIN),
    (POST, "/api/ssh/targets/{id}/test", ADMIN),
    (POST, "/api/ssh/targets/{id}/pin", ADMIN),
    (DELETE, "/api/ssh/targets/{id}/pin", ADMIN),
    (GET, "/api/ngrok/status", ADMIN),
    (POST, "/api/ngrok/config", ADMIN),
    (GET, "/api/cloudflare-tunnel/status", ADMIN),
    (POST, "/api/cloudflare-tunnel/config", ADMIN),
    (GET, "/api/tailscale/status", ADMIN),
    (POST, "/api/tailscale/configure", ADMIN),
    (GET, "/api/netbird/status", ADMIN),
    (POST, "/api/netbird/configure", ADMIN),
    // Sandboxes.
    (GET, "/api/images/cached", READ),
    (DELETE, "/api/images/cached", ADMIN),
    (DELETE, "/api/images/cached/{tag}", ADMIN),
    (POST, "/api/images/build", ADMIN),
    (POST, "/api/images/check-packages", ADMIN),
    (GET, "/api/images/default", READ),
    (PUT, "/api/images/default", ADMIN),
    (GET, "/api/sandbox/shared-home", ADMIN),
    (PUT, "/api/sandbox/shared-home", ADMIN),
    (GET, "/api/sandbox/containers", READ),
    (POST, "/api/sandbox/containers/clean", ADMIN),
    (POST, "/api/sandbox/containers/{name}/stop", ADMIN),
    (DELETE, "/api/sandbox/containers/{name}", ADMIN),
    (GET, "/api/sandbox/available-backends", READ),
    (GET, "/api/sandbox/remote-backends", ADMIN),
    (PUT, "/api/sandbox/remote-backends", ADMIN),
    (GET, "/api/sandbox/disk-usage", READ),
    (POST, "/api/sandbox/daemon/restart", ADMIN),
    // Terminals and views. With `READ`, the session views only watch.
    (GET, "/api/terminal/windows", ADMIN),
    (POST, "/api/terminal/windows", ADMIN),
    (GET, "/api/terminal/ws", ADMIN),
    (GET, "/api/terminal/session/tabs", READ),
    (POST, "/api/terminal/session/tabs", ADMIN),
    (DELETE, "/api/terminal/session/tabs", ADMIN),
    (GET, "/api/terminal/session/ws", READ),
    (GET, "/api/browser/view/ws", READ),
    (GET, "/api/desktop/windows", READ),
    (GET, "/api/desktop/ws", READ),
    (GET, "/api/emulators/devices", READ),
    (GET, "/api/emulators/ws", READ),
    // Files and designs.
    (GET, "/api/workspace/raw", Rpc("workspace.read")),
    (GET, "/api/files/entries", READ),
    (DELETE, "/api/files/entries", WRITE),
    (GET, "/api/files/content", READ),
    (PUT, "/api/files/content", WRITE),
    (POST, "/api/files/directories", WRITE),
    (POST, "/api/files/move", WRITE),
    (GET, "/api/canvas/config", Rpc("canvas.config")),
    (GET, "/api/canvas/designs", Rpc("canvas.list")),
    (GET, "/api/canvas/designs/{id}", Rpc("canvas.get")),
    (
        GET,
        "/api/canvas/designs/{id}/versions",
        Rpc("canvas.versions"),
    ),
    (
        GET,
        "/api/canvas/designs/{id}/preview-url",
        Rpc("canvas.preview_url"),
    ),
    (
        POST,
        "/api/canvas/designs/{id}/revert",
        Rpc("canvas.revert"),
    ),
    (
        GET,
        "/api/canvas/designs/{id}/export/{format}",
        Rpc("canvas.get"),
    ),
    (
        POST,
        "/api/canvas/designs/{id}/publish",
        Rpc("canvas.publish"),
    ),
    (
        DELETE,
        "/api/canvas/shares/{share_id}",
        Rpc("canvas.unpublish"),
    ),
    // Push notifications.
    (GET, "/api/push/vapid-key", READ),
    (POST, "/api/push/subscribe", WRITE),
    (POST, "/api/push/unsubscribe", WRITE),
    (POST, "/api/push/presence", WRITE),
    (POST, "/api/push/test", WRITE),
    (GET, "/api/push/status", ADMIN),
    (GET, "/api/push/devices", ADMIN),
    (PUT, "/api/push/devices/{id}", WRITE),
    (DELETE, "/api/push/devices/{id}", WRITE),
    (POST, "/api/push/devices/{id}/presence", WRITE),
    // Mods.
    (GET, "/api/mods", Rpc("mods.list")),
    (GET, "/api/mods/ui", Rpc("mods.ui")),
    (GET, "/api/mods/registry", Rpc("mods.registry.list")),
    (POST, "/api/mods/registry/install", ADMIN),
    (GET, "/api/mods/updates", Rpc("mods.updates.check")),
    (POST, "/api/mods/{id}/update", ADMIN),
    (POST, "/api/mods/{id}/render", Rpc("mods.render")),
    (POST, "/api/mods/{id}/event", ADMIN),
    (POST, "/api/mods/{id}/command", ADMIN),
    (GET, "/api/mods/{id}/settings", Rpc("mods.settings.get")),
    (PUT, "/api/mods/{id}/settings", ADMIN),
    (POST, "/api/mods/install", ADMIN),
    (GET, "/api/mods/{id}", Rpc("mods.get")),
    (DELETE, "/api/mods/{id}", ADMIN),
    (POST, "/api/mods/{id}/grant", ADMIN),
    (POST, "/api/mods/{id}/revoke", ADMIN),
    (POST, "/api/mods/{id}/enable", ADMIN),
    (POST, "/api/mods/{id}/disable", ADMIN),
];

/// What is declared for a route, by its pattern (`/api/env/{id}`).
#[must_use]
pub fn route_access(method: &Method, pattern: &str) -> Option<RouteAccess> {
    // axum answers `HEAD` with the `GET` handler.
    let method = if method == Method::HEAD {
        &GET
    } else {
        method
    };
    ROUTES
        .iter()
        .find(|(verb, path, _)| verb == method && *path == pattern)
        .map(|(_, _, access)| *access)
}

/// Why a key with these scopes may not use the route, if it may not.
fn refusal(access: Option<RouteAccess>, granted: &[String]) -> Option<String> {
    if access == Some(Open) {
        return None;
    }
    if granted.is_empty() {
        return Some(
            "API key has no scopes — specify at least one scope when creating the key".into(),
        );
    }
    match access {
        Some(Open) => None,
        Some(Rpc(method)) => {
            authorize_method(method, roles::OPERATOR, granted).map(|error| error.message)
        },
        Some(Scope(scope)) => (!grants(granted, scope)).then(|| format!("missing scope: {scope}")),
        None => Some("this route is not available to API keys".into()),
    }
}

/// Refuse API keys that lack the scope of the route.
///
/// Runs inside `auth_gate`, and authenticates the key itself where that gate
/// lets everyone through, as on `/api/auth/*`.
pub async fn route_access_gate(
    State(state): State<AppState>,
    matched: Option<MatchedPath>,
    mut request: Request,
    next: Next,
) -> Response {
    let access = match &matched {
        Some(pattern) => route_access(request.method(), pattern.as_str()),
        // The fallback answers with the app page, which holds `/api/gon`.
        None => Some(READ),
    };
    if access == Some(Open) {
        return next.run(request).await;
    }
    if request.extensions().get::<AuthIdentity>().is_none() {
        let peer = request
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ConnectInfo(addr)| *addr);
        if let Some(identity) = key_identity(&state, request.headers(), peer).await {
            request.extensions_mut().insert(identity);
        }
    }
    let refused = request
        .extensions()
        .get::<AuthIdentity>()
        .filter(|identity| identity.method == AuthMethod::ApiKey)
        .and_then(|identity| refusal(access, &identity.scopes));
    let Some(message) = refused else {
        return next.run(request).await;
    };
    debug!(
        method = %request.method(),
        route = matched.as_ref().map(MatchedPath::as_str),
        message,
        "API key refused"
    );
    (
        StatusCode::FORBIDDEN,
        Json(serde_json::json!({ "code": "INSUFFICIENT_SCOPE", "error": message })),
    )
        .into_response()
}

async fn key_identity(
    state: &AppState,
    headers: &HeaderMap,
    peer: Option<SocketAddr>,
) -> Option<AuthIdentity> {
    bearer_token(headers)?;
    let store = state.gateway.credential_store.as_ref()?;
    let is_local = peer.is_some_and(|addr| {
        is_local_connection(
            headers,
            addr,
            state.gateway.behind_proxy,
            state.gateway.trust_docker_loopback,
        )
    });
    match check_auth(store, headers, is_local).await {
        AuthResult::Allowed(identity) => Some(identity),
        AuthResult::SetupRequired | AuthResult::Unauthorized => None,
    }
}

#[cfg(test)]
mod tests {
    use {super::*, std::collections::HashSet};

    fn scopes_of(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).to_string()).collect()
    }

    #[test]
    fn a_route_is_declared_once() {
        let mut seen = HashSet::new();
        for (method, path, _) in ROUTES {
            assert!(seen.insert((method, path)), "{method} {path}");
        }
    }

    #[test]
    fn an_undeclared_route_is_refused_to_every_key() {
        let access = route_access(&GET, "/api/not-declared");
        assert_eq!(access, None);
        assert!(refusal(access, &scopes_of(&[scopes::ADMIN])).is_some());
    }

    #[test]
    fn head_takes_the_scope_of_get() {
        assert_eq!(route_access(&Method::HEAD, "/api/config"), Some(ADMIN));
    }

    #[test]
    fn a_key_without_scopes_only_gets_open_routes() {
        assert!(refusal(Some(Open), &[]).is_none());
        for access in [READ, WRITE, ADMIN, Rpc("chat.history")] {
            assert!(refusal(Some(access), &[]).is_some(), "{access:?}");
        }
    }

    /// The routes that `start_gateway` adds are not in the router of the
    /// integration tests, which check the others.
    #[test]
    fn routes_added_at_startup_are_declared() {
        let sources = [
            include_str!("server/gateway.rs"),
            include_str!("server/runtime.rs"),
        ];
        let mut found = 0;
        for path in sources
            .iter()
            .flat_map(|source| source.split('"'))
            .filter(|text| text.starts_with("/api/") || text.starts_with("/certs/"))
        {
            found += 1;
            assert!(
                ROUTES.iter().any(|(_, declared, _)| *declared == path),
                "{path} is not declared in route_access.rs"
            );
        }
        assert!(found >= 8, "only {found} routes found in the sources");
    }
}
