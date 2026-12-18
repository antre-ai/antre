//! The provider accounts, for commands that run beside the server.
//!
//! These commands never match the stored accounts with the configuration for
//! good: the shell they run in may lack the server's variables, and the
//! accounts of those variables would be taken for deleted.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};

use {
    antre_accounts::{
        AccountStore, AccountView, EnvVariable, ImportSource, Origin, ResolvedAccount, SecretVault,
        StoredLimit, SyncInput,
    },
    antre_config::{AntreConfig, schema::AccountUnavailable},
    antre_gateway::provider_setup::provider_variables,
    anyhow::{Context, Result},
    secrecy::SecretString,
    sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions},
};

/// Said after a change, as a running server reads the accounts at startup.
pub const RESTART_HINT: &str = "Restart the server if it is running, so that it uses this change.";

const CREDENTIAL_FILES: [&str; 2] = ["provider_keys.json", "oauth_tokens.json"];

/// The account store and the vault its secrets may be encrypted with.
pub struct Accounts {
    pub store: AccountStore,
    pub vault: Option<Arc<dyn SecretVault>>,
}

impl Accounts {
    /// Open the accounts of `data_dir` to change them. Creates the database
    /// when the server never ran.
    pub async fn open(data_dir: &Path, config: &AntreConfig) -> Result<Self> {
        std::fs::create_dir_all(data_dir)?;
        let path = data_dir.join("antre.db");
        let mut options = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true);
        if !path.exists() {
            // As the server creates it.
            options = options.journal_mode(SqliteJournalMode::Wal);
            create_private(&path)?;
        }
        Self::with(options, config).await
    }

    /// Open the accounts of `data_dir` to look at them: nothing is created
    /// when the server never ran.
    pub async fn read(data_dir: &Path, config: &AntreConfig) -> Result<Self> {
        let path = data_dir.join("antre.db");
        let options = if path.exists() {
            SqliteConnectOptions::new().filename(path)
        } else {
            SqliteConnectOptions::new().in_memory(true)
        };
        Self::with(options, config).await
    }

    async fn with(options: SqliteConnectOptions, config: &AntreConfig) -> Result<Self> {
        // One connection: an in-memory database belongs to its connection.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                options
                    .foreign_keys(true)
                    .busy_timeout(std::time::Duration::from_secs(5)),
            )
            .await
            .context("cannot open antre.db")?;
        antre_accounts::run_migrations(&pool).await?;
        let vault = open_vault(&pool, config).await?;
        let store = AccountStore::open(pool, vault.clone(), false).await?;
        store.set_encryption(encrypts(config, &store.view()));
        Ok(Self { store, vault })
    }

    /// Open the accounts to add some: the keys saved by an earlier version
    /// come first, so that they keep their place.
    pub async fn open_to_add(
        config_dir: &Path,
        data_dir: &Path,
        config: &AntreConfig,
    ) -> Result<Self> {
        let accounts = Self::open(data_dir, config).await?;
        accounts.add_earlier_keys(config_dir, config).await?;
        Ok(accounts)
    }

    /// Move the keys saved by an earlier version to the database.
    pub async fn add_earlier_keys(&self, config_dir: &Path, config: &AntreConfig) -> Result<()> {
        self.store
            .import_files(config_dir, ImportSource::Own, &config.providers)
            .await
            .context("the keys saved by an earlier version were not moved to the database")?;
        Ok(())
    }

    /// The accounts as the server sees them, as far as this shell can tell.
    pub async fn current(&self, config: &AntreConfig) -> Result<AccountView> {
        let env = variables(&self.store.view(), &config.env);
        Ok(self
            .store
            .preview(SyncInput {
                providers: &config.providers,
                env,
                external: Vec::new(),
                complete: false,
            })
            .await?)
    }
}

/// Create or empty a file that only its owner can read.
fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    // The mode above is for a new file only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(file)
}

