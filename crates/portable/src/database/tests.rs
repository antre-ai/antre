#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{collections::HashMap, io::Cursor, path::Path, sync::Arc};

use {
    antre_accounts::{AccountStore, LoginRecord, NewAccount, SecretVault},
    antre_config::schema::ProvidersConfig,
    antre_vault::Vault,
    flate2::read::GzDecoder,
    secrecy::{ExposeSecret, SecretString},
    sqlx::{SqlitePool, sqlite::SqliteConnectOptions},
    std::io::Read,
    tempfile::TempDir,
};

use {
    super::{merge::remap_value, settle_accounts},
    crate::{
        ConflictStrategy, ExportOptions, ImportOptions, ImportResult, export_archive,
        import_archive,
    },
};

const KEY: &str = "sk-portable-secret-0123456789";
const OTHER_KEY: &str = "sk-portable-other-9876543210";
const LOGIN: &str = "login-portable-secret-456";
const FILE_KEY: &str = "sk-portable-file-246813579";
const OTHER_FILE_KEY: &str = "sk-portable-header-975318642";
const VARIABLE: &str = "sk-portable-variable-135790";

struct Instance {
    config: TempDir,
    data: TempDir,
    pool: SqlitePool,
    vault: Arc<Vault>,
    store: AccountStore,
}

impl Instance {
    async fn new(encrypt: bool) -> Self {
        let data = tempfile::tempdir().unwrap();
        let pool = SqlitePool::connect_with(
            SqliteConnectOptions::new()
                .filename(data.path().join("antre.db"))
                .create_if_missing(true)
                .foreign_keys(true),
        )
        .await
        .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_projects::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        antre_cron::run_migrations(&pool).await.unwrap();
        antre_webhooks::run_migrations(&pool).await.unwrap();
        antre_vault::run_migrations(&pool).await.unwrap();
        for sql in [
            "CREATE TABLE env_variables (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 key TEXT NOT NULL UNIQUE, value TEXT NOT NULL,
                 encrypted INTEGER NOT NULL DEFAULT 0)",
            "CREATE TABLE channels (account_id TEXT PRIMARY KEY, config TEXT NOT NULL)",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        let vault = Arc::new(Vault::new(pool.clone()).await.unwrap());
        vault.initialize("password").await.unwrap();
        let store = AccountStore::open(
            pool.clone(),
            Some(Arc::clone(&vault) as Arc<dyn SecretVault>),
            encrypt,
        )
        .await
        .unwrap();
        Self {
            config: tempfile::tempdir().unwrap(),
            data,
            pool,
            vault,
            store,
        }
    }

    async fn add(&self, slug: &str, key: &str) -> String {
        self.store
            .add_account("kimi-code", NewAccount {
                slug: Some(slug.into()),
                key: Some(SecretString::from(key.to_string())),
                ..NewAccount::default()
            })
            .await
            .unwrap()
            .id
    }

    async fn log_in(&self) {
        let tokens = serde_json::from_value(serde_json::json!({
            "access_token": LOGIN,
            "refresh_token": "refresh",
            "id_token": null,
            "account_id": null,
            "expires_at": 1,
        }))
        .unwrap();
        self.store
            .record_login("openai-codex", LoginRecord::default(), &tokens)
            .await
            .unwrap();
    }

    async fn session(&self, key: &str, account: Option<&str>) {
        sqlx::query(
            "INSERT INTO sessions (key, id, created_at, updated_at, account_id)
             VALUES (?1, ?1, 1, 1, ?2)",
        )
        .bind(key)
        .bind(account)
        .execute(&self.pool)
        .await
        .unwrap();
    }

    async fn export(&self, include_provider_keys: bool) -> (Vec<u8>, Vec<String>) {
        self.try_export(include_provider_keys).await.unwrap()
    }

    async fn try_export(
        &self,
        include_provider_keys: bool,
    ) -> anyhow::Result<(Vec<u8>, Vec<String>)> {
        let options = ExportOptions {
            include_provider_keys,
            provider_variables: vec!["PORTABLE_KNOWN_KEY".into()],
            vault: Some(Arc::clone(&self.vault) as Arc<dyn SecretVault>),
            ..ExportOptions::default()
        };
        let mut archive = Vec::new();
        let manifest =
            export_archive(self.config.path(), self.data.path(), &options, &mut archive).await?;
        Ok((archive, manifest.warnings))
    }

