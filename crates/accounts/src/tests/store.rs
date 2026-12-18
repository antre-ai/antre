use std::{collections::HashMap, path::Path, sync::Arc};

use {
    antre_config::schema::{
        AccountUnavailable, AutomaticAccount, ProviderAccount, ProviderEntry, ProvidersConfig,
        WireApi,
    },
    antre_oauth::OAuthTokens,
    antre_vault::Vault,
    secrecy::{ExposeSecret, SecretString},
    sqlx::SqlitePool,
};

use crate::{
    AccountChange, AccountChoice, AccountLimitKind, AccountStore, Credential, EnvVariable, Error,
    ImportSource, LoginRecord, NewAccount, Origin, Protection, ProviderChange, SecretVault,
    StoredLimit, SyncInput,
};

const KEY: &str = "sk-test-0123456789abcd";

pub(super) async fn pool() -> SqlitePool {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .in_memory(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    crate::run_migrations(&pool).await.unwrap();
    antre_vault::run_migrations(&pool).await.unwrap();
    pool
}

async fn store() -> AccountStore {
    AccountStore::open(pool().await, None, false).await.unwrap()
}

fn secret(text: &str) -> SecretString {
    SecretString::from(text.to_string())
}

fn file_account(id: &str, key: &str) -> ProviderAccount {
    ProviderAccount {
        id: id.into(),
        api_key: Some(secret(key)),
        ..ProviderAccount::default()
    }
}

fn config(provider: &str, entry: ProviderEntry) -> ProvidersConfig {
    ProvidersConfig {
        providers: HashMap::from([(provider.to_string(), entry)]),
        ..ProvidersConfig::default()
    }
}

fn with_accounts(accounts: Vec<ProviderAccount>) -> ProviderEntry {
    ProviderEntry {
        accounts,
        ..ProviderEntry::default()
    }
}

async fn sync(store: &AccountStore, providers: &ProvidersConfig, env: Vec<EnvVariable>) {
    store
        .sync(SyncInput {
            providers,
            env,
            external: Vec::new(),
            complete: true,
        })
        .await
        .unwrap();
}

fn variable(provider: &str, name: &str, value: &str) -> EnvVariable {
    EnvVariable {
        provider: provider.into(),
        name: name.into(),
        value: secret(value),
        setup_token: false,
    }
}

fn slugs(store: &AccountStore, provider: &str) -> Vec<String> {
    store
        .view()
        .of(provider)
        .iter()
        .map(|resolved| resolved.account.slug.clone())
        .collect()
}

fn automatic(store: &AccountStore, provider: &str) -> Vec<String> {
    store
        .view()
        .automatic(provider)
        .iter()
        .map(|resolved| resolved.account.slug.clone())
        .collect()
}

fn new(label: &str, key: &str) -> NewAccount {
    NewAccount {
        label: Some(label.into()),
        key: Some(secret(key)),
        ..NewAccount::default()
    }
}

fn tokens(access: &str) -> OAuthTokens {
    OAuthTokens {
        access_token: secret(access),
        refresh_token: Some(secret("refresh")),
        id_token: None,
        account_id: None,
        expires_at: Some(1),
    }
}

#[tokio::test]
async fn file_accounts_come_first_and_are_only_referenced() {
    let store = store().await;
    store
        .add_account("kimi-code", new("Mine", KEY))
        .await
        .unwrap();
    let file = config(
        "kimi-code",
        with_accounts(vec![
            file_account("zeta", "sk-file-zeta-0123456789"),
            file_account("alpha", "${KIMI_UNSET}"),
        ]),
    );
    sync(&store, &file, vec![]).await;

    assert_eq!(slugs(&store, "kimi-code"), ["zeta", "alpha", "mine"]);
    assert_eq!(automatic(&store, "kimi-code"), ["zeta", "mine"]);
    let view = store.view();
    let zeta = view.find("kimi-code", "zeta").unwrap();
    assert_eq!(zeta.account.key_hint.as_deref(), Some("6789"));
    assert_eq!(zeta.account.origin, Origin::Config);
    assert_eq!(
        zeta.account.reference.as_deref(),
        Some("providers.kimi-code.accounts.zeta.api_key")
    );
    let alpha = view.find("kimi-code", "alpha").unwrap();
    assert_eq!(alpha.unavailable, Some(AccountUnavailable::Missing));

    let stored: Vec<Option<String>> =
        sqlx::query_scalar("SELECT secret FROM provider_credentials WHERE origin = 'config'")
            .fetch_all(&store.inner.pool)
            .await
            .unwrap();
    assert_eq!(stored, [None, None]);
    let error = store.remove_account("kimi-code", "zeta").await.unwrap_err();
    assert!(matches!(error, Error::ReadOnly { .. }), "{error}");
}

#[tokio::test]
async fn an_account_taken_out_of_the_file_comes_back_as_itself() {
    let store = store().await;
    let file = config(
        "openai",
        with_accounts(vec![file_account("a", KEY), file_account("b", "sk-b")]),
    );
    sync(&store, &file, vec![]).await;
    let id = store.view().find("openai", "b").unwrap().account.id.clone();

    let shorter = config("openai", with_accounts(vec![file_account("a", KEY)]));
    sync(&store, &shorter, vec![]).await;
    assert_eq!(slugs(&store, "openai"), ["a"]);
    assert_eq!(
        store.view().choice("openai", Some(&id)),
        AccountChoice::Removed { label: "b".into() }
    );

    sync(&store, &file, vec![]).await;
    assert_eq!(store.view().find("openai", "b").unwrap().account.id, id);

    // A file that could not be read deletes nothing.
    store
        .sync(SyncInput {
            providers: &ProvidersConfig::default(),
            env: vec![],
            external: vec![],
            complete: false,
        })
        .await
        .unwrap();
    assert_eq!(slugs(&store, "openai"), ["a", "b"]);
}

#[tokio::test]
async fn a_shadowed_key_stands_by() {
    let store = store().await;
    let entry = ProviderEntry {
        setup_token: Some(secret("sk-ant-oat01-token-0123456789")),
        api_key: Some(secret("sk-ant-api-0123456789")),
        ..ProviderEntry::default()
    };
    let mut file = config("anthropic", entry);
    let env = || {
        vec![
            variable("anthropic", "ANTHROPIC_API_KEY", "sk-ant-env-0123456789"),
            variable("openai", "OPENAI_API_KEY", KEY),
        ]
    };
    sync(&store, &file, env()).await;
    // The subscription token is refused, so the next key is used, as before.
    assert_eq!(
        store
            .view()
            .find("anthropic", "default")
            .unwrap()
            .unavailable,
        Some(AccountUnavailable::Ignored)
    );
    assert_eq!(automatic(&store, "anthropic"), [
        "primary",
        "anthropic_api_key"
    ]);
    assert_eq!(automatic(&store, "openai"), ["openai_api_key"]);

    file.allow_claude_subscription_tokens = true;
    sync(&store, &file, env()).await;
    assert_eq!(automatic(&store, "anthropic"), ["default"]);
}

#[tokio::test]
async fn a_variable_that_repeats_a_file_key_is_listed_once() {
    let store = store().await;
    let file = config("openai", with_accounts(vec![file_account("main", KEY)]));
    sync(&store, &file, vec![variable(
        "openai",
        "OPENAI_API_KEY",
        KEY,
    )])
    .await;
    assert_eq!(slugs(&store, "openai"), ["main"]);
}

#[tokio::test]
async fn the_file_takes_a_slug_back_from_the_ui() {
    let store = store().await;
    let mine = store.add_account("openai", new("Work", KEY)).await.unwrap();
    let file = config(
        "openai",
        with_accounts(vec![file_account("work", "sk-file")]),
    );
    sync(&store, &file, vec![]).await;
    assert_eq!(slugs(&store, "openai"), ["work", "work-2"]);
    assert_eq!(store.view().by_id(&mine.id).unwrap().account.slug, "work-2");
}

#[tokio::test]
async fn ui_accounts_are_added_changed_moved_and_removed() {
    let store = store().await;
    let first = store
        .add_account("zai", NewAccount {
            key: Some(secret(KEY)),
            ..NewAccount::default()
        })
        .await
        .unwrap();
    assert_eq!(first.slug, "default");
    assert_eq!(first.key_hint.as_deref(), Some("abcd"));
    store.add_account("zai", new("Work", "sk-2")).await.unwrap();
    store.add_account("zai", new("Work", "sk-3")).await.unwrap();
    assert_eq!(slugs(&store, "zai"), ["default", "work", "work-2"]);

    store
        .reorder_accounts("zai", &["work-2".into(), "default".into()])
        .await
        .unwrap();
    assert_eq!(slugs(&store, "zai"), ["work-2", "default", "work"]);

    let limit = StoredLimit {
        account_id: first.id.clone(),
        kind: AccountLimitKind::Auth,
        retry_at: i64::MAX,
        reset_known: true,
        reported_at: 1,
        message: "x".repeat(900),
    };
    store.record_limit(&limit).await.unwrap();
    let limits = store.limits().await.unwrap();
    assert_eq!(limits.len(), 1);
    assert!(!limits[0].reset_known);
    assert_eq!(limits[0].message.len(), 500);
    let changed = store
        .change_account("zai", "default", AccountChange {
            label: Some("Main".into()),
            key: Some(secret("sk-new-key-0123456789")),
            enabled: Some(false),
            ..AccountChange::default()
        })
        .await
        .unwrap();
    assert_eq!(changed.display_label(), "Main");
    assert!(store.limits().await.unwrap().is_empty());
    assert_eq!(automatic(&store, "zai"), ["work-2", "work"]);

    store.remove_account("zai", &first.id).await.unwrap();
    assert_eq!(slugs(&store, "zai"), ["work-2", "work"]);
    store.record_limit(&limit).await.unwrap();
    assert!(store.limits().await.unwrap().is_empty());
    assert_eq!(
        store.view().choice("zai", Some(&first.id)),
        AccountChoice::Removed {
            label: "Main".into()
        }
    );
    // The same name later is another account.
    let again = store.add_account("zai", new("Main", "sk-9")).await.unwrap();
    assert_ne!(again.id, first.id);
    assert!(matches!(
        store.add_account("zai", NewAccount::default()).await,
        Err(Error::Invalid(_))
    ));
}

#[tokio::test]
async fn a_choice_is_ignored_on_another_provider() {
    let store = store().await;
    let account = store.add_account("zai", new("Work", KEY)).await.unwrap();
    store.add_account("groq", new("G", "sk-g")).await.unwrap();
    let view = store.view();
    assert_eq!(
        view.choice("zai", Some("work")),
        AccountChoice::Account(account.clone())
    );
    assert_eq!(
        view.choice("groq", Some(&account.id)),
        AccountChoice::Automatic
    );
    assert_eq!(view.choice("zai", Some(" ")), AccountChoice::Automatic);
    assert_eq!(view.choice("zai", Some("gone")), AccountChoice::Removed {
        label: "gone".into()
    });
}

#[tokio::test]
async fn the_configuration_lists_every_credential() {
    let store = store().await;
    store
        .add_custom_provider(
            "custom-box",
            "Box",
            "https://box.example/v1",
            Some(WireApi::Anthropic),
        )
        .await
        .unwrap();
    store
        .add_account("custom-box", new("Box", KEY))
        .await
        .unwrap();
    store
        .change_provider("zai", ProviderChange {
            models: Some(vec![
                "zai::glm-5.3".into(),
                "glm-4".into(),
                "glm-5.3".into(),
            ]),
            automatic: Some(AutomaticAccount::First),
            ..ProviderChange::default()
        })
        .await
        .unwrap();
    let entry = ProviderEntry {
        api_key: Some(secret("sk-file-0123456789")),
        models: vec!["glm-x".into(), "glm-4".into()],
        ..ProviderEntry::default()
    };
    let file = config("zai", entry);
    sync(&store, &file, vec![]).await;

    let full = store.view().providers_config(&file);
    assert!(full.accounts_resolved);
    let zai = &full.providers["zai"];
    assert!(zai.api_key.is_none());
    assert_eq!(zai.accounts.len(), 1);
    assert_eq!(zai.accounts[0].id, "default");
    assert!(zai.accounts[0].uid.is_some());
    assert_eq!(zai.automatic, Some(AutomaticAccount::First));
    let models: Vec<&str> = zai.models.iter().map(|model| model.id()).collect();
    assert_eq!(models, ["glm-5.3", "glm-4", "glm-x"]);
    let custom = &full.providers["custom-box"];
    assert_eq!(custom.base_url.as_deref(), Some("https://box.example/v1"));
    assert_eq!(custom.wire_api, WireApi::Anthropic);
    assert!(!format!("{:?}", store.view()).contains(KEY));

    store.remove_provider("custom-box").await.unwrap();
    let full = store.view().providers_config(&file);
    assert!(!full.providers.contains_key("custom-box"));
    assert!(
        full.removed_accounts
            .values()
            .any(|removed| removed.provider == "custom-box" && removed.label == "Box")
    );
}

#[tokio::test]
async fn an_old_provider_opens_as_the_account_that_replaces_it() {
    let store = store().await;
    let mut account = file_account("second", KEY);
    account.replaces = Some("custom-kimi-two".into());
    account.replaces_models = HashMap::from([("old".into(), "k3".into())]);
    let file = config("kimi-code", with_accounts(vec![account.clone()]));
    sync(&store, &file, vec![]).await;
    let view = store.view();
    let alias = view.alias("custom-kimi-two").unwrap();
    assert_eq!(alias.provider, "kimi-code");
    assert_eq!(
        alias.account.as_deref(),
        Some(
            view.find("kimi-code", "second")
                .unwrap()
                .account
                .id
                .as_str()
        )
    );
    assert_eq!(alias.models["old"], "k3");

    // Still declared: the provider wins.
    let mut both = file.clone();
    both.providers
        .insert("custom-kimi-two".into(), ProviderEntry::default());
    sync(&store, &both, vec![]).await;
    assert!(store.view().alias("custom-kimi-two").is_none());
}

async fn sealed_vault(pool: &SqlitePool) -> Arc<Vault> {
    let vault = Arc::new(Vault::new(pool.clone()).await.unwrap());
    vault.initialize("password").await.unwrap();
    vault
}

#[tokio::test]
async fn vault_accounts_are_locked_until_it_opens() {
    let pool = pool().await;
    let vault = sealed_vault(&pool).await;
    let as_vault = || Some(Arc::clone(&vault) as Arc<dyn SecretVault>);
    let plain = AccountStore::open(pool.clone(), None, false).await.unwrap();
    plain.add_account("zai", new("Old", KEY)).await.unwrap();

    let store = AccountStore::open(pool.clone(), as_vault(), true)
        .await
        .unwrap();
    assert_eq!(store.protect_secrets().await.unwrap(), 1);
    store
        .add_account("zai", new("New", "sk-other"))
        .await
        .unwrap();
    let written: Vec<String> = sqlx::query_scalar("SELECT secret FROM provider_credentials")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(written.iter().all(|text| !text.contains("sk-")));

    vault.seal().await;
    store.reload().await.unwrap();
    let view = store.view();
    let old = view.find("zai", "old").unwrap();
    assert_eq!(old.unavailable, Some(AccountUnavailable::Locked));
    assert_eq!(old.account.protection, Some(Protection::Vault));
    assert!(old.key().is_none());
    assert!(matches!(
        store.add_account("zai", new("Later", "sk-x")).await,
        Err(Error::VaultLocked)
    ));
    assert!(store.decrypt_secrets().await.is_err());

    vault.unseal("password").await.unwrap();
    store.reload().await.unwrap();
    let view = store.view();
    let key = view.find("zai", "old").unwrap().key().unwrap();
    assert_eq!(key.expose_secret(), KEY);
    store.set_encryption(false);
    assert_eq!(store.decrypt_secrets().await.unwrap(), 2);
    vault.seal().await;
    let later = store.add_account("zai", new("Later", "sk-later")).await;
    assert_eq!(later.unwrap().protection, Some(Protection::Plain));
    store.remove_account("zai", "later").await.unwrap();
    assert!(plain.reload().await.is_ok());
    assert_eq!(automatic(&plain, "zai").len(), 2);
}

#[tokio::test]
async fn a_login_is_refreshed_once_and_survives_a_concurrent_one() {
    let store = store().await;
    let account = store
        .record_login("openai-codex", LoginRecord::default(), &tokens("old"))
        .await
        .unwrap();
    assert_eq!(account.slug, "default");
    assert_eq!(account.credential, Credential::Oauth);
    let is_fresh = |tokens: &OAuthTokens| tokens.access_token.expose_secret() != "old";
    let calls = std::sync::atomic::AtomicUsize::new(0);
    let refresh = |_| {
        calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        async { Ok(tokens("new")) }
    };
    let (left, right) = tokio::join!(
        store.fresh_tokens(&account.id, is_fresh, refresh),
        store.fresh_tokens(&account.id, is_fresh, refresh),
    );
    for result in [left, right] {
        assert_eq!(result.unwrap().access_token.expose_secret(), "new");
    }
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);

    // Another process saves first: its tokens are kept.
    let other = AccountStore::open(store.inner.pool.clone(), None, false)
        .await
        .unwrap();
    let id = account.id.clone();
    let result = store
        .fresh_tokens(
            &account.id,
            |tokens| tokens.access_token.expose_secret() == "theirs",
            |_| async move {
                other
                    .record_login(
                        "openai-codex",
                        LoginRecord {
                            account: Some(id),
                            ..LoginRecord::default()
                        },
                        &tokens("theirs"),
                    )
                    .await
                    .map_err(|error| error.to_string())?;
                Ok(tokens("ours"))
            },
        )
        .await
        .unwrap();
    assert_eq!(result.access_token.expose_secret(), "theirs");

    store.log_out(&account.id).await.unwrap();
    assert_eq!(
        store.view().by_id(&account.id).unwrap().unavailable,
        Some(AccountUnavailable::Missing)
    );
}