#[cfg(feature = "vault")]
async fn open_vault(
    pool: &SqlitePool,
    config: &AntreConfig,
) -> Result<Option<Arc<dyn SecretVault>>> {
    if !config.auth.vault_enabled {
        return Ok(None);
    }
    antre_vault::run_migrations(pool).await?;
    let vault = antre_vault::Vault::new(pool.clone()).await?;
    if matches!(
        vault.status().await?,
        antre_vault::VaultStatus::Uninitialized
    ) {
        return Ok(None);
    }
    antre_gateway::vault_lifecycle::auto_unseal_from_env(&vault).await;
    Ok(Some(Arc::new(vault)))
}

#[cfg(not(feature = "vault"))]
async fn open_vault(
    _pool: &SqlitePool,
    _config: &AntreConfig,
) -> Result<Option<Arc<dyn SecretVault>>> {
    Ok(None)
}

/// Whether new secrets are encrypted. With `auto`, a secret the server has
/// already encrypted tells what this shell cannot see.
fn encrypts(config: &AntreConfig, view: &AccountView) -> bool {
    use antre_config::schema::VaultProviderKeys;
    match config.auth.vault_provider_keys {
        VaultProviderKeys::Always => true,
        VaultProviderKeys::Never => false,
        VaultProviderKeys::Auto => {
            unseals_by_itself()
                || view.all().any(|resolved| {
                    resolved.account.protection == Some(antre_accounts::Protection::Vault)
                })
        },
    }
}

#[cfg(feature = "vault")]
fn unseals_by_itself() -> bool {
    use antre_gateway::vault_lifecycle::{AUTO_UNSEAL_KEY_ENV, AUTO_UNSEAL_KEY_FILE_ENV};
    [AUTO_UNSEAL_KEY_FILE_ENV, AUTO_UNSEAL_KEY_ENV]
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
}

#[cfg(not(feature = "vault"))]
fn unseals_by_itself() -> bool {
    false
}

/// The provider variables set here: the known ones, and those the server
/// made an account of.
fn variables(stored: &AccountView, overrides: &HashMap<String, String>) -> Vec<EnvVariable> {
    let mut found = provider_variables(overrides);
    for account in stored.all().map(|resolved| &resolved.account) {
        let Some(name) = account
            .reference
            .as_ref()
            .filter(|_| account.origin == Origin::Env)
        else {
            continue;
        };
        if found
            .iter()
            .any(|known| known.provider == account.provider && known.name == *name)
        {
            continue;
        }
        let value = std::env::var(name)
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| overrides.get(name).cloned())
            .filter(|value| !value.trim().is_empty());
        if let Some(value) = value {
            found.push(EnvVariable {
                provider: account.provider.clone(),
                name: name.clone(),
                value: SecretString::from(value),
                setup_token: false,
            });
        }
    }
    found
}

/// What an account's state is worth in a report.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Health {
    Good,
    /// As the user asked, or not known from here.
    Neutral,
    Problem,
}

/// Whether an account can be used, in words.
pub fn state(resolved: &ResolvedAccount, limit: Option<&StoredLimit>) -> (Health, String) {
    let account = &resolved.account;
    match &resolved.unavailable {
        None => match limit.and_then(|limit| {
            time::OffsetDateTime::from_unix_timestamp(limit.retry_at.div_euclid(1000)).ok()
        }) {
            Some(until) => (
                Health::Neutral,
                format!(
                    "limited until {}-{:02}-{:02} {:02}:{:02} UTC",
                    until.year(),
                    u8::from(until.month()),
                    until.day(),
                    until.hour(),
                    until.minute()
                ),
            ),
            None => (Health::Good, "ready".into()),
        },
        Some(AccountUnavailable::Disabled) => (Health::Neutral, "off".into()),
        Some(AccountUnavailable::Locked) => {
            (Health::Problem, "locked: unlock the vault to use it".into())
        },
        Some(AccountUnavailable::Ignored) => (
            Health::Problem,
            "ignored: Claude subscription tokens need allow_claude_subscription_tokens = true"
                .into(),
        ),
        Some(AccountUnavailable::Missing) => match account.origin {
            Origin::Env => (
                Health::Neutral,
                format!(
                    "{} is not set in this shell; the server may have it",
                    account.reference.as_deref().unwrap_or("its variable")
                ),
            ),
            Origin::External => (
                Health::Neutral,
                "read by the server from the other tool".into(),
            ),
            Origin::Ui | Origin::Config
                if account.credential == antre_accounts::Credential::Oauth =>
            {
                (
                    Health::Problem,
                    format!(
                        "logged out: antre auth login --provider {} --account {}",
                        account.provider, account.slug
                    ),
                )
            },
            Origin::Ui | Origin::Config => (Health::Problem, "its key is missing".into()),
        },
    }
}

