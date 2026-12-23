//! `LiveProviderSetupService` — runtime implementation of
//! `ProviderSetupService`.

use std::{collections::HashMap, sync::Arc};

use {
    antre_accounts::Origin,
    antre_config::schema::{AccountUnavailable, ProvidersConfig},
    antre_providers::ProviderRegistry,
    antre_service_traits::{ProviderSetupService, ServiceResult},
    async_trait::async_trait,
    serde_json::{Map, Value},
    tokio::sync::RwLock,
};

pub use super::support::ErrorParser;
use {
    super::support::{LoginOutcomes, PendingOAuthFlow, default_error_parser},
    crate::{
        ProviderAccounts, SetupBroadcaster,
        known_providers::{AuthType, KnownProvider},
    },
};

// ── LiveProviderSetupService ───────────────────────────────────────────────

pub struct LiveProviderSetupService {
    pub(crate) accounts: ProviderAccounts,
    pub(crate) pending_oauth: Arc<RwLock<HashMap<String, PendingOAuthFlow>>>,
    /// Ends of the logins started by `oauth_start`, for `oauth_status`.
    pub(crate) login_outcomes: LoginOutcomes,
    /// When set, local-only providers (local-llm, ollama) are hidden from
    /// the available list because they cannot run on cloud VMs.
    pub(crate) deploy_platform: Option<String>,
    /// Shared priority models list from `LiveModelService`. Updated by
    /// `save_model` so the dropdown ordering reflects the latest preference.
    pub(crate) priority_models: Option<Arc<RwLock<Vec<String>>>>,
    /// Injected error parser for interpreting provider API errors.
    pub(crate) error_parser: ErrorParser,
    /// Address the OAuth callback server binds to. Defaults to `127.0.0.1`
    /// for local development; set to `0.0.0.0` in Docker / remote
    /// deployments so the callback port is reachable from the host.
    pub(crate) callback_bind_addr: String,
}

impl LiveProviderSetupService {
    #[must_use]
    pub fn new(accounts: ProviderAccounts, deploy_platform: Option<String>) -> Self {
        Self {
            accounts,
            pending_oauth: Arc::new(RwLock::new(HashMap::new())),
            login_outcomes: Arc::new(RwLock::new(HashMap::new())),
            deploy_platform,
            priority_models: None,
            error_parser: default_error_parser,
            callback_bind_addr: "127.0.0.1".to_string(),
        }
    }

    /// Set a custom error parser for interpreting provider API errors.
    pub fn with_error_parser(mut self, parser: ErrorParser) -> Self {
        self.error_parser = parser;
        self
    }

    /// Set the bind address for the OAuth callback server.
    ///
    /// Defaults to `127.0.0.1`. Pass `0.0.0.0` when the gateway is
    /// bound to all interfaces (e.g. Docker) so the OAuth callback port
    /// is reachable from the host.
    pub fn with_callback_bind_addr(mut self, addr: String) -> Self {
        self.callback_bind_addr = addr;
        self
    }

    /// Wire the shared priority models handle from `LiveModelService` so
    /// `save_model` can update dropdown ordering at runtime.
    pub fn set_priority_models(&mut self, handle: Arc<RwLock<Vec<String>>>) {
        self.priority_models = Some(handle);
    }

    /// Set the broadcaster so validation can publish live progress events
    /// to the UI over WebSocket.
    pub fn set_broadcaster(&self, broadcaster: Arc<dyn SetupBroadcaster>) {
        self.accounts.set_broadcaster(broadcaster);
    }

    pub(crate) async fn emit_validation_progress(
        &self,
        provider: &str,
        request_id: Option<&str>,
        phase: &str,
        mut extra: Map<String, Value>,
    ) {
        let Some(broadcaster) = self.accounts.broadcaster() else {
            return;
        };

        let mut payload = Map::new();
        payload.insert("provider".to_string(), Value::String(provider.to_string()));
        payload.insert("phase".to_string(), Value::String(phase.to_string()));
        if let Some(id) = request_id {
            payload.insert("requestId".to_string(), Value::String(id.to_string()));
        }
        payload.append(&mut extra);

        broadcaster
            .broadcast("providers.validate.progress", Value::Object(payload))
            .await;
    }

