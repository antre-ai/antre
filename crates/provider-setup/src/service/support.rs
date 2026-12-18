use {
    antre_service_traits::ServiceError,
    serde_json::{Map, Value},
    tracing::info,
};

use crate::provider_accounts::describe_error;

pub(crate) fn progress_payload(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

pub(crate) struct ProviderSetupTiming {
    operation: &'static str,
    provider: String,
    started: std::time::Instant,
}

impl ProviderSetupTiming {
    pub(crate) fn start(operation: &'static str, provider: Option<&str>) -> Self {
        let provider_name = provider.unwrap_or("<missing>").to_string();
        info!(
            operation,
            provider = %provider_name,
            "provider setup operation started"
        );
        Self {
            operation,
            provider: provider_name,
            started: std::time::Instant::now(),
        }
    }
}

impl Drop for ProviderSetupTiming {
    fn drop(&mut self) {
        info!(
            operation = self.operation,
            provider = %self.provider,
            elapsed_ms = self.started.elapsed().as_millis(),
            "provider setup operation finished"
        );
    }
}

/// A refusal of the account store, as the UI shows it.
pub(crate) fn account_error(error: antre_accounts::Error) -> ServiceError {
    ServiceError::message(describe_error(&error))
}

pub type ErrorParser = fn(&str, Option<&str>) -> Value;

pub(crate) fn default_error_parser(raw: &str, _provider: Option<&str>) -> Value {
    serde_json::json!({ "type": "unknown", "detail": raw })
}

#[derive(Clone)]
pub(crate) struct PendingOAuthFlow {
    pub(crate) provider_name: String,
    pub(crate) oauth_config: antre_oauth::OAuthConfig,
    pub(crate) verifier: String,
    pub(crate) account: PendingAccount,
}

/// The account an OAuth flow logs in.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct PendingAccount {
    /// The one to log in again; a new one when `None`.
    pub(crate) id: Option<String>,
    pub(crate) label: Option<String>,
}

/// How a login the UI waits for ended, keyed by the flow id `oauth_start`
/// returned. Read once by `oauth_status`, then dropped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum LoginOutcome {
    /// With the id of the account logged in.
    Done(String),
    Failed(String),
}

pub(crate) type LoginOutcomes =
    std::sync::Arc<tokio::sync::RwLock<std::collections::HashMap<String, LoginOutcome>>>;
