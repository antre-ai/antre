//! `GET /v1/models` and `GET /v1/models/{model}`: the provider models and
//! agents the calling key may use.

use {
    antre_gateway::state::GatewayState,
    axum::{
        Json,
        extract::{Path, State},
        http::HeaderMap,
    },
};

use crate::{
    access::{AGENT_MODEL_PREFIX, KeyGrant, authenticate},
    error::ApiError,
    passthrough,
    routes::ensure_enabled,
    state::ApiState,
    wire::models::{ModelEntry, ModelList},
};

const AGENT_OWNER: &str = "antre-agent";

pub async fn list_models(
    State(state): State<ApiState>,
    headers: HeaderMap,
) -> Result<Json<ModelList>, ApiError> {
    ensure_enabled(&state)?;
    let grant = authenticate(&state, &headers).await?;
    Ok(Json(ModelList {
        object: "list",
        data: visible_models(&state.gateway, &grant).await?,
    }))
}

pub async fn get_model(
    State(state): State<ApiState>,
    Path(model): Path<String>,
    headers: HeaderMap,
) -> Result<Json<ModelEntry>, ApiError> {
    ensure_enabled(&state)?;
    let grant = authenticate(&state, &headers).await?;
    visible_models(&state.gateway, &grant)
        .await?
        .into_iter()
        .find(|entry| entry.id == model)
        .map(Json)
        .ok_or_else(|| ApiError::model_not_found(&model))
}

async fn visible_models(
    state: &GatewayState,
    grant: &KeyGrant,
) -> Result<Vec<ModelEntry>, ApiError> {
    let mut entries = Vec::new();
    if grant.allows_passthrough()
        && let Some(registry) = passthrough::registry(state).await
    {
        let registry = registry.read().await;
        entries.extend(registry.list_models().iter().map(|info| ModelEntry {
            id: info.id.clone(),
            object: "model",
            created: info.created_at.unwrap_or(0),
            owned_by: info.provider.clone(),
        }));
    }
    for agent_id in agent_ids(state).await? {
        if grant.allows_agent(&agent_id) {
            entries.push(ModelEntry {
                id: format!("{AGENT_MODEL_PREFIX}{agent_id}"),
                object: "model",
                created: 0,
                owned_by: AGENT_OWNER.to_string(),
            });
        }
    }
    Ok(entries)
}

/// Ids of all agents, `main` first.
pub(crate) async fn agent_ids(state: &GatewayState) -> Result<Vec<String>, ApiError> {
    let mut ids = vec!["main".to_string()];
    if let Some(store) = state.services.agent_persona_store.as_ref() {
        let agents = store
            .list()
            .await
            .map_err(|error| ApiError::internal(format!("agent listing failed: {error}")))?;
        ids.extend(
            agents
                .into_iter()
                .map(|agent| agent.id)
                .filter(|id| id != "main"),
        );
    }
    Ok(ids)
}
