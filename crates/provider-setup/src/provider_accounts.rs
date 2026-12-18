//! The accounts of the running server: the store, what it is matched with,
//! and the registry built from it.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex, OnceLock, RwLock,
        atomic::{AtomicU64, Ordering},
    },
};

use {
    antre_accounts::{AccountStore, ImportSource, ProviderChange, SyncInput},
    antre_config::schema::ProvidersConfig,
    antre_providers::ProviderRegistry,
    serde::Serialize,
    tracing::{info, warn},
};

use crate::{
    SetupBroadcaster,
    config_helpers::set_provider_enabled_in_config,
    environment::{external_logins, provider_variables},
    error::{Error, Result},
    key_store::normalize_model_list,
};

/// Sent to clients after any change to the accounts.
pub(crate) const ACCOUNTS_CHANGED_EVENT: &str = "providers.accounts.changed";

/// What accounts are matched with: the file and the variables.
#[derive(Clone, Default)]
pub struct AccountSources {
    /// The providers of `antre.toml`, placeholders resolved.
    pub providers: ProvidersConfig,
    /// `[env]`, then the variables saved in the UI.
    pub env: HashMap<String, String>,
    /// `false` when the file or some variables could not be read: accounts
    /// that seem gone are then kept.
    pub complete: bool,
}

/// Models run by Antre itself, which have no account.
pub trait LocalModels: Send + Sync {
    /// Ids of the models set up on this machine.
    fn ids(&self) -> Vec<String>;
    /// Put them in a registry just built.
    fn register(&self, registry: &mut ProviderRegistry, config: &ProvidersConfig);
}

/// For builds without local models.
pub struct NoLocalModels;

impl LocalModels for NoLocalModels {
    fn ids(&self) -> Vec<String> {
        Vec::new()
    }

    fn register(&self, _registry: &mut ProviderRegistry, _config: &ProvidersConfig) {}
}

/// Where the credential files of earlier versions are.
#[derive(Debug, Clone, Default)]
pub struct CredentialDirs {
    /// This server's configuration directory.
    pub own: PathBuf,
    /// The user's one, when it is another: read once, never changed.
    pub shared: Option<PathBuf>,
}

/// Why keys saved by an earlier version are not in use yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "reason", content = "detail", rename_all = "snake_case")]
pub enum PendingImport {
    /// They will be encrypted, and the vault is locked.
    VaultLocked,
    Failed(String),
}

pub struct ProviderAccountsSetup {
    pub store: AccountStore,
    pub registry: Arc<tokio::sync::RwLock<ProviderRegistry>>,
    pub sources: AccountSources,
    pub dirs: CredentialDirs,
    /// `[models.*].context_window`.
    pub context_windows: HashMap<String, u32>,
    pub local_models: Arc<dyn LocalModels>,
    /// Whether a rebuild asks the providers for their models, rather than
    /// using the lists shipped with Antre.
    pub discover_models: bool,
}

struct Inner {
    store: AccountStore,
    registry: Arc<tokio::sync::RwLock<ProviderRegistry>>,
    sources: RwLock<AccountSources>,
    dirs: CredentialDirs,
    context_windows: HashMap<String, u32>,
    local_models: Arc<dyn LocalModels>,
    discover_models: bool,
    pending_import: Mutex<Option<PendingImport>>,
    last_turn: AtomicU64,
    installed_turn: AtomicU64,
    installed: tokio::sync::watch::Sender<()>,
    broadcaster: OnceLock<Arc<dyn SetupBroadcaster>>,
}

/// Cheap to clone; every clone is the same accounts.
#[derive(Clone)]
pub struct ProviderAccounts {
    inner: Arc<Inner>,
}

/// The place of a registry build among the others: an older build never
/// replaces a newer one.
#[derive(Debug, Clone, Copy)]
pub struct RegistryTurn(u64);

/// An error as text for people. Parse errors can quote the value they
/// stopped at, which may be a key, so only their position is kept.
pub(crate) fn describe_error(error: &antre_accounts::Error) -> String {
    match error {
        antre_accounts::Error::Json(error) => format!(
            "a credential file is not readable (line {}, column {})",
            error.line(),
            error.column()
        ),
        other => other.to_string(),
    }
}

impl ProviderAccounts {
    #[must_use]
    pub fn new(setup: ProviderAccountsSetup) -> Self {
        Self {
            inner: Arc::new(Inner {
                store: setup.store,
                registry: setup.registry,
                sources: RwLock::new(setup.sources),
                dirs: setup.dirs,
                context_windows: setup.context_windows,
                local_models: setup.local_models,
                discover_models: setup.discover_models,
                pending_import: Mutex::new(None),
                last_turn: AtomicU64::new(0),
                installed_turn: AtomicU64::new(0),
                installed: tokio::sync::watch::Sender::new(()),
                broadcaster: OnceLock::new(),
            }),
        }
    }

