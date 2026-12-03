//! `/api/mods` REST routes. Reads need an authenticated session; anything
//! that changes which code runs needs `operator.admin`, like the RPC side.

use std::sync::Arc;

use {
    antre_gateway::{
        auth::AuthIdentity,
        mods::{self as runtime, ModsApiError, ModsErrorKind},
        state::GatewayState,
    },
    antre_httpd::{AppState, auth_middleware::RequireAdmin},
    axum::{
        Json, Router,
        extract::{Path, State},
        http::StatusCode,
        response::{IntoResponse, Response},
        routing::{get, post},
    },
    serde::Deserialize,
};

fn respond(result: Result<serde_json::Value, ModsApiError>) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(error) => {
            let status = match error.kind {
                ModsErrorKind::BadRequest => StatusCode::BAD_REQUEST,
                ModsErrorKind::NotFound => StatusCode::NOT_FOUND,
                ModsErrorKind::Forbidden => StatusCode::FORBIDDEN,
                ModsErrorKind::Conflict => StatusCode::CONFLICT,
                ModsErrorKind::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
                ModsErrorKind::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (
                status,
                Json(serde_json::json!({ "code": error.code(), "error": error.message })),
            )
                .into_response()
        },
    }
}

#[derive(Deserialize)]
struct InstallBody {
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrantBody {
    consent_hash: String,
    #[serde(default)]
    deny: Vec<String>,
    #[serde(default)]
    enable: bool,
}

#[derive(Deserialize)]
struct RenderBody {
    surface: String,
}

#[derive(Deserialize)]
struct EventBody {
    surface: String,
    event: runtime::UiEvent,
}

#[derive(Deserialize)]
struct CommandBody {
    command: String,
}

#[derive(Deserialize)]
struct RegistryInstallBody {
    id: String,
    #[serde(default)]
    version: Option<String>,
}

#[derive(Deserialize)]
struct SettingsBody {
    values: std::collections::BTreeMap<String, serde_json::Value>,
}

async fn list_handler() -> Response {
    respond(runtime::list().await)
}

async fn get_handler(Path(id): Path<String>) -> Response {
    respond(runtime::get(&id).await)
}

async fn install_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Json(body): Json<InstallBody>,
) -> Response {
    respond(runtime::install(&state.gateway, &body.path).await)
}

async fn grant_handler(
    RequireAdmin(identity): RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<GrantBody>,
) -> Response {
    grant_as(&state.gateway, &identity, &id, &body).await
}

/// Admin scope is not enough: `runtime::grant` also refuses API keys.
async fn grant_as(
    gateway: &Arc<GatewayState>,
    identity: &AuthIdentity,
    id: &str,
    body: &GrantBody,
) -> Response {
    respond(
        runtime::grant(
            gateway,
            identity.method.into(),
            id,
            &body.consent_hash,
            &body.deny,
            body.enable,
        )
        .await,
    )
}

async fn revoke_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    respond(runtime::revoke(&state.gateway, &id).await)
}

async fn enable_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    respond(runtime::enable(&state.gateway, &id).await)
}

async fn disable_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    respond(runtime::disable(&state.gateway, &id).await)
}

async fn uninstall_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    respond(runtime::uninstall(&state.gateway, &id).await)
}

async fn ui_handler() -> Response {
    respond(runtime::ui().await)
}

async fn render_handler(Path(id): Path<String>, Json(body): Json<RenderBody>) -> Response {
    respond(runtime::render(&id, &body.surface).await)
}

async fn event_handler(
    _admin: RequireAdmin,
    Path(id): Path<String>,
    Json(body): Json<EventBody>,
) -> Response {
    respond(runtime::ui_event(&id, &body.surface, body.event).await)
}

async fn command_handler(
    _admin: RequireAdmin,
    Path(id): Path<String>,
    Json(body): Json<CommandBody>,
) -> Response {
    respond(runtime::run_command(&id, &body.command).await)
}

async fn settings_get_handler(Path(id): Path<String>) -> Response {
    respond(runtime::settings(&id).await)
}

async fn settings_put_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<SettingsBody>,
) -> Response {
    respond(runtime::set_settings(&state.gateway, &id, body.values).await)
}

async fn registry_list_handler() -> Response {
    respond(antre_gateway::mods_registry::list().await)
}

async fn updates_handler() -> Response {
    respond(antre_gateway::mods_registry::check_updates().await)
}

async fn registry_install_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Json(body): Json<RegistryInstallBody>,
) -> Response {
    respond(
        antre_gateway::mods_registry::install(&state.gateway, &body.id, body.version.as_deref())
            .await,
    )
}

async fn update_handler(
    _admin: RequireAdmin,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    respond(antre_gateway::mods_registry::update(&state.gateway, &id).await)
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/mods", get(list_handler))
        .route("/api/mods/ui", get(ui_handler))
        .route("/api/mods/registry", get(registry_list_handler))
        .route("/api/mods/registry/install", post(registry_install_handler))
        .route("/api/mods/updates", get(updates_handler))
        .route("/api/mods/{id}/update", post(update_handler))
        .route("/api/mods/{id}/render", post(render_handler))
        .route("/api/mods/{id}/event", post(event_handler))
        .route("/api/mods/{id}/command", post(command_handler))
        .route(
            "/api/mods/{id}/settings",
            get(settings_get_handler).put(settings_put_handler),
        )
        .route("/api/mods/install", post(install_handler))
        .route("/api/mods/{id}", get(get_handler).delete(uninstall_handler))
        .route("/api/mods/{id}/grant", post(grant_handler))
        .route("/api/mods/{id}/revoke", post(revoke_handler))
        .route("/api/mods/{id}/enable", post(enable_handler))
        .route("/api/mods/{id}/disable", post(disable_handler))
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_map_to_http_status() {
        let response = respond(Err(ModsApiError {
            kind: ModsErrorKind::Conflict,
            message: "consent required".into(),
        }));
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let response = respond(Err(ModsApiError {
            kind: ModsErrorKind::Unavailable,
            message: "off".into(),
        }));
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(respond(Ok(serde_json::json!({}))).status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn grant_refuses_admin_api_keys_but_not_sessions() {
        use antre_gateway::{
            auth::{AuthMethod, resolve_auth},
            services::GatewayServices,
        };
        let gateway = GatewayState::new(resolve_auth(None, None), GatewayServices::noop());
        let body = GrantBody {
            consent_hash: "h".into(),
            deny: Vec::new(),
            enable: true,
        };
        let identity = |method| AuthIdentity {
            method,
            scopes: vec!["operator.admin".into()],
        };

        let refused = grant_as(&gateway, &identity(AuthMethod::ApiKey), "acme.demo", &body).await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        let bytes = axum::body::to_bytes(refused.into_body(), 64 * 1024)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(json["code"], "FORBIDDEN");
        assert!(
            json["error"]
                .as_str()
                .unwrap()
                .contains("API keys cannot grant")
        );

        for method in [
            AuthMethod::Password,
            AuthMethod::Passkey,
            AuthMethod::Loopback,
        ] {
            let response = grant_as(&gateway, &identity(method), "acme.demo", &body).await;
            assert_ne!(response.status(), StatusCode::FORBIDDEN, "{method:?}");
        }
    }
}
