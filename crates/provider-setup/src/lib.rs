use {async_trait::async_trait, serde_json::Value};

pub mod error;

mod account_payload;
mod backups;
mod config_helpers;
mod custom_providers;
mod environment;
mod key_store;
mod known_providers;
mod limits;
mod oauth;
mod ollama;
mod provider_accounts;
mod provider_base_url;
mod service;
#[cfg(test)]
mod test_support;

/// Callback for publishing events to connected clients.
///
/// The gateway wires this up to its WebSocket broadcast mechanism so the
/// provider-setup crate doesn't depend on the gateway's internal types.
#[async_trait]
pub trait SetupBroadcaster: Send + Sync {
    async fn broadcast(&self, topic: &str, payload: Value);
}

// ── Re-exports ─────────────────────────────────────────────────────────────
// Preserve the existing public API: all items previously accessible as
// `antre_provider_setup::Foo` remain accessible at the crate root.

pub use {
    backups::credential_backups,
    config_helpers::with_shared_config,
    environment::{provider_variable_names, provider_variables},
    key_store::{KeyStore, ProviderConfig},
    known_providers::{AuthType, KnownProvider, known_providers},
    limits::keep_account_limits,
    oauth::report_external_credentials,
    provider_accounts::{
        AccountSources, CredentialDirs, LocalModels, NoLocalModels, PendingImport,
        ProviderAccounts, ProviderAccountsSetup, RegistryTurn,
    },
    service::{ErrorParser, LiveProviderSetupService},
};