    /// Whether the user has something to use or to fix on this provider.
    pub(crate) fn is_provider_configured(
        &self,
        provider: &KnownProvider,
        config: &ProvidersConfig,
    ) -> bool {
        // A subscription login made here counts even for a provider outside
        // the `offered` list.
        let subscription = provider.auth_type == AuthType::Oauth
            && config.get(provider.name).is_none_or(|entry| entry.enabled);
        if !(config.is_enabled(provider.name) || subscription) {
            return false;
        }
        let view = self.accounts.store().view();
        let has_account = view.of(provider.name).iter().any(|resolved| {
            resolved.account.origin == Origin::Ui
                || !matches!(
                    resolved.unavailable,
                    Some(AccountUnavailable::Missing | AccountUnavailable::Ignored)
                )
        });
        if has_account {
            return true;
        }
        #[cfg(feature = "local-llm")]
        if provider.auth_type == AuthType::Local && provider.name == "local-llm" {
            return self.accounts.dirs().own.join("local-llm.json").exists();
        }
        false
    }

    /// A registry for one check, never installed.
    pub(crate) fn build_registry(&self, config: &ProvidersConfig) -> ProviderRegistry {
        ProviderRegistry::from_env_with_config_and_overrides(
            config,
            &self.accounts.env(),
            HashMap::new(),
        )
    }
}

#[async_trait]
impl ProviderSetupService for LiveProviderSetupService {
    async fn available(&self) -> ServiceResult {
        self.available_inner().await
    }

    async fn save_key(&self, params: Value) -> ServiceResult {
        self.save_key_inner(params).await
    }

    async fn oauth_start(&self, params: Value) -> ServiceResult {
        self.oauth_start_inner(params).await
    }

    async fn oauth_complete(&self, params: Value) -> ServiceResult {
        self.oauth_complete_inner(params).await
    }

    async fn remove_key(&self, params: Value) -> ServiceResult {
        self.remove_key_inner(params).await
    }

    async fn import_external(&self, params: Value) -> ServiceResult {
        self.import_external_inner(params).await
    }

    async fn oauth_status(&self, params: Value) -> ServiceResult {
        self.oauth_status_inner(params).await
    }

    async fn validate_key(&self, params: Value) -> ServiceResult {
        self.validate_key_inner(params).await
    }

    async fn save_model(&self, params: Value) -> ServiceResult {
        self.save_model_inner(params).await
    }

    async fn save_models(&self, params: Value) -> ServiceResult {
        self.save_models_inner(params).await
    }

    async fn add_custom(&self, params: Value) -> ServiceResult {
        self.add_custom_inner(params).await
    }

    async fn accounts_list(&self, params: Value) -> ServiceResult {
        self.accounts_list_inner(params).await
    }

    async fn accounts_save(&self, params: Value) -> ServiceResult {
        self.accounts_save_inner(params).await
    }

    async fn accounts_remove(&self, params: Value) -> ServiceResult {
        self.accounts_remove_inner(params).await
    }

    async fn accounts_clear_limits(&self, params: Value) -> ServiceResult {
        self.accounts_clear_limits_inner(params).await
    }

    async fn accounts_reorder(&self, params: Value) -> ServiceResult {
        self.accounts_reorder_inner(params).await
    }

    async fn accounts_automatic(&self, params: Value) -> ServiceResult {
        self.accounts_automatic_inner(params).await
    }

    async fn accounts_choices(&self) -> ServiceResult {
        self.accounts_choices_inner().await
    }

    async fn accounts_backups(&self) -> ServiceResult {
        self.accounts_backups_inner().await
    }

    async fn accounts_delete_backups(&self) -> ServiceResult {
        self.accounts_delete_backups_inner().await
    }
}
