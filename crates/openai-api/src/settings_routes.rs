//! `/api/openai-api/*`: settings page of the OpenAI-compatible API. Behind
//! the gateway's session auth; every route also requires `operator.admin`.

use std::collections::HashMap;

use {
    antre_auth::{ApiKeyUsageRow, AuthIdentity, is_openai_scope_set, parse_openai_scopes},
    antre_config::schema::{OpenAiAgentTools, OpenAiApiConfig},
    axum::{
        Extension, Json,
        extract::{Path, State},
        http::StatusCode,
        response::{IntoResponse, Response},
    },
    serde::{Deserialize, Serialize},
};

use crate::state::ApiState;

/// Days of usage shown on the settings page.
pub const USAGE_DAYS: u32 = 30;
const MAX_LABEL_LEN: usize = 100;

#[derive(Debug)]
pub struct SettingsError {
    status: StatusCode,
    message: String,
}

impl SettingsError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }

    fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, message)
    }
}

impl IntoResponse for SettingsError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(serde_json::json!({ "error": self.message })),
        )
            .into_response()
    }
}

type SettingsResult<T> = Result<Json<T>, SettingsError>;

fn require_admin(identity: Option<Extension<AuthIdentity>>) -> Result<(), SettingsError> {
    match identity {
        Some(Extension(identity)) if identity.has_scope("operator.admin") => Ok(()),
        Some(_) => Err(SettingsError::new(
            StatusCode::FORBIDDEN,
            "insufficient scope: operator.admin required",
        )),
        None => Err(SettingsError::new(
            StatusCode::UNAUTHORIZED,
            "not authenticated",
        )),
    }
}

fn credential_store(state: &ApiState) -> Result<&antre_auth::CredentialStore, SettingsError> {
    state
        .credentials
        .as_deref()
        .ok_or_else(|| SettingsError::internal("credential store unavailable"))
}

pub async fn get_settings(
    State(state): State<ApiState>,
    identity: Option<Extension<AuthIdentity>>,
) -> SettingsResult<OpenAiApiConfig> {
    require_admin(identity)?;
    Ok(Json(state.gateway.config().openai_api.clone()))
}

#[derive(Debug, Deserialize)]
pub struct SettingsUpdate {
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    requests_per_minute: Option<u32>,
    #[serde(default)]
    agent_timeout_secs: Option<u64>,
    #[serde(default)]
    agent_tools: Option<OpenAiAgentTools>,
    #[serde(default)]
    allowed_origins: Option<Vec<String>>,
}

impl SettingsUpdate {
    fn apply(self, config: &mut OpenAiApiConfig) {
        if let Some(enabled) = self.enabled {
            config.enabled = enabled;
        }
        if let Some(limit) = self.requests_per_minute {
            config.requests_per_minute = limit;
        }
        if let Some(timeout) = self.agent_timeout_secs {
            config.agent_timeout_secs = timeout;
        }
        if let Some(tools) = self.agent_tools {
            config.agent_tools = tools;
        }
        if let Some(origins) = self.allowed_origins {
            config.allowed_origins = origins
                .into_iter()
                .map(|origin| origin.trim().to_string())
                .filter(|origin| !origin.is_empty())
                .collect();
        }
    }
}

pub async fn put_settings(
    State(state): State<ApiState>,
    identity: Option<Extension<AuthIdentity>>,
    Json(update): Json<SettingsUpdate>,
) -> SettingsResult<OpenAiApiConfig> {
    require_admin(identity)?;
    let mut updated = state.gateway.config().openai_api.clone();
    update.apply(&mut updated);
    if let Some((field, message)) = updated.problems().into_iter().next() {
        return Err(SettingsError::bad_request(format!("{field}: {message}")));
    }
    let saved = updated.clone();
    antre_config::update_config(move |config| config.openai_api = saved)
        .map_err(|error| SettingsError::internal(format!("failed to save settings: {error}")))?;
    antre_gateway::config_reload::reload(&state.gateway).await;
    Ok(Json(updated))
}

#[derive(Debug, Serialize)]
pub struct KeyView {
    id: i64,
    label: String,
    key_prefix: String,
    created_at: String,
    scopes: Vec<String>,
    usage: Vec<ApiKeyUsageRow>,
}

#[derive(Debug, Serialize)]
pub struct AgentView {
    id: String,
    name: String,
}

#[derive(Debug, Serialize)]
pub struct KeysResponse {
    keys: Vec<KeyView>,
    agents: Vec<AgentView>,
    usage_days: u32,
}

