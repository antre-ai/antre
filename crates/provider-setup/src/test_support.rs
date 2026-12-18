//! An account store in memory, and the server's accounts over it.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{collections::HashMap, path::Path, sync::Arc};

use {
    antre_accounts::{AccountStore, SecretVault},
    antre_config::schema::ProvidersConfig,
    antre_providers::ProviderRegistry,
    antre_vault::Vault,
    sqlx::SqlitePool,
};

use crate::{
    AccountSources, CredentialDirs, NoLocalModels, ProviderAccounts, ProviderAccountsSetup,
};

pub(crate) const VAULT_PASSWORD: &str = "password";

pub(crate) async fn pool() -> SqlitePool {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .in_memory(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    antre_vault::run_migrations(&pool).await.unwrap();
    pool
}

pub(crate) async fn store() -> AccountStore {
    AccountStore::open(pool().await, None, false).await.unwrap()
}

/// A vault set up before, locked as after a restart.
pub(crate) async fn locked_vault(pool: &SqlitePool) -> Arc<Vault> {
    let vault = Arc::new(Vault::new(pool.clone()).await.unwrap());
    vault.initialize(VAULT_PASSWORD).await.unwrap();
    vault.seal().await;
    vault
}

/// What a start of the server does, over `pool` and `dir`.
pub(crate) async fn start(
    pool: &SqlitePool,
    dir: &Path,
    vault: Option<Arc<Vault>>,
    encrypt: bool,
    sources: AccountSources,
) -> ProviderAccounts {
    let vault = vault.map(|vault| vault as Arc<dyn SecretVault>);
    let store = AccountStore::open(pool.clone(), vault, encrypt)
        .await
        .unwrap();
    let accounts = ProviderAccounts::new(ProviderAccountsSetup {
        store,
        registry: Arc::new(tokio::sync::RwLock::new(ProviderRegistry::empty())),
        sources,
        dirs: CredentialDirs {
            own: dir.to_path_buf(),
            shared: None,
        },
        context_windows: HashMap::new(),
        local_models: Arc::new(NoLocalModels),
        // No test calls a provider.
        discover_models: false,
    });
    accounts.refresh().await;
    accounts
}

pub(crate) fn sources(providers: ProvidersConfig, env: &[(&str, &str)]) -> AccountSources {
    AccountSources {
        providers,
        env: env
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect(),
        complete: true,
    }
}