    #[must_use]
    pub fn store(&self) -> &AccountStore {
        &self.inner.store
    }

    #[must_use]
    pub fn registry(&self) -> &Arc<tokio::sync::RwLock<ProviderRegistry>> {
        &self.inner.registry
    }

    #[must_use]
    pub fn context_windows(&self) -> &HashMap<String, u32> {
        &self.inner.context_windows
    }

    pub(crate) fn dirs(&self) -> &CredentialDirs {
        &self.inner.dirs
    }

    fn sources(&self) -> AccountSources {
        self.inner
            .sources
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// The providers of `antre.toml` alone.
    #[must_use]
    pub fn file_config(&self) -> ProvidersConfig {
        self.sources().providers
    }

    /// `[env]` and the variables saved in the UI.
    #[must_use]
    pub fn env(&self) -> HashMap<String, String> {
        self.sources().env
    }

    /// The providers as they are used: the file, the UI's settings, every
    /// account and the local models. The only place this is put together.
    #[must_use]
    pub fn config(&self) -> ProvidersConfig {
        let mut config = self
            .inner
            .store
            .view()
            .providers_config(&self.file_config());
        let local_models = self.inner.local_models.ids();
        if !local_models.is_empty() {
            let entry = config.providers.entry("local".into()).or_default();
            if entry.models.is_empty() {
                entry.models = normalize_model_list(local_models.iter().cloned())
                    .into_iter()
                    .map(Into::into)
                    .collect();
            }
            config.local_models = local_models;
        }
        config
    }

    /// Publish changes to the connected clients from now on.
    pub fn set_broadcaster(&self, broadcaster: Arc<dyn SetupBroadcaster>) {
        let _ = self.inner.broadcaster.set(broadcaster);
    }

    pub(crate) fn broadcaster(&self) -> Option<&Arc<dyn SetupBroadcaster>> {
        self.inner.broadcaster.get()
    }

    /// Tell the clients that the accounts changed.
    pub async fn announce_change(&self) {
        if let Some(broadcaster) = self.broadcaster() {
            broadcaster
                .broadcast(ACCOUNTS_CHANGED_EVENT, serde_json::json!({}))
                .await;
        }
    }

    /// Why keys of an earlier version are not in use yet, if any.
    #[must_use]
    pub fn pending_import(&self) -> Option<PendingImport> {
        self.inner
            .pending_import
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Bring the store up to date: move the credential files of earlier
    /// versions, then match the accounts with the file and the environment.
    /// A problem is logged and kept for the UI; the server runs without the
    /// accounts it concerns.
    pub async fn refresh(&self) {
        self.import_files().await;
        if let Err(error) = self.sync().await {
            warn!(error = %describe_error(&error), "provider accounts not matched with the configuration");
        }
    }

    async fn import_files(&self) {
        let pending = match self.try_import().await {
            Ok(()) => None,
            Err(antre_accounts::Error::VaultLocked) => {
                warn!(
                    "provider keys of an earlier version stay in their files until the vault is unlocked"
                );
                Some(PendingImport::VaultLocked)
            },
            Err(error) => {
                let detail = describe_error(&error);
                warn!(error = %detail, "provider keys of an earlier version not imported");
                Some(PendingImport::Failed(detail))
            },
        };
        *self
            .inner
            .pending_import
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = pending;
    }

    async fn try_import(&self) -> antre_accounts::Result<()> {
        let config = self.file_config();
        let dirs = &self.inner.dirs;
        self.inner
            .store
            .import_files(&dirs.own, ImportSource::Own, &config)
            .await?;
        if let Some(shared) = &dirs.shared {
            self.inner
                .store
                .import_files(shared, ImportSource::Shared, &config)
                .await?;
        }
        Ok(())
    }

    async fn sync(&self) -> antre_accounts::Result<()> {
        let sources = self.sources();
        self.inner
            .store
            .sync(SyncInput {
                providers: &sources.providers,
                env: provider_variables(&sources.env),
                external: external_logins(&sources.providers),
                complete: sources.complete,
            })
            .await
    }

    /// The file or the variables changed.
    pub async fn set_sources(&self, sources: AccountSources) {
        *self
            .inner
            .sources
            .write()
            .unwrap_or_else(|e| e.into_inner()) = sources;
        self.refresh().await;
        self.queue_rebuild("sources changed");
        self.announce_change().await;
    }

    /// The vault was unlocked: read its secrets, write the ones stored so
    /// far as `encrypt` asks, and finish what waited for it.
    pub async fn vault_unsealed(&self, encrypt: bool, sources: AccountSources) {
        let store = &self.inner.store;
        store.set_encryption(encrypt);
        let rewritten = match store.reload().await {
            Ok(()) if encrypt => store.protect_secrets().await,
            Ok(()) => store.decrypt_secrets().await,
            Err(error) => Err(error),
        };
        match rewritten {
            Ok(0) => {},
            Ok(count) => info!(count, encrypt, "provider credentials rewritten"),
            Err(error) => {
                warn!(error = %describe_error(&error), "provider credentials not rewritten");
            },
        }
        self.set_sources(sources).await;
    }

    /// The vault was locked again: its accounts stop working.
    pub async fn vault_sealed(&self) {
        if let Err(error) = self.inner.store.reload().await {
            warn!(error = %describe_error(&error), "provider accounts not read again");
        }
        self.queue_rebuild("vault locked");
        self.announce_change().await;
    }

    /// Before the vault is turned off for good: write every secret readable
    /// without it, and the next ones too. Returns how many changed.
    pub async fn leave_vault(&self) -> Result<usize> {
        let store = &self.inner.store;
        let encrypted = store.encrypts();
        store.set_encryption(false);
        store.decrypt_secrets().await.map_err(|error| {
            store.set_encryption(encrypted);
            Error::message(describe_error(&error))
        })
    }

    /// Turn a provider on or off. The file is only written when it is what
    /// turns the provider off.
    pub(crate) async fn set_enabled(&self, provider: &str, enabled: bool) -> Result<()> {
        self.inner
            .store
            .change_provider(provider, ProviderChange {
                enabled: Some(enabled),
                ..ProviderChange::default()
            })
            .await
            .map_err(|error| Error::message(describe_error(&error)))?;
        if enabled {
            self.allow_in_file(provider)?;
        }
        Ok(())
    }

    /// Remove `enabled = false` from the provider's entry in `antre.toml`.
    pub(crate) fn allow_in_file(&self, provider: &str) -> Result<()> {
        let off = self
            .file_config()
            .get(provider)
            .is_some_and(|entry| !entry.enabled);
        if !off {
            return Ok(());
        }
        set_provider_enabled_in_config(provider, true)
            .map_err(|error| Error::message(error.to_string()))?;
        let mut sources = self
            .inner
            .sources
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = sources.providers.providers.get_mut(provider) {
            entry.enabled = true;
        }
        Ok(())
    }

    /// Take a turn before building a registry, for [`Self::install`].
    #[must_use]
    pub fn begin_rebuild(&self) -> RegistryTurn {
        RegistryTurn(self.inner.last_turn.fetch_add(1, Ordering::SeqCst) + 1)
    }

    /// Whether no other build began since `turn`.
    #[must_use]
    pub fn is_latest(&self, turn: RegistryTurn) -> bool {
        self.inner.last_turn.load(Ordering::SeqCst) == turn.0
    }

    /// Put a registry in use, unless a newer one already is.
    pub async fn install(&self, turn: RegistryTurn, registry: ProviderRegistry) -> bool {
        let mut current = self.inner.registry.write().await;
        if self.inner.installed_turn.load(Ordering::Acquire) > turn.0 {
            return false;
        }
        self.inner.installed_turn.store(turn.0, Ordering::Release);
        *current = registry;
        drop(current);
        self.inner.installed.send_replace(());
        true
    }

    /// Told each time a registry is put in use, which every change of the
    /// accounts ends with: for what keeps a credential outside the registry.
    #[must_use]
    pub fn registry_changes(&self) -> tokio::sync::watch::Receiver<()> {
        self.inner.installed.subscribe()
    }

    /// Build the registry again from the current accounts. Returns once the
    /// new models can be called.
    pub async fn rebuild(&self, reason: &'static str) {
        let started = std::time::Instant::now();
        let turn = self.begin_rebuild();
        let config = self.config();
        let env = self.env();
        let context_windows = self.inner.context_windows.clone();
        let local_models = Arc::clone(&self.inner.local_models);
        let discover = self.inner.discover_models;
        let built = tokio::task::spawn_blocking(move || {
            let build = if discover {
                ProviderRegistry::from_env_with_config_and_overrides
            } else {
                ProviderRegistry::from_config_with_static_catalogs
            };
            let mut registry = build(&config, &env, context_windows);
            local_models.register(&mut registry, &config);
            registry
        })
        .await;
        let registry = match built {
            Ok(registry) => registry,
            Err(error) => {
                warn!(reason, %error, "provider registry rebuild failed");
                return;
            },
        };
        let provider_summary = registry.provider_summary();
        let models = registry.list_models().len();
        let installed = self.install(turn, registry).await;
        info!(
            reason,
            installed,
            provider_summary = %provider_summary,
            models,
            elapsed_ms = started.elapsed().as_millis(),
            "provider registry rebuilt"
        );
    }

    /// [`Self::rebuild`] without waiting for it.
    pub fn queue_rebuild(&self, reason: &'static str) {
        let accounts = self.clone();
        tokio::spawn(async move { accounts.rebuild(reason).await });
    }
}

#[cfg(test)]
mod tests;