    async fn import(&self, archive: &[u8], conflict: ConflictStrategy) -> ImportResult {
        let result = import_archive(
            self.config.path(),
            self.data.path(),
            &ImportOptions {
                conflict,
                dry_run: false,
            },
            Cursor::new(archive),
        )
        .await
        .unwrap();
        self.store.reload().await.unwrap();
        result
    }

    async fn session_account(&self, key: &str) -> Option<String> {
        sqlx::query_scalar("SELECT account_id FROM sessions WHERE key = ?")
            .bind(key)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }

    fn key_of(&self, slug: &str) -> Option<String> {
        self.store
            .view()
            .find("kimi-code", slug)?
            .key()
            .map(|key| key.expose_secret().to_string())
    }

    async fn save_variable(&self, name: &str, value: &str) {
        sqlx::query("INSERT INTO env_variables (key, value) VALUES (?, ?)")
            .bind(name)
            .bind(value)
            .execute(&self.pool)
            .await
            .unwrap();
    }

    async fn save_encrypted_variable(&self, name: &str, value: &str) {
        let sealed = self
            .vault
            .encrypt_string(value, &format!("env:{name}"))
            .await
            .unwrap();
        sqlx::query("INSERT INTO env_variables (key, value, encrypted) VALUES (?, ?, 1)")
            .bind(name)
            .bind(sealed)
            .execute(&self.pool)
            .await
            .unwrap();
    }

    fn write_config(&self, name: &str, text: &str) {
        std::fs::write(self.config.path().join(name), text).unwrap();
    }

    /// Set `${VAR}`-like account of the environment, as a start would.
    async fn declare_variable(&self) {
        sqlx::query("INSERT INTO env_variables (key, value) VALUES ('ZAI_TEST_KEY', ?)")
            .bind(VARIABLE)
            .execute(&self.pool)
            .await
            .unwrap();
        self.store
            .sync(antre_accounts::SyncInput {
                providers: &ProvidersConfig::default(),
                env: vec![antre_accounts::EnvVariable {
                    provider: "zai".into(),
                    name: "ZAI_TEST_KEY".into(),
                    value: SecretString::from(VARIABLE.to_string()),
                    setup_token: false,
                }],
                external: Vec::new(),
                complete: true,
            })
            .await
            .unwrap();
    }
}

fn unpacked(archive: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    GzDecoder::new(archive).read_to_end(&mut bytes).unwrap();
    bytes
}

fn holds(bytes: &[u8], text: &str) -> bool {
    bytes
        .windows(text.len())
        .any(|window| window == text.as_bytes())
}

fn leftovers(directory: &Path) -> usize {
    std::fs::read_dir(directory)
        .unwrap()
        .filter(|entry| {
            let name = entry.as_ref().unwrap().file_name();
            name.to_string_lossy().starts_with(".antre-")
        })
        .count()
}