fn write(dir: &Path, name: &str, value: &serde_json::Value) {
    std::fs::write(dir.join(name), value.to_string()).unwrap();
}

#[tokio::test]
async fn json_files_move_to_the_database_once() {
    let dir = tempfile::tempdir().unwrap();
    let keys = serde_json::json!({
        "openai": { "apiKey": KEY, "models": ["gpt-5"], "accounts": [
            { "id": "default", "apiKey": KEY },
            { "id": "Équipe", "apiKey": "sk-team", "baseUrl": "https://team.example/v1" },
        ]},
        "zai": { "apiKey": "sk-ui" },
        "groq": { "api_key": "sk-hermes" },
        "custom-box": { "apiKey": "sk-box", "baseUrl": "https://box.example/v1", "displayName": "Box" },
        "openai-codex": { "accounts": [{ "id": "work", "label": "Work", "oauth": true, "login": "me" }] },
        "voice-openai": { "apiKey": "sk-voice" },
        "phone_twilio": { "apiKey": "sk-phone" },
    });
    let login = serde_json::json!({ "access_token": "t", "expires_at": null });
    let work = serde_json::json!({ "access_token": "w", "expires_at": null });
    write(dir.path(), "provider_keys.json", &keys);
    write(
        dir.path(),
        "provider_keys.json.enc",
        &serde_json::json!("x"),
    );
    write(
        dir.path(),
        "oauth_tokens.json",
        &serde_json::json!({
            "openai-codex": login, "openai-codex#work": work,
            "github-copilot-api": login, "mcp:notes": login,
            "anthropic": { "access_token": "sk-ant-oat01-abc", "expires_at": null },
        }),
    );
    let entry = ProviderEntry {
        api_key: Some(secret("sk-file")),
        ..ProviderEntry::default()
    };
    let file = config("zai", entry);

    let store = store().await;
    let report = store
        .import_files(dir.path(), ImportSource::Own, &file)
        .await
        .unwrap();
    assert_eq!(report.accounts, 8);
    assert_eq!(report.backups.len(), 2);
    sync(&store, &file, vec![]).await;

    assert_eq!(slugs(&store, "openai"), ["default", "quipe"]);
    assert_eq!(slugs(&store, "openai-codex"), ["default", "work"]);
    assert_eq!(slugs(&store, "zai"), ["default", "default-2"]);
    assert_eq!(automatic(&store, "zai"), ["default"]);
    assert_eq!(automatic(&store, "groq"), ["default"]);
    let view = store.view();
    let team = &view.find("openai", "quipe").unwrap().account;
    assert_eq!(team.display_label(), "Équipe");
    assert_eq!(team.endpoint.as_deref(), Some("https://team.example/v1"));
    assert_eq!(view.provider("openai").unwrap().models, ["gpt-5"]);
    assert_eq!(
        view.provider("custom-box").unwrap().display_name.as_deref(),
        Some("Box")
    );
    let claude = &view.of("anthropic")[0];
    assert_eq!(claude.account.credential, Credential::SetupToken);
    assert!(claude.account.standby);
    let work = &view.find("openai-codex", "work").unwrap().account;
    assert_eq!(work.login.as_deref(), Some("me"));

    let left = |name: &str| -> Vec<String> {
        let text = std::fs::read_to_string(dir.path().join(name)).unwrap();
        let map: serde_json::Map<String, serde_json::Value> = serde_json::from_str(&text).unwrap();
        // Their order depends on a feature other crates turn on.
        let mut names: Vec<String> = map.keys().cloned().collect();
        names.sort();
        names
    };
    assert_eq!(left("provider_keys.json"), ["phone_twilio", "voice-openai"]);
    assert_eq!(left("oauth_tokens.json"), ["mcp:notes"]);
    assert!(!dir.path().join("provider_keys.json.enc").exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for path in &report.backups {
            let mode = std::fs::metadata(path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    // A crash before the files were rewritten: nothing is added twice.
    std::fs::copy(&report.backups[0], dir.path().join("provider_keys.json")).unwrap();
    let again = store
        .import_files(dir.path(), ImportSource::Own, &file)
        .await
        .unwrap();
    assert_eq!(again.accounts, 0);
    assert_eq!(again.backups[0], report.backups[0]);
}

/// Old versions repeated the first account's key as the provider's own.
#[tokio::test]
async fn the_repeated_key_of_the_first_account_is_not_an_account() {
    let dir = tempfile::tempdir().unwrap();
    let keys = serde_json::json!({
        "openai": { "apiKey": KEY, "accounts": [
            { "id": "work", "apiKey": KEY },
            { "id": "default", "apiKey": "sk-second" },
        ]},
        "groq": { "apiKey": "sk-alone", "accounts": [{ "id": "default", "apiKey": "sk-listed" }] },
    });
    write(dir.path(), "provider_keys.json", &keys);
    let store = store().await;
    let none = ProvidersConfig::default();
    store
        .import_files(dir.path(), ImportSource::Own, &none)
        .await
        .unwrap();
    let env = variable("openai", "OPENAI_API_KEY", "sk-env");
    sync(&store, &none, vec![env]).await;

    assert_eq!(slugs(&store, "openai"), [
        "work",
        "default",
        "openai_api_key"
    ]);
    assert_eq!(automatic(&store, "openai"), ["work", "default"]);
    let view = store.view();
    let variable = view.find("openai", "openai_api_key").unwrap();
    assert!(variable.account.standby && variable.account.enabled);
    assert_eq!(slugs(&store, "groq"), ["default", "default-2"]);
}

#[tokio::test]
async fn unreadable_files_are_left_alone() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("provider_keys.json");
    std::fs::write(&path, "{ \"openai\": \"sk-secret-in-broken-json\"").unwrap();
    let store = store().await;
    let error = store
        .import_files(dir.path(), ImportSource::Own, &ProvidersConfig::default())
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("not valid JSON"), "{error}");
    assert!(!error.contains("sk-secret"), "{error}");
    assert!(path.exists());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[tokio::test]
async fn another_instances_files_are_read_once_and_kept() {
    let dir = tempfile::tempdir().unwrap();
    // The form used before entries were objects.
    let keys = serde_json::json!({ "openai": KEY });
    write(dir.path(), "provider_keys.json", &keys);
    let store = store().await;
    let none = ProvidersConfig::default();
    let first = store
        .import_files(dir.path(), ImportSource::Shared, &none)
        .await
        .unwrap();
    assert_eq!((first.accounts, first.backups.len()), (1, 0));
    write(
        dir.path(),
        "provider_keys.json",
        &serde_json::json!({ "openai": "sk-later" }),
    );
    let second = store
        .import_files(dir.path(), ImportSource::Shared, &none)
        .await
        .unwrap();
    assert_eq!(second.accounts, 0);
    assert_eq!(slugs(&store, "openai"), ["default"]);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[tokio::test]
async fn a_sealed_vault_postpones_the_import() {
    let dir = tempfile::tempdir().unwrap();
    write(
        dir.path(),
        "provider_keys.json",
        &serde_json::json!({ "openai": KEY }),
    );
    let pool = pool().await;
    let vault = sealed_vault(&pool).await;
    vault.seal().await;
    let store = AccountStore::open(pool, Some(vault), true).await.unwrap();
    let result = store
        .import_files(dir.path(), ImportSource::Own, &ProvidersConfig::default())
        .await;
    assert!(matches!(result, Err(Error::VaultLocked)));
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}