/// One account on one line, without its provider.
pub fn describe(resolved: &ResolvedAccount, limits: &HashMap<String, StoredLimit>) -> String {
    let account = &resolved.account;
    let origin = match account.origin {
        Origin::Ui => "added in Antre",
        Origin::Config => "antre.toml",
        Origin::Env => "environment",
        Origin::External => "other tool",
    };
    let mut line = account.slug.clone();
    if account.display_label() != account.slug {
        line.push_str(&format!(" \"{}\"", account.display_label()));
    }
    line.push_str(&format!(" ({origin}"));
    if let Some(reference) = account
        .reference
        .as_deref()
        .filter(|_| matches!(account.origin, Origin::Env | Origin::External))
    {
        line.push_str(&format!(": {reference}"));
    }
    line.push(')');
    if let Some(hint) = &account.key_hint {
        line.push_str(&format!(" ...{hint}"));
    }
    if let Some(login) = &account.login {
        line.push_str(&format!(" {login}"));
    }
    if account.standby {
        line.push_str(" [standby]");
    }
    let (_, state) = state(resolved, limits.get(&account.id));
    format!("{line}: {state}")
}

/// The limit of each account that lifts last.
pub async fn limits(store: &AccountStore) -> HashMap<String, StoredLimit> {
    let mut latest: HashMap<String, StoredLimit> = HashMap::new();
    for limit in store.limits().await.unwrap_or_default() {
        let known = latest.get(&limit.account_id);
        if known.is_none_or(|known| known.retry_at < limit.retry_at) {
            latest.insert(limit.account_id.clone(), limit);
        }
    }
    latest
}

/// Files of an earlier version whose LLM keys are not in the database yet.
pub fn waiting_files(config_dir: &Path) -> Vec<PathBuf> {
    CREDENTIAL_FILES
        .iter()
        .map(|name| config_dir.join(name))
        .filter(|path| holds_llm_entries(path))
        .collect()
}

