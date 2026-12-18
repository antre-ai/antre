//! Startup and unlocking, with the file and the variables of a real server.

use {
    super::*,
    antre_accounts::{NewAccount, Protection},
    antre_config::schema::AccountUnavailable,
    antre_vault::Vault,
    secrecy::{ExposeSecret, SecretString},
    sqlx::SqlitePool,
};

const PASSWORD: &str = "password";
const FILE: &str = r#"
[providers.novita]
api_key = "sk-novita-of-the-file"
"#;

/// A machine: what stays between two starts of the server.
struct Machine {
    config_dir: tempfile::TempDir,
    _data_dir: tempfile::TempDir,
    pool: SqlitePool,
    _lock: std::sync::MutexGuard<'static, ()>,
}

impl Machine {
    // Held for the whole test: the configuration directory is global.
    #[allow(clippy::await_holding_lock)]
    async fn new() -> Self {
        let lock = crate::config_override_test_lock();
        let config_dir = tempfile::tempdir().unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(config_dir.path().to_path_buf());
        antre_config::set_data_dir(data_dir.path().to_path_buf());
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        crate::db_migrations::run_main_db_migrations(&pool)
            .await
            .unwrap();
        let machine = Self {
            config_dir,
            _data_dir: data_dir,
            pool,
            _lock: lock,
        };
        machine.write_file(FILE);
        machine
    }

    fn write_file(&self, content: &str) {
        std::fs::write(self.config_dir.path().join("antre.toml"), content).unwrap();
    }

    /// A vault set up before, locked as after a restart.
    async fn vault(&self) -> Arc<Vault> {
        let vault = Arc::new(Vault::new(self.pool.clone()).await.unwrap());
        vault.initialize(PASSWORD).await.unwrap();
        vault.seal().await;
        vault
    }

    async fn start(
        &self,
        policy: VaultProviderKeys,
        vault: &Arc<Vault>,
        auto_unsealed: bool,
    ) -> RunningAccounts {
        let mut config = antre_config::discover_and_load();
        config.auth.vault_provider_keys = policy;
        let credential_store = Arc::new(
            CredentialStore::with_vault(self.pool.clone(), &config.auth, Some(Arc::clone(vault)))
                .await
                .unwrap(),
        );
        open(StartupInput {
            config: &config,
            providers: config.providers.clone(),
            vault: Some(Arc::clone(vault) as Arc<dyn SecretVault>),
            auto_unsealed,
            credential_store,
            dirs: CredentialDirs {
                own: self.config_dir.path().to_path_buf(),
                shared: None,
            },
        })
        .await
        .unwrap()
    }
}

impl Drop for Machine {
    fn drop(&mut self) {
        antre_config::clear_config_dir();
        antre_config::clear_data_dir();
    }
}

fn usable_key(running: &RunningAccounts, provider: &str) -> Option<String> {
    let view = running.accounts().store().view();
    let first = view.automatic(provider).into_iter().next()?;
    Some(first.key()?.expose_secret().to_string())
}

async fn add_key(running: &RunningAccounts, provider: &str, key: &str) {
    running
        .accounts()
        .store()
        .add_account(provider, NewAccount {
            key: Some(SecretString::from(key.to_string())),
            ..NewAccount::default()
        })
        .await
        .unwrap();
}

#[test]
fn auto_encrypts_only_on_a_server_that_opens_its_vault() {
    for (policy, auto_unsealed, expected) in [
        (VaultProviderKeys::Auto, true, true),
        (VaultProviderKeys::Auto, false, false),
        (VaultProviderKeys::Always, false, true),
        (VaultProviderKeys::Never, true, false),
    ] {
        assert_eq!(encrypts(policy, auto_unsealed), expected, "{policy:?}");
    }
}

#[tokio::test]
async fn under_auto_a_restart_with_a_locked_vault_keeps_every_account() {
    let machine = Machine::new().await;
    let vault = machine.vault().await;
    vault.unseal(PASSWORD).await.unwrap();
    let before = machine.start(VaultProviderKeys::Auto, &vault, false).await;
    add_key(&before, "deepseek", "sk-deepseek-of-the-ui").await;

    vault.seal().await;
    let after = machine.start(VaultProviderKeys::Auto, &vault, false).await;
    assert_eq!(
        usable_key(&after, "novita").as_deref(),
        Some("sk-novita-of-the-file")
    );
    assert_eq!(
        usable_key(&after, "deepseek").as_deref(),
        Some("sk-deepseek-of-the-ui")
    );
    let discovery = after.start_registry().await;
    drop(discovery);
    let registry = after.accounts().registry().read().await;
    for provider in ["novita", "deepseek"] {
        let has_models = registry
            .list_models()
            .iter()
            .any(|model| model.provider == provider);
        assert!(has_models, "{provider}");
    }
}

