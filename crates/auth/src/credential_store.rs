#[cfg(feature = "vault")]
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

#[cfg(feature = "vault")]
use antre_vault::Vault;
use sqlx::SqlitePool;

mod api_key_usage;
mod api_keys;
mod devices;
mod env_vars;
mod legacy;
mod openai_scopes;
mod passkeys;
mod sessions;
mod ssh;
#[cfg(test)]
mod tests;
mod types;
mod util;

pub use {
    api_key_usage::{ApiKeyUsageEvent, ApiKeyUsageRow},
    legacy::{AuthMode, AuthResult, ResolvedAuth, authorize_connect, resolve_auth},
    openai_scopes::{OpenAiScope, is_openai_scope_set, parse_openai_scopes},
    types::{
        ApiKeyEntry, ApiKeyVerification, AuthIdentity, AuthMethod, DeviceKind, DeviceLabel,
        EnvVarEntry, PasskeyEntry, SessionEntry, SshAuthMode, SshKeyEntry, SshResolvedTarget,
        SshTargetEntry, VALID_SCOPES,
    },
    util::is_loopback,
};

#[cfg(feature = "vault")]
pub use sessions::{PasswordVaultChangeError, VaultInitializeError, VaultInitializeOutcome};

/// Single-user credential store backed by SQLite.
pub struct CredentialStore {
    pool: SqlitePool,
    setup_complete: AtomicBool,
    /// When true, auth has been explicitly disabled via "remove all auth".
    /// The middleware and status endpoint treat this as "no auth configured".
    auth_disabled: AtomicBool,
    /// Encryption-at-rest vault for environment variables.
    #[cfg(feature = "vault")]
    vault: Option<Arc<Vault>>,
    #[cfg(feature = "vault")]
    vault_encryption_enabled: AtomicBool,
}
