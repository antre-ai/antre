//! Router of the `/v1` surface and helpers shared by its handlers.

use {
    axum::{
        Router,
        routing::{get, post},
    },
    serde::de::DeserializeOwned,
};

use crate::{
    chat_routes::chat_completions, error::ApiError, models_routes, responses_routes::responses,
    settings_routes, state::ApiState,
};

/// `/v1/*` routes. Auth is done here with `openai.*` API keys, not by the
/// gateway's session middleware, so the gateway must treat `/v1/` as public.
pub fn v1_router<S>(state: ApiState) -> Router<S> {
    Router::new()
        .route("/v1/models", get(models_routes::list_models))
        .route("/v1/models/{*model}", get(models_routes::get_model))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1/responses", post(responses))
        .route("/v1/embeddings", post(embeddings))
        .with_state(state)
}

/// `/api/openai-api/*` routes of the settings page, behind the gateway's
/// session auth.
pub fn settings_router<S>(state: ApiState) -> Router<S> {
    Router::new()
        .route(
            "/api/openai-api/settings",
            get(settings_routes::get_settings).put(settings_routes::put_settings),
        )
        .route(
            "/api/openai-api/keys",
            get(settings_routes::list_keys).post(settings_routes::create_key),
        )
        .route(
            "/api/openai-api/keys/{id}",
            axum::routing::delete(settings_routes::revoke_key),
        )
        .with_state(state)
}

async fn embeddings(
    axum::extract::State(state): axum::extract::State<ApiState>,
    headers: axum::http::HeaderMap,
) -> Result<axum::response::Response, ApiError> {
    ensure_enabled(&state)?;
    crate::access::authenticate(&state, &headers).await?;
    Err(ApiError::not_found(
        "/v1/embeddings is not available: Antre's embedding providers are used for memory only",
    ))
}

pub(crate) fn ensure_enabled(state: &ApiState) -> Result<(), ApiError> {
    if state.gateway.config().openai_api.enabled {
        Ok(())
    } else {
        Err(ApiError::not_found(
            "The OpenAI-compatible API is turned off. Turn it on in Antre, in Settings › OpenAI-compatible API.",
        ))
    }
}

pub(crate) fn parse_body<T: DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    serde_json::from_slice(body)
        .map_err(|error| ApiError::invalid_request(format!("invalid request body: {error}")))
}

pub(crate) fn now_unix() -> i64 {
    time::OffsetDateTime::now_utc().unix_timestamp()
}
