//! API key authentication and what a key may call.

use {
    antre_auth::OpenAiScope,
    axum::http::{HeaderMap, header},
};

use crate::{error::ApiError, state::ApiState};

/// Prefix of model ids that name an Antre agent rather than a provider model.
pub const AGENT_MODEL_PREFIX: &str = "agent:";

/// A verified key and its grants.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyGrant {
    pub key_id: i64,
    scopes: Vec<OpenAiScope>,
}

impl KeyGrant {
    #[must_use]
    pub fn new(key_id: i64, scopes: Vec<OpenAiScope>) -> Self {
        Self { key_id, scopes }
    }

    #[must_use]
    pub fn allows_passthrough(&self) -> bool {
        self.scopes.contains(&OpenAiScope::Passthrough)
    }

    #[must_use]
    pub fn allows_agent(&self, agent_id: &str) -> bool {
        self.scopes.iter().any(|scope| scope.allows_agent(agent_id))
    }

    #[must_use]
    pub fn allows(&self, target: &Target) -> bool {
        match target {
            Target::Model(_) => self.allows_passthrough(),
            Target::Agent(id) => self.allows_agent(id),
        }
    }
}

/// What the request's `model` field names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// A provider model id from Antre's registry (`provider::model`).
    Model(String),
    /// An Antre agent id.
    Agent(String),
}

impl Target {
    #[must_use]
    pub fn parse(model: &str) -> Self {
        match model.strip_prefix(AGENT_MODEL_PREFIX) {
            Some(agent_id) => Self::Agent(agent_id.to_string()),
            None => Self::Model(model.to_string()),
        }
    }

    /// Label stored in usage records.
    #[must_use]
    pub fn label(&self) -> String {
        match self {
            Self::Model(id) => id.clone(),
            Self::Agent(id) => format!("{AGENT_MODEL_PREFIX}{id}"),
        }
    }
}

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then(|| token.trim())
        .filter(|token| !token.is_empty())
}

/// Verify the request's key: it must exist, be unrevoked, carry `openai.*`
/// scopes, and stay under its rate limit.
pub async fn authenticate(state: &ApiState, headers: &HeaderMap) -> Result<KeyGrant, ApiError> {
    let token = bearer_token(headers).ok_or_else(ApiError::invalid_api_key)?;
    let store = state
        .credentials
        .as_ref()
        .ok_or_else(ApiError::invalid_api_key)?;
    let verification = store
        .verify_openai_api_key(token)
        .await
        .map_err(|error| ApiError::internal(format!("key verification failed: {error}")))?
        .ok_or_else(ApiError::invalid_api_key)?;
    let scopes = verification
        .scopes
        .iter()
        .filter_map(|scope| OpenAiScope::parse(scope))
        .collect();
    let grant = KeyGrant::new(verification.key_id, scopes);
    let limit = state.gateway.config().openai_api.requests_per_minute;
    state
        .limiter
        .check(grant.key_id, limit)
        .map_err(ApiError::rate_limited)?;
    Ok(grant)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, axum::http::HeaderValue};

    #[test]
    fn parses_targets() {
        assert_eq!(
            Target::parse("openai::gpt-5"),
            Target::Model("openai::gpt-5".into())
        );
        assert_eq!(
            Target::parse("agent:writer"),
            Target::Agent("writer".into())
        );
        assert_eq!(Target::Agent("writer".into()).label(), "agent:writer");
    }

    #[test]
    fn grants_follow_scopes() {
        let grant = KeyGrant::new(1, vec![OpenAiScope::Agent("writer".into())]);
        assert!(grant.allows(&Target::Agent("writer".into())));
        assert!(!grant.allows(&Target::Agent("main".into())));
        assert!(!grant.allows(&Target::Model("m".into())));

        let passthrough = KeyGrant::new(2, vec![OpenAiScope::Passthrough]);
        assert!(passthrough.allows(&Target::Model("m".into())));
        assert!(!passthrough.allows(&Target::Agent("main".into())));
    }

    #[test]
    fn extracts_bearer_tokens() {
        let mut headers = HeaderMap::new();
        assert_eq!(bearer_token(&headers), None);
        headers.insert(header::AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert_eq!(bearer_token(&headers), None);
        headers.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert_eq!(bearer_token(&headers), None);
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("bearer mk_abc"),
        );
        assert_eq!(bearer_token(&headers), Some("mk_abc"));
    }
}
