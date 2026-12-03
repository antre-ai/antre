//! Shared state of the `/v1` and `/api/openai-api` routes.

use std::sync::Arc;

use {antre_auth::CredentialStore, antre_gateway::state::GatewayState};

use crate::rate_limit::KeyRateLimiter;

#[derive(Clone)]
pub struct ApiState {
    pub gateway: Arc<GatewayState>,
    /// Store of the API keys and their usage; `None` refuses every key.
    pub credentials: Option<Arc<CredentialStore>>,
    pub limiter: Arc<KeyRateLimiter>,
}

impl ApiState {
    #[must_use]
    pub fn new(gateway: Arc<GatewayState>) -> Self {
        let credentials = gateway.credential_store.clone();
        Self::with_credentials(gateway, credentials)
    }

    #[must_use]
    pub fn with_credentials(
        gateway: Arc<GatewayState>,
        credentials: Option<Arc<CredentialStore>>,
    ) -> Self {
        Self {
            gateway,
            credentials,
            limiter: Arc::new(KeyRateLimiter::default()),
        }
    }
}
