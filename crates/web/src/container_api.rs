//! API of the containers that Antre makes, and of the engine they run on.

use {
    antre_httpd::AppState,
    axum::{
        Json,
        extract::{Path, Query, State},
        http::StatusCode,
        response::IntoResponse,
    },
};

use crate::{
    api::api_error_response,
    container_management::{managed_container_name, managed_container_prefixes},
};

const SANDBOX_CONTAINERS_LIST_FAILED: &str = "SANDBOX_CONTAINERS_LIST_FAILED";
const SANDBOX_CONTAINER_PREFIX_MISMATCH: &str = "SANDBOX_CONTAINER_PREFIX_MISMATCH";
const SANDBOX_CONTAINER_STOP_FAILED: &str = "SANDBOX_CONTAINER_STOP_FAILED";
const SANDBOX_CONTAINER_REMOVE_FAILED: &str = "SANDBOX_CONTAINER_REMOVE_FAILED";
const SANDBOX_CONTAINERS_CLEAN_FAILED: &str = "SANDBOX_CONTAINERS_CLEAN_FAILED";
const SANDBOX_DISK_USAGE_FAILED: &str = "SANDBOX_DISK_USAGE_FAILED";
const SANDBOX_DAEMON_RESTART_FAILED: &str = "SANDBOX_DAEMON_RESTART_FAILED";

pub async fn api_list_containers_handler(State(state): State<AppState>) -> impl IntoResponse {
    let prefixes = managed_container_prefixes(&state.gateway);
    match antre_tools::sandbox::list_running_containers_for_prefixes(&prefixes).await {
        Ok(containers) => Json(serde_json::json!({ "containers": containers })).into_response(),
        Err(e) => api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            SANDBOX_CONTAINERS_LIST_FAILED,
            e.to_string(),
        ),
    }
}

/// Which of the containers of a name: a session that changed engine leaves one
/// behind on the former. Without `backend`, all of them.
#[derive(serde::Deserialize)]
pub struct ContainerQuery {
    backend: Option<antre_tools::sandbox::ContainerBackend>,
}

pub async fn api_stop_container_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(query): Query<ContainerQuery>,
) -> impl IntoResponse {
    if !managed_container_name(&state.gateway, &name) {
        return api_error_response(
            StatusCode::FORBIDDEN,
            SANDBOX_CONTAINER_PREFIX_MISMATCH,
            "container name does not match expected prefix",
        );
    }
    match antre_tools::sandbox::stop_container(&name, query.backend).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            SANDBOX_CONTAINER_STOP_FAILED,
            e.to_string(),
        ),
    }
}

pub async fn api_remove_container_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(query): Query<ContainerQuery>,
) -> impl IntoResponse {
    if !managed_container_name(&state.gateway, &name) {
        return api_error_response(
            StatusCode::FORBIDDEN,
            SANDBOX_CONTAINER_PREFIX_MISMATCH,
            "container name does not match expected prefix",
        );
    }
    match antre_tools::sandbox::remove_container(&name, query.backend).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            SANDBOX_CONTAINER_REMOVE_FAILED,
            e.to_string(),
        ),
    }
}

pub async fn api_clean_all_containers_handler(State(state): State<AppState>) -> impl IntoResponse {
    let mut removed = 0usize;
    for prefix in managed_container_prefixes(&state.gateway) {
        match antre_tools::sandbox::clean_all_containers(&prefix).await {
            Ok(count) => removed += count,
            Err(e) => {
                return api_error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    SANDBOX_CONTAINERS_CLEAN_FAILED,
                    e.to_string(),
                );
            },
        }
    }
    Json(serde_json::json!({ "ok": true, "removed": removed })).into_response()
}

pub async fn api_disk_usage_handler() -> impl IntoResponse {
    match antre_tools::sandbox::container_disk_usage().await {
        Ok(usage) => Json(serde_json::json!({ "usage": usage })).into_response(),
        Err(e) => api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            SANDBOX_DISK_USAGE_FAILED,
            e.to_string(),
        ),
    }
}

pub async fn api_restart_daemon_handler(State(state): State<AppState>) -> impl IntoResponse {
    let prefixes = managed_container_prefixes(&state.gateway);
    match antre_tools::sandbox::restart_container_daemon(&prefixes).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            SANDBOX_DAEMON_RESTART_FAILED,
            e.to_string(),
        ),
    }
}