fn holds_llm_entries(path: &Path) -> bool {
    let Some(serde_json::Value::Object(entries)) = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    else {
        return false;
    };
    entries
        .keys()
        .any(|name| antre_accounts::is_llm_provider_entry(name))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*, antre_accounts::NewAccount, antre_gateway::provider_setup::credential_backups,
        tempfile::TempDir,
    };

    fn key(text: &str) -> Option<SecretString> {
        Some(SecretString::from(text.to_string()))
    }

    #[tokio::test]
    async fn accounts_are_created_before_the_server_ran_and_read_again() {
        let data = TempDir::new().unwrap();
        let config = AntreConfig::default();
        assert_eq!(
            Accounts::read(data.path(), &config)
                .await
                .unwrap()
                .store
                .view()
                .all()
                .count(),
            0
        );
        assert!(!data.path().join("antre.db").exists());

        let accounts = Accounts::open(data.path(), &config).await.unwrap();
        accounts
            .store
            .add_account("zai", NewAccount {
                label: Some("Work".into()),
                key: key("sk-a-long-enough-key-9876"),
                ..NewAccount::default()
            })
            .await
            .unwrap();
        drop(accounts);

        let view = Accounts::read(data.path(), &config)
            .await
            .unwrap()
            .current(&config)
            .await
            .unwrap();
        let line = describe(&view.of("zai")[0], &HashMap::new());
        assert_eq!(line, "work \"Work\" (added in Antre) ...9876: ready");
    }

    #[tokio::test]
    async fn keys_of_an_earlier_version_come_first() {
        let data = TempDir::new().unwrap();
        let config_dir = TempDir::new().unwrap();
        let file = config_dir.path().join("provider_keys.json");
        std::fs::write(&file, r#"{"zai": {"apiKey": "old-key"}}"#).unwrap();
        assert_eq!(waiting_files(config_dir.path()), vec![file]);

        let config = AntreConfig::default();
        let accounts = Accounts::open_to_add(config_dir.path(), data.path(), &config)
            .await
            .unwrap();
        assert_eq!(accounts.store.view().of("zai").len(), 1);
        assert!(waiting_files(config_dir.path()).is_empty());
        assert_eq!(credential_backups(config_dir.path()).unwrap().len(), 1);
    }

    #[test]
    fn voice_keys_do_not_wait_for_anything() {
        let dir = TempDir::new().unwrap();
        std::fs::write(
            dir.path().join("provider_keys.json"),
            r#"{"voice-openai": {"apiKey": "voice"}}"#,
        )
        .unwrap();
        assert!(waiting_files(dir.path()).is_empty());
    }

    #[tokio::test]
    async fn a_variable_of_the_server_is_not_reported_as_a_problem() {
        let data = TempDir::new().unwrap();
        let config = AntreConfig::default();
        let accounts = Accounts::open(data.path(), &config).await.unwrap();
        let named = |value: &str| EnvVariable {
            provider: "zai".into(),
            name: "ANTRE_TEST_ONLY_KEY".into(),
            value: SecretString::from(value.to_string()),
            setup_token: false,
        };
        accounts
            .store
            .sync(SyncInput {
                providers: &config.providers,
                env: vec![named("server-side-value-1234")],
                external: Vec::new(),
                complete: true,
            })
            .await
            .unwrap();

        let again = Accounts::read(data.path(), &config).await.unwrap();
        let here = HashMap::from([("ANTRE_TEST_ONLY_KEY".to_string(), "here".to_string())]);
        assert!(
            variables(&again.store.view(), &here)
                .iter()
                .any(|found| found.name == "ANTRE_TEST_ONLY_KEY" && found.provider == "zai")
        );

        let view = again.current(&config).await.unwrap();
        let (health, text) = state(&view.of("zai")[0], None);
        assert_eq!(health, Health::Neutral);
        assert!(text.contains("ANTRE_TEST_ONLY_KEY"), "{text}");
        // Looking changed nothing for the server.
        assert_eq!(
            again.store.view().of("zai")[0].account.key_hint.as_deref(),
            Some("1234")
        );
    }

    #[cfg(feature = "vault")]
    #[tokio::test]
    async fn a_locked_vault_keeps_the_old_files() {
        let data = TempDir::new().unwrap();
        let config_dir = TempDir::new().unwrap();
        let mut config = AntreConfig::default();
        config.auth.vault_provider_keys = antre_config::schema::VaultProviderKeys::Always;
        drop(Accounts::open(data.path(), &config).await.unwrap());
        let pool = SqlitePool::connect_with(
            SqliteConnectOptions::new().filename(data.path().join("antre.db")),
        )
        .await
        .unwrap();
        antre_vault::run_migrations(&pool).await.unwrap();
        antre_vault::Vault::new(pool.clone())
            .await
            .unwrap()
            .initialize("password")
            .await
            .unwrap();
        pool.close().await;

        let file = config_dir.path().join("provider_keys.json");
        let text = r#"{"zai": {"apiKey": "old-key"}}"#;
        std::fs::write(&file, text).unwrap();
        let error = Accounts::open_to_add(config_dir.path(), data.path(), &config)
            .await
            .err()
            .unwrap();
        assert!(
            format!("{error:#}").contains("vault is locked"),
            "{error:#}"
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
    }
}