#[tokio::test]
async fn an_export_without_keys_holds_none() {
    let source = Instance::new(false).await;
    source.add("work", KEY).await;
    let gone = source.add("gone", OTHER_KEY).await;
    source
        .store
        .remove_account("kimi-code", &gone)
        .await
        .unwrap();
    source.log_in().await;
    source.declare_variable().await;
    // Known by its name, in both places.
    source
        .save_variable("PORTABLE_KNOWN_KEY", "sk-saved-known-name-01")
        .await;
    // Named by an account of the file.
    source
        .save_variable("PORTABLE_NAMED", "sk-saved-named-by-file-02")
        .await;
    // Repeats the key of the file, then the one of the database.
    source
        .save_variable("PORTABLE_REPEATS_FILE", FILE_KEY)
        .await;
    source
        .save_encrypted_variable("PORTABLE_REPEATS_DB", KEY)
        .await;
    source.save_variable("PORTABLE_TZ", "Europe/Paris").await;
    source.write_config(
        "antre.toml",
        &format!(
            r#"# the old key was {FILE_KEY}
[env]
PORTABLE_KNOWN_KEY = "sk-env-known-name-03"
PORTABLE_IN_FILE = "sk-env-named-by-file-04"
PORTABLE_HIDDEN = "{OTHER_FILE_KEY}"
PORTABLE_LOCALE = "fr_FR"

[[providers.zai.accounts]]
id = "main"
api_key = "{FILE_KEY}"

[[providers.zai.accounts]]
id = "second"
api_key = "${{PORTABLE_NAMED}}"

[[providers.groq.accounts]]
id = "main"
api_key = "${{PORTABLE_IN_FILE}}"

[providers.custom-proxy]
headers = {{ x-api-key = "{OTHER_FILE_KEY}" }}

[channels.telegram.bot]
token = "${{PORTABLE_IN_FILE}}"
"#
        ),
    );
    source.write_config(
        "mcp-servers.toml",
        &format!(
            r#"[servers.search]
command = "search"
args = ["--key={FILE_KEY}"]
env = {{ PORTABLE_KNOWN_KEY = "sk-mcp-known-name-05", TOKEN = "${{PORTABLE_NAMED}}" }}
"#
        ),
    );
    source.write_config(
        "provider_keys.json",
        r#"{"openai":{"apiKey":"sk-json-not-moved-yet-06"}}"#,
    );

    let (archive, warnings) = source.export(false).await;

    let bytes = unpacked(&archive);
    let secrets = [
        KEY,
        OTHER_KEY,
        LOGIN,
        VARIABLE,
        FILE_KEY,
        OTHER_FILE_KEY,
        "sk-saved-known-name-01",
        "sk-saved-named-by-file-02",
        "sk-env-known-name-03",
        "sk-env-named-by-file-04",
        "sk-mcp-known-name-05",
        "sk-json-not-moved-yet-06",
    ];
    for secret in secrets {
        assert!(!holds(&bytes, secret), "{secret} is in the archive");
        assert!(!warnings.iter().any(|text| text.contains(secret)));
    }
    for kept in ["kimi-code", "Europe/Paris", "fr_FR", "${PORTABLE_NAMED}"] {
        assert!(holds(&bytes, kept), "{kept} is not in the archive");
    }
    let said = |words: &[&str]| {
        warnings
            .iter()
            .any(|text| words.iter().all(|word| text.contains(word)))
    };
    for name in [
        "PORTABLE_KNOWN_KEY",
        "PORTABLE_HIDDEN",
        "PORTABLE_REPEATS_FILE",
        "PORTABLE_REPEATS_DB",
        "ZAI_TEST_KEY",
    ] {
        assert!(said(&[name, "left out"]), "{name}: {warnings:?}");
    }
    assert!(said(&["PORTABLE_IN_FILE", "channels.telegram.bot.token"]));
    assert!(said(&["PORTABLE_NAMED", "servers.search.env.TOKEN"]));
    assert!(said(&["providers.zai.accounts.main.api_key"]));
    assert!(said(&["servers.search.args", "mcp-servers.toml"]));
    assert_eq!(leftovers(source.data.path()), 0);

    let (archive, _) = source.export(true).await;
    let bytes = unpacked(&archive);
    for secret in [KEY, LOGIN, VARIABLE] {
        assert!(holds(&bytes, secret), "{secret} is not in the archive");
    }
}

#[tokio::test]
async fn an_export_without_keys_stops_when_it_cannot_know_them() {
    let source = Instance::new(true).await;
    let error = export_archive(
        source.config.path(),
        source.data.path(),
        &ExportOptions {
            include_provider_keys: false,
            ..ExportOptions::default()
        },
        Vec::new(),
    )
    .await
    .unwrap_err();
    assert!(error.to_string().contains("not known"));

    source.add("work", KEY).await;
    let (archive, _) = source.export(false).await;
    assert!(!holds(&unpacked(&archive), KEY));
    source.vault.seal().await;
    let error = source.try_export(false).await.unwrap_err().to_string();
    assert!(error.contains("kimi-code/work"), "{error}");
    assert_eq!(leftovers(source.data.path()), 0);

    let source = Instance::new(false).await;
    source.save_encrypted_variable("PORTABLE_OTHER", KEY).await;
    source.vault.seal().await;
    let (_, warnings) = source.export(false).await;
    assert!(warnings[0].contains("PORTABLE_OTHER"));

    source.vault.unseal("password").await.unwrap();
    source
        .save_encrypted_variable("PORTABLE_KNOWN_KEY", KEY)
        .await;
    source.vault.seal().await;
    let error = source.try_export(false).await.unwrap_err().to_string();
    assert!(error.contains("PORTABLE_KNOWN_KEY"), "{error}");
}