#[tokio::test]
async fn under_always_only_the_ui_accounts_wait_for_the_vault() {
    let machine = Machine::new().await;
    let vault = machine.vault().await;
    vault.unseal(PASSWORD).await.unwrap();
    let before = machine
        .start(VaultProviderKeys::Always, &vault, false)
        .await;
    add_key(&before, "deepseek", "sk-deepseek-of-the-ui").await;

    vault.seal().await;
    let after = machine
        .start(VaultProviderKeys::Always, &vault, false)
        .await;
    assert_eq!(
        usable_key(&after, "novita").as_deref(),
        Some("sk-novita-of-the-file")
    );
    let view = after.accounts().store().view();
    let locked = &view.of("deepseek")[0];
    assert_eq!(locked.unavailable, Some(AccountUnavailable::Locked));
    assert_eq!(locked.account.protection, Some(Protection::Vault));

    vault.unseal(PASSWORD).await.unwrap();
    after.vault_unsealed(VaultProviderKeys::Always).await;
    assert_eq!(
        usable_key(&after, "deepseek").as_deref(),
        Some("sk-deepseek-of-the-ui")
    );
}

#[tokio::test]
async fn unlocking_reads_the_encrypted_variables() {
    let machine = Machine::new().await;
    let vault = machine.vault().await;
    vault.unseal(PASSWORD).await.unwrap();
    let before = machine.start(VaultProviderKeys::Auto, &vault, false).await;
    before
        .credential_store
        .set_env_var("NEBIUS_API_KEY", "nebius-of-the-ui")
        .await
        .unwrap();
    before.sources_changed().await;
    assert_eq!(
        usable_key(&before, "nebius").as_deref(),
        Some("nebius-of-the-ui")
    );
    let id = before.accounts().store().view().of("nebius")[0]
        .account
        .id
        .clone();

    vault.seal().await;
    let after = machine.start(VaultProviderKeys::Auto, &vault, false).await;
    assert_eq!(usable_key(&after, "nebius"), None);
    assert!(
        after.accounts().store().view().by_id(&id).is_some(),
        "a variable that cannot be read is not a removed account"
    );

    vault.unseal(PASSWORD).await.unwrap();
    after.vault_unsealed(VaultProviderKeys::Auto).await;
    assert_eq!(
        usable_key(&after, "nebius").as_deref(),
        Some("nebius-of-the-ui")
    );
    assert_eq!(
        after.accounts().store().view().of("nebius")[0].account.id,
        id
    );
}

#[tokio::test]
async fn logging_in_again_does_no_work_twice() {
    let machine = Machine::new().await;
    let vault = machine.vault().await;
    let running = machine.start(VaultProviderKeys::Auto, &vault, false).await;
    vault.unseal(PASSWORD).await.unwrap();
    running.vault_unsealed(VaultProviderKeys::Auto).await;
    machine.write_file("");
    running.vault_unsealed(VaultProviderKeys::Auto).await;
    assert!(usable_key(&running, "novita").is_some());

    running.vault_sealed().await;
    running.vault_unsealed(VaultProviderKeys::Auto).await;
    assert_eq!(usable_key(&running, "novita"), None);
}

#[tokio::test]
async fn a_changed_file_is_matched_and_a_broken_one_is_not() {
    let machine = Machine::new().await;
    let vault = machine.vault().await;
    let running = machine.start(VaultProviderKeys::Auto, &vault, false).await;

    machine.write_file("[providers.novita\napi_key = ");
    running.sources_changed().await;
    assert_eq!(
        usable_key(&running, "novita").as_deref(),
        Some("sk-novita-of-the-file")
    );

    machine.write_file(
        "[env]\nMY_KEY = \"sk-from-env-table\"\n[providers.deepseek]\napi_key = \"${MY_KEY}\"\n",
    );
    running.sources_changed().await;
    assert_eq!(usable_key(&running, "novita"), None);
    assert_eq!(
        usable_key(&running, "deepseek").as_deref(),
        Some("sk-from-env-table")
    );
}