pub async fn list_keys(
    State(state): State<ApiState>,
    identity: Option<Extension<AuthIdentity>>,
) -> SettingsResult<KeysResponse> {
    require_admin(identity)?;
    let store = credential_store(&state)?;
    let (keys, usage) = tokio::try_join!(store.list_api_keys(), store.api_key_usage(USAGE_DAYS))
        .map_err(|error| SettingsError::internal(error.to_string()))?;
    let mut usage_by_key: HashMap<i64, Vec<ApiKeyUsageRow>> = HashMap::new();
    for row in usage {
        usage_by_key.entry(row.key_id).or_default().push(row);
    }
    let keys = keys
        .into_iter()
        .filter_map(|key| {
            let scopes = key.scopes.filter(|scopes| is_openai_scope_set(scopes))?;
            Some(KeyView {
                usage: usage_by_key.remove(&key.id).unwrap_or_default(),
                id: key.id,
                label: key.label,
                key_prefix: key.key_prefix,
                created_at: key.created_at,
                scopes,
            })
        })
        .collect();
    Ok(Json(KeysResponse {
        keys,
        agents: agents(&state).await?,
        usage_days: USAGE_DAYS,
    }))
}

async fn agents(state: &ApiState) -> Result<Vec<AgentView>, SettingsError> {
    let mut views = vec![AgentView {
        id: "main".into(),
        name: "main".into(),
    }];
    if let Some(store) = state.gateway.services.agent_persona_store.as_ref() {
        let agents = store
            .list()
            .await
            .map_err(|error| SettingsError::internal(error.to_string()))?;
        for agent in agents {
            if agent.id == "main" {
                views[0].name = agent.name;
            } else {
                views.push(AgentView {
                    id: agent.id,
                    name: agent.name,
                });
            }
        }
    }
    Ok(views)
}

#[derive(Debug, Deserialize)]
pub struct CreateKey {
    label: String,
    scopes: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct CreatedKey {
    id: i64,
    /// Shown once; only a salted hash is stored.
    key: String,
}

pub async fn create_key(
    State(state): State<ApiState>,
    identity: Option<Extension<AuthIdentity>>,
    Json(body): Json<CreateKey>,
) -> Result<(StatusCode, Json<CreatedKey>), SettingsError> {
    require_admin(identity)?;
    let label = body.label.trim();
    if label.is_empty() || label.chars().count() > MAX_LABEL_LEN {
        return Err(SettingsError::bad_request(format!(
            "label must be 1-{MAX_LABEL_LEN} characters"
        )));
    }
    let scopes: Vec<String> = parse_openai_scopes(&body.scopes)
        .map_err(|error| SettingsError::bad_request(error.to_string()))?
        .iter()
        .map(ToString::to_string)
        .collect();
    let store = credential_store(&state)?;
    let (id, key) = store
        .create_api_key(label, Some(&scopes))
        .await
        .map_err(|error| SettingsError::internal(error.to_string()))?;
    Ok((StatusCode::CREATED, Json(CreatedKey { id, key })))
}

pub async fn revoke_key(
    State(state): State<ApiState>,
    identity: Option<Extension<AuthIdentity>>,
    Path(id): Path<i64>,
) -> SettingsResult<serde_json::Value> {
    require_admin(identity)?;
    let store = credential_store(&state)?;
    let is_openai_key = store
        .list_api_keys()
        .await
        .map_err(|error| SettingsError::internal(error.to_string()))?
        .into_iter()
        .any(|key| key.id == id && key.scopes.as_deref().is_some_and(is_openai_scope_set));
    if !is_openai_key {
        return Err(SettingsError::new(StatusCode::NOT_FOUND, "no such key"));
    }
    store
        .revoke_api_key(id)
        .await
        .map_err(|error| SettingsError::internal(error.to_string()))?;
    state.limiter.forget(id);
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn update_applies_only_given_fields() {
        let mut config = OpenAiApiConfig::default();
        let update: SettingsUpdate = serde_json::from_value(serde_json::json!({
            "enabled": true,
            "allowed_origins": [" https://a.example ", ""]
        }))
        .unwrap_or_else(|error| panic!("{error}"));
        update.apply(&mut config);
        assert!(config.enabled);
        assert_eq!(config.requests_per_minute, 60);
        assert_eq!(config.allowed_origins, vec![
            "https://a.example".to_string()
        ]);
    }

    #[test]
    fn admin_is_required() {
        use antre_auth::AuthMethod;
        assert!(require_admin(None).is_err());
        let reader = AuthIdentity {
            method: AuthMethod::ApiKey,
            scopes: vec!["operator.read".into()],
        };
        assert_eq!(
            require_admin(Some(Extension(reader))).unwrap_err().status,
            StatusCode::FORBIDDEN
        );
        let owner = AuthIdentity {
            method: AuthMethod::Password,
            scopes: Vec::new(),
        };
        assert!(require_admin(Some(Extension(owner))).is_ok());
    }
}