#[tokio::test]
async fn encrypted_credentials_travel_in_clear_when_the_vault_is_open() {
    let source = Instance::new(true).await;
    source.add("work", KEY).await;
    let target = Instance::new(false).await;

    let (archive, warnings) = source.export(true).await;
    assert!(warnings.is_empty());
    target.import(&archive, ConflictStrategy::Skip).await;
    assert_eq!(target.key_of("work").as_deref(), Some(KEY));

    source.vault.seal().await;
    let (archive, warnings) = source.export(true).await;
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("kimi-code/work"));
    let empty = Instance::new(false).await;
    let result = empty.import(&archive, ConflictStrategy::Skip).await;
    assert!(
        result
            .warnings
            .iter()
            .any(|text| text.contains("kimi-code/work"))
    );
    assert!(empty.key_of("work").is_none());
    assert_eq!(empty.store.view().of("kimi-code").len(), 1);
}

#[tokio::test]
async fn accounts_are_matched_and_ids_follow() {
    let source = Instance::new(false).await;
    let work = source.add("work", KEY).await;
    let extra = source.add("extra", OTHER_KEY).await;
    let gone = source.add("gone", "sk-portable-removed-000000").await;
    source.session("with-work", Some(&work)).await;
    source.session("with-extra", Some(&extra)).await;
    source.session("with-gone", Some(&gone)).await;
    source
        .store
        .remove_account("kimi-code", "gone")
        .await
        .unwrap();
    sqlx::query("INSERT INTO cron_jobs (id, data) VALUES ('job', ?)")
        .bind(format!(r#"{{"payload":{{"accountId":"{work}"}}}}"#))
        .execute(&source.pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO channels (account_id, config) VALUES ('acc_bot', ?)")
        .bind(format!(
            r#"{{"account_id":"{work}","users":{{"1":{{"account_id":"work"}}}}}}"#
        ))
        .execute(&source.pool)
        .await
        .unwrap();
    for (name, account) in [("hook", &work), ("second", &extra)] {
        sqlx::query(
            "INSERT INTO webhooks (name, public_id, created_at, updated_at, account_id)
             VALUES (?1, ?1, '', '', ?2)",
        )
        .bind(name)
        .bind(account)
        .execute(&source.pool)
        .await
        .unwrap();
    }
    for (id, finished) in [("done", Some(2)), ("running", None)] {
        sqlx::query(
            "INSERT INTO delegated_tasks (id, task, model, status, started_at, finished_at,
                                          account_id)
             VALUES (?, 'task', 'model', 'any', 1, ?, ?)",
        )
        .bind(id)
        .bind(finished)
        .bind(&work)
        .execute(&source.pool)
        .await
        .unwrap();
    }
    let (archive, _) = source.export(true).await;

    let target = Instance::new(false).await;
    let here = target.add("work", "sk-portable-already-here-1").await;
    sqlx::query(
        "INSERT INTO webhooks (name, public_id, created_at, updated_at)
         VALUES ('mine', 'mine', '', '')",
    )
    .execute(&target.pool)
    .await
    .unwrap();
    let result = target.import(&archive, ConflictStrategy::Skip).await;

    assert_eq!(result.warnings, Vec::<String>::new());
    assert_eq!(
        target.key_of("work").as_deref(),
        Some("sk-portable-already-here-1")
    );
    assert_eq!(target.key_of("extra").as_deref(), Some(OTHER_KEY));
    assert_eq!(
        target.session_account("with-work").await,
        Some(here.clone())
    );
    assert_eq!(target.session_account("with-extra").await, Some(extra));
    assert_eq!(target.session_account("with-gone").await, None);
    let cron: String = sqlx::query_scalar("SELECT data FROM cron_jobs")
        .fetch_one(&target.pool)
        .await
        .unwrap();
    assert!(cron.contains(&here));
    let (bot, channel): (String, String) =
        sqlx::query_as("SELECT account_id, config FROM channels")
            .fetch_one(&target.pool)
            .await
            .unwrap();
    assert_eq!(bot, "acc_bot");
    assert!(channel.contains(&here) && channel.contains(r#""account_id":"work""#));
    let hooks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM webhooks")
        .fetch_one(&target.pool)
        .await
        .unwrap();
    assert_eq!(hooks, 3);
    let hook: String = sqlx::query_scalar("SELECT account_id FROM webhooks WHERE name = 'hook'")
        .fetch_one(&target.pool)
        .await
        .unwrap();
    assert_eq!(hook, here);
    let tasks: Vec<(String, String)> = sqlx::query_as("SELECT id, account_id FROM delegated_tasks")
        .fetch_all(&target.pool)
        .await
        .unwrap();
    assert_eq!(tasks, [("done".to_string(), here.clone())]);

    target.import(&archive, ConflictStrategy::Overwrite).await;
    assert_eq!(target.key_of("work").as_deref(), Some(KEY));
    assert_eq!(target.store.view().of("kimi-code").len(), 2);
    assert_eq!(leftovers(target.data.path()), 0);
}

#[tokio::test]
async fn an_archive_without_accounts_still_imports() {
    let source = Instance::new(false).await;
    source.session("old", None).await;
    for sql in [
        "PRAGMA foreign_keys = OFF",
        "DROP INDEX idx_sessions_account",
        "DROP INDEX idx_delegated_tasks_account",
        "DROP INDEX idx_webhooks_account",
        "ALTER TABLE sessions DROP COLUMN account_id",
        "ALTER TABLE delegated_tasks DROP COLUMN account_id",
        "ALTER TABLE webhooks DROP COLUMN account_id",
        "ALTER TABLE sessions ADD COLUMN from_another_version TEXT",
        "DROP TABLE provider_credentials",
        "DROP TABLE provider_account_limits",
        "DROP TABLE provider_model_aliases",
        "DROP TABLE provider_aliases",
        "DROP TABLE provider_models",
        "DROP TABLE provider_accounts",
        "DROP TABLE providers",
        "DROP TABLE provider_credential_imports",
    ] {
        sqlx::query(sql).execute(&source.pool).await.unwrap();
    }
    std::fs::write(
        source.config.path().join("provider_keys.json"),
        format!(r#"{{"kimi-code":{{"apiKey":"{KEY}"}}}}"#),
    )
    .unwrap();
    let (archive, _) = source.export(true).await;

    let target = Instance::new(false).await;
    std::fs::write(
        target.config.path().join("provider_keys.json"),
        r#"{"voice-openai":{"apiKey":"voice"}}"#,
    )
    .unwrap();
    let result = target.import(&archive, ConflictStrategy::Skip).await;
    assert_eq!(result.warnings, Vec::<String>::new());
    assert_eq!(target.session_account("old").await, None);

    let warnings = settle_accounts(
        &target.store,
        target.config.path(),
        &ProvidersConfig::default(),
    )
    .await;
    assert_eq!(warnings, Vec::<String>::new());
    assert_eq!(target.key_of("default").as_deref(), Some(KEY));
    let left = std::fs::read_to_string(target.config.path().join("provider_keys.json")).unwrap();
    assert!(left.contains("voice-openai") && !left.contains("kimi-code"));
}

#[tokio::test]
async fn imported_keys_wait_for_a_locked_vault() {
    let source = Instance::new(false).await;
    std::fs::write(
        source.config.path().join("provider_keys.json"),
        format!(r#"{{"kimi-code":{{"apiKey":"{KEY}"}}}}"#),
    )
    .unwrap();
    let (archive, _) = source.export(true).await;
    let target = Instance::new(true).await;
    target.vault.seal().await;
    target.import(&archive, ConflictStrategy::Skip).await;
    let warnings = settle_accounts(
        &target.store,
        target.config.path(),
        &ProvidersConfig::default(),
    )
    .await;
    assert_eq!(warnings.len(), 1);
    assert!(target.config.path().join("provider_keys.json").exists());
}

#[test]
fn only_account_ids_are_replaced() {
    let ids = HashMap::from([("acc_old".to_string(), "acc_new".to_string())]);
    let mut value = serde_json::json!({
        "accountId": "acc_old",
        "nested": [{ "account_id": "acc_unknown" }, { "account": "work" }],
        "text": "acc_old",
    });
    assert!(remap_value(&mut value, &ids));
    assert_eq!(
        value,
        serde_json::json!({
            "accountId": "acc_new",
            "nested": [{ "account_id": null }, { "account": "work" }],
            "text": "acc_old",
        })
    );
    assert!(!remap_value(
        &mut value,
        &HashMap::from([("acc_new".to_string(), "acc_new".to_string())])
    ));
}
