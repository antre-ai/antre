//! The provider accounts of the running server: built at startup, then kept
//! in step with the vault, `antre.toml` and the variables saved in the UI.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use {
    antre_accounts::{AccountStore, SecretVault},
    antre_config::{
        AntreConfig,
        schema::{ProvidersConfig, VaultProviderKeys},
    },
    antre_providers::{PendingDiscoveries, ProviderRegistry},
    anyhow::Context,
    tracing::{info, warn},
};

use crate::{
    auth::CredentialStore,
    provider_setup::{
        AccountSources, CredentialDirs, LocalModels, PendingImport, ProviderAccounts,
        ProviderAccountsSetup, RegistryTurn, keep_account_limits, report_external_credentials,
        with_shared_config,
    },
};

/// Models set up with the local-LLM page.
struct SavedLocalModels;

impl LocalModels for SavedLocalModels {
    #[cfg(feature = "local-llm")]
    fn ids(&self) -> Vec<String> {
        crate::local_llm_setup::LocalLlmConfig::load()
            .map(|config| {
                config
                    .models
                    .into_iter()
                    .map(|model| model.model_id)
                    .collect()
            })
            .unwrap_or_default()
    }

    #[cfg(not(feature = "local-llm"))]
    fn ids(&self) -> Vec<String> {
        Vec::new()
    }

    fn register(&self, registry: &mut ProviderRegistry, config: &ProvidersConfig) {
        super::helpers::restore_saved_local_llm_models(registry, config);
    }
}

/// What startup knows before the accounts are opened.
pub(super) struct StartupInput<'a> {
    pub config: &'a AntreConfig,
    /// The providers of the file, before voice and phone keys are merged in.
    pub providers: ProvidersConfig,
    pub vault: Option<Arc<dyn SecretVault>>,
    /// The server unsealed its vault without anyone's help.
    pub auto_unsealed: bool,
    pub credential_store: Arc<CredentialStore>,
    /// Where the credential files of earlier versions are.
    pub dirs: CredentialDirs,
}

/// The directories of this process.
pub(super) fn credential_dirs() -> CredentialDirs {
    CredentialDirs {
        own: antre_config::config_dir().unwrap_or_else(|| PathBuf::from(".antre")),
        shared: antre_config::user_global_config_dir_if_different(),
    }
}

/// The model lists asked for at startup, and the place of the registry that
/// will use them.
pub(crate) struct FirstDiscovery {
    pub turn: RegistryTurn,
    pub pending: PendingDiscoveries,
}

/// Provider accounts, with what decides how their secrets are written.
pub struct RunningAccounts {
    accounts: ProviderAccounts,
    credential_store: Arc<CredentialStore>,
    auto_unsealed: bool,
    /// Accounts were brought up to date with the vault open. A password
    /// login unseals the vault again each time, with nothing new to do.
    opened: AtomicBool,
    /// The user's own `antre.toml` is read too, being another file.
    reads_shared_file: bool,
}

/// Whether secrets are written encrypted. Under `auto`, only a server that
/// opens its vault by itself encrypts: any other would restart without its
/// accounts.
fn encrypts(policy: VaultProviderKeys, auto_unsealed: bool) -> bool {
    match policy {
        VaultProviderKeys::Auto => auto_unsealed,
        VaultProviderKeys::Always => true,
        VaultProviderKeys::Never => false,
    }
}

fn config_file_is_readable() -> bool {
    antre_config::loader::find_config_file()
        .is_none_or(|path| antre_config::loader::load_config(&path).is_ok())
}

/// The variables saved in the UI on top of `[env]`, and whether all of them
/// could be read.
async fn saved_variables(
    config: &AntreConfig,
    credential_store: &CredentialStore,
) -> (HashMap<String, String>, bool) {
    let count: Result<i64, _> = sqlx::query_scalar("SELECT COUNT(*) FROM env_variables")
        .fetch_one(credential_store.db_pool())
        .await;
    match (credential_store.get_all_env_values().await, count) {
        (Ok(saved), Ok(count)) => {
            let all_read = i64::try_from(saved.len()).is_ok_and(|read| read == count);
            (
                crate::mcp_service::merge_env_overrides(&config.env, saved),
                all_read,
            )
        },
        (saved, count) => {
            if let Err(error) = &saved {
                warn!(%error, "variables saved in the UI not read");
            }
            if let Err(error) = &count {
                warn!(%error, "variables saved in the UI not counted");
            }
            let saved = saved.unwrap_or_default();
            (
                crate::mcp_service::merge_env_overrides(&config.env, saved),
                false,
            )
        },
    }
}

/// `providers` with its `${VAR}` placeholders resolved from `env` too, and
/// the user's own file when asked.
fn resolved_providers(
    config: &AntreConfig,
    providers: ProvidersConfig,
    env: &HashMap<String, String>,
    read_shared_file: bool,
) -> ProvidersConfig {
    let config = AntreConfig {
        providers,
        ..config.clone()
    };
    let providers = match antre_config::resubstitute_config(&config, env) {
        Ok(resolved) => resolved.providers,
        Err(error) => {
            warn!(%error, "placeholders of the provider settings not resolved");
            config.providers
        },
    };
    if read_shared_file {
        with_shared_config(providers)
    } else {
        providers
    }
}

/// Open the accounts and give them to the providers. The registry is empty
/// until [`RunningAccounts::start_registry`].
pub(super) async fn open(input: StartupInput<'_>) -> anyhow::Result<RunningAccounts> {
    let StartupInput {
        config,
        providers,
        vault,
        auto_unsealed,
        credential_store,
        dirs,
    } = input;
    let policy = config.auth.vault_provider_keys;
    if policy == VaultProviderKeys::Always && vault.is_none() {
        warn!(
            "auth.vault_provider_keys is \"always\" but there is no vault: provider keys are not encrypted"
        );
    }
    let opened = match &vault {
        Some(vault) => vault.is_unsealed().await,
        None => true,
    };
    let (env, all_read) = saved_variables(config, &credential_store).await;
    let reads_shared_file = dirs.shared.is_some();
    let sources = AccountSources {
        providers: resolved_providers(config, providers, &env, reads_shared_file),
        env,
        complete: all_read && config_file_is_readable(),
    };
    let store = AccountStore::open(
        credential_store.db_pool().clone(),
        vault,
        encrypts(policy, auto_unsealed),
    )
    .await
    .context("failed to open the provider accounts")?;
    let accounts = ProviderAccounts::new(ProviderAccountsSetup {
        store,
        registry: Arc::new(tokio::sync::RwLock::new(ProviderRegistry::empty())),
        sources,
        dirs,
        context_windows: antre_providers::extract_cw_overrides(&config.models),
        local_models: Arc::new(SavedLocalModels),
        discover_models: true,
    });
    accounts.refresh().await;
    keep_account_limits(accounts.store()).await;
    antre_providers::set_account_store(accounts.store().clone());
    Ok(RunningAccounts {
        accounts,
        credential_store,
        auto_unsealed,
        opened: AtomicBool::new(opened),
        reads_shared_file,
    })
}

impl RunningAccounts {
    #[must_use]
    pub fn accounts(&self) -> &ProviderAccounts {
        &self.accounts
    }

    /// Put a registry with the shipped model lists in use at once, and ask
    /// the providers for theirs in the background.
    pub(super) async fn start_registry(&self) -> FirstDiscovery {
        let config = self.accounts.config();
        let env = self.accounts.env();
        let first = self.accounts.begin_rebuild();
        let discovery = FirstDiscovery {
            turn: self.accounts.begin_rebuild(),
            pending: ProviderRegistry::fire_discoveries(&config, &env),
        };
        let mut registry = ProviderRegistry::from_config_with_static_catalogs(
            &config,
            &env,
            self.accounts.context_windows().clone(),
        );
        SavedLocalModels.register(&mut registry, &config);
        self.accounts.install(first, registry).await;
        self.log_accounts();
        discovery
    }

    fn log_accounts(&self) {
        let view = self.accounts.store().view();
        for provider in self.accounts.config().providers.keys() {
            for resolved in view.of(provider) {
                let account = &resolved.account;
                info!(
                    provider,
                    account = %account.slug,
                    origin = ?account.origin,
                    source = account.reference.as_deref().unwrap_or("ui"),
                    unavailable = ?resolved.unavailable,
                    "provider account"
                );
            }
        }
        report_external_credentials(&self.accounts.file_config());
    }

    /// Ask every provider for its models again.
    pub(super) async fn refresh_models(&self) {
        // Another tool may have renewed the login it shares.
        self.accounts.refresh().await;
        let config = self.accounts.config();
        let registry = Arc::clone(self.accounts.registry());
        let mut registry = registry.write().await;
        for (provider, refreshed) in registry.refresh_dynamic_models(&config) {
            if !refreshed {
                continue;
            }
            let models = registry
                .list_models()
                .iter()
                .filter(|model| model.provider == provider)
                .count();
            info!(
                provider,
                models, "daily dynamic provider model refresh complete"
            );
        }
    }

    /// The file and the variables as they are now. The providers last read
    /// are kept when the file is not readable.
    async fn read_sources(&self) -> AccountSources {
        let loaded = tokio::task::spawn_blocking(|| {
            config_file_is_readable().then(antre_config::discover_and_load)
        })
        .await
        .unwrap_or_default();
        let readable = loaded.is_some();
        let config = loaded.unwrap_or_default();
        let (env, all_read) = saved_variables(&config, &self.credential_store).await;
        if readable {
            AccountSources {
                providers: resolved_providers(
                    &config,
                    config.providers.clone(),
                    &env,
                    self.reads_shared_file,
                ),
                env,
                complete: all_read,
            }
        } else {
            AccountSources {
                providers: self.accounts.file_config(),
                env: self.accounts.env(),
                complete: false,
            }
        }
    }

    /// `antre.toml` or the saved variables changed.
    pub async fn sources_changed(&self) {
        self.accounts.set_sources(self.read_sources().await).await;
    }

    /// The vault was unlocked by someone.
    pub async fn vault_unsealed(&self, policy: VaultProviderKeys) {
        let nothing_new =
            self.opened.swap(true, Ordering::AcqRel) && self.accounts.pending_import().is_none();
        if nothing_new {
            return;
        }
        let sources = self.read_sources().await;
        self.accounts
            .vault_unsealed(encrypts(policy, self.auto_unsealed), sources)
            .await;
        if let Some(PendingImport::Failed(detail)) = self.accounts.pending_import() {
            warn!(%detail, "provider keys of an earlier version still not imported");
        }
    }

    /// The vault was locked.
    pub async fn vault_sealed(&self) {
        self.opened.store(false, Ordering::Release);
        self.accounts.vault_sealed().await;
    }
}

#[cfg(all(test, feature = "vault"))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "provider_accounts_tests.rs"]
mod tests;
