#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::*,
    crate::test_support::{VAULT_PASSWORD, locked_vault, pool, sources, start},
    antre_accounts::{NewAccount, Protection},
    antre_config::schema::{AccountUnavailable, ProviderEntry},
    secrecy::{ExposeSecret, SecretString},
};

const FILE_KEY: &str = "sk-novita-of-the-file";

fn from_file() -> ProvidersConfig {
    ProvidersConfig {
        providers: HashMap::from([("novita".to_string(), ProviderEntry {
            api_key: Some(SecretString::from(FILE_KEY)),
            ..ProviderEntry::default()
        })]),
        ..ProvidersConfig::default()
    }
}

fn with_variable() -> AccountSources {
    sources(from_file(), &[("NEBIUS_API_KEY", "nebius-of-the-env")])
}

/// The key a call to `provider` would be made with.
fn usable_key(accounts: &ProviderAccounts, provider: &str) -> Option<String> {
    let view = accounts.store().view();
    let first = view.automatic(provider).into_iter().next()?;
    Some(first.key()?.expose_secret().to_string())
}

async fn add_key(accounts: &ProviderAccounts, provider: &str, key: &str) {
    accounts
        .store()
        .add_account(provider, NewAccount {
            key: Some(SecretString::from(key.to_string())),
            ..NewAccount::default()
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn a_server_restarted_with_a_locked_vault_needs_no_unlock_under_auto() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    vault.unseal(VAULT_PASSWORD).await.unwrap();
    // `auto` on a server that does not unlock itself: not encrypted.
    let before = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        false,
        with_variable(),
    )
    .await;
    add_key(&before, "deepseek", "sk-deepseek-of-the-ui").await;
    drop(before);

    vault.seal().await;
    let after = start(&pool, dir.path(), Some(vault), false, with_variable()).await;
    assert_eq!(usable_key(&after, "novita").as_deref(), Some(FILE_KEY));
    assert_eq!(
        usable_key(&after, "nebius").as_deref(),
        Some("nebius-of-the-env")
    );
    assert_eq!(
        usable_key(&after, "deepseek").as_deref(),
        Some("sk-deepseek-of-the-ui")
    );
    let providers = after.config();
    assert!(
        providers.get("deepseek").unwrap().accounts[0]
            .api_key
            .is_some()
    );
}

#[tokio::test]
async fn encrypted_accounts_wait_for_the_vault_and_the_others_do_not() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    vault.unseal(VAULT_PASSWORD).await.unwrap();
    let before = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        true,
        with_variable(),
    )
    .await;
    add_key(&before, "deepseek", "sk-deepseek-of-the-ui").await;
    drop(before);

    vault.seal().await;
    let after = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        true,
        with_variable(),
    )
    .await;
    assert_eq!(usable_key(&after, "novita").as_deref(), Some(FILE_KEY));
    assert_eq!(
        usable_key(&after, "nebius").as_deref(),
        Some("nebius-of-the-env")
    );
    assert_eq!(usable_key(&after, "deepseek"), None);
    let view = after.store().view();
    assert_eq!(
        view.of("deepseek")[0].unavailable,
        Some(AccountUnavailable::Locked)
    );

    vault.unseal(VAULT_PASSWORD).await.unwrap();
    after.vault_unsealed(true, with_variable()).await;
    assert_eq!(
        usable_key(&after, "deepseek").as_deref(),
        Some("sk-deepseek-of-the-ui")
    );

    vault.seal().await;
    after.vault_sealed().await;
    assert_eq!(usable_key(&after, "deepseek"), None);
}

#[tokio::test]
async fn unlocking_rewrites_the_secrets_as_the_policy_asks() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    let accounts = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        false,
        with_variable(),
    )
    .await;
    add_key(&accounts, "deepseek", "sk-deepseek-of-the-ui").await;
    let protection = || accounts.store().view().of("deepseek")[0].account.protection;
    assert_eq!(protection(), Some(Protection::Plain));

    vault.unseal(VAULT_PASSWORD).await.unwrap();
    accounts.vault_unsealed(true, with_variable()).await;
    assert_eq!(protection(), Some(Protection::Vault));
    accounts.vault_unsealed(false, with_variable()).await;
    assert_eq!(protection(), Some(Protection::Plain));

    accounts.vault_unsealed(true, with_variable()).await;
    assert_eq!(accounts.leave_vault().await.unwrap(), 1);
    vault.seal().await;
    accounts.vault_sealed().await;
    assert_eq!(
        usable_key(&accounts, "deepseek").as_deref(),
        Some("sk-deepseek-of-the-ui")
    );
    assert!(!accounts.store().encrypts());
}

#[tokio::test]
async fn leaving_a_locked_vault_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    vault.unseal(VAULT_PASSWORD).await.unwrap();
    let accounts = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        true,
        with_variable(),
    )
    .await;
    add_key(&accounts, "deepseek", "sk-deepseek-of-the-ui").await;
    vault.seal().await;
    assert!(accounts.leave_vault().await.is_err());
    assert!(accounts.store().encrypts());
}

#[tokio::test]
async fn keys_of_an_earlier_version_are_imported_once() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let file = dir.path().join("provider_keys.json");
    let keys = serde_json::json!({
        "deepseek": { "apiKey": "sk-deepseek-saved" },
        "voice-elevenlabs": { "apiKey": "voice-key" },
    });
    std::fs::write(&file, keys.to_string()).unwrap();

    let first = start(&pool, dir.path(), None, false, with_variable()).await;
    assert_eq!(first.pending_import(), None);
    assert_eq!(
        usable_key(&first, "deepseek").as_deref(),
        Some("sk-deepseek-saved")
    );
    let left = std::fs::read_to_string(&file).unwrap();
    assert!(left.contains("voice-key") && !left.contains("sk-deepseek-saved"));

    let again = start(&pool, dir.path(), None, false, with_variable()).await;
    assert_eq!(again.store().view().of("deepseek").len(), 1);
    assert_eq!(
        usable_key(&again, "deepseek").as_deref(),
        Some("sk-deepseek-saved")
    );
    assert_eq!(usable_key(&again, "novita").as_deref(), Some(FILE_KEY));
}

#[tokio::test]
async fn an_import_postponed_by_the_vault_is_done_once_it_opens() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    let file = dir.path().join("provider_keys.json");
    std::fs::write(&file, r#"{"deepseek":{"apiKey":"sk-deepseek-saved"}}"#).unwrap();

    let accounts = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        true,
        with_variable(),
    )
    .await;
    assert_eq!(accounts.pending_import(), Some(PendingImport::VaultLocked));
    assert_eq!(usable_key(&accounts, "novita").as_deref(), Some(FILE_KEY));
    assert!(file.exists());

    vault.unseal(VAULT_PASSWORD).await.unwrap();
    accounts.vault_unsealed(true, with_variable()).await;
    assert_eq!(accounts.pending_import(), None);
    assert_eq!(
        usable_key(&accounts, "deepseek").as_deref(),
        Some("sk-deepseek-saved")
    );
}

#[tokio::test]
async fn an_unreadable_file_is_reported_without_its_content() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("provider_keys.json");
    std::fs::write(&file, r#"{"deepseek":{"apiKey":"sk-deepseek-saved""#).unwrap();
    let accounts = start(&pool().await, dir.path(), None, false, with_variable()).await;
    let Some(PendingImport::Failed(detail)) = accounts.pending_import() else {
        panic!("the import should have failed");
    };
    assert!(!detail.contains("sk-deepseek"), "{detail}");
    assert_eq!(usable_key(&accounts, "novita").as_deref(), Some(FILE_KEY));
}

#[tokio::test]
async fn new_variables_are_matched() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = start(&pool().await, dir.path(), None, false, with_variable()).await;
    let changed = sources(from_file(), &[("DEEPSEEK_API_KEY", "deepseek-of-the-env")]);
    accounts.set_sources(changed).await;
    assert_eq!(
        usable_key(&accounts, "deepseek").as_deref(),
        Some("deepseek-of-the-env")
    );
    assert_eq!(usable_key(&accounts, "nebius"), None);
}

#[tokio::test]
async fn an_older_registry_never_replaces_a_newer_one() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = start(&pool().await, dir.path(), None, false, with_variable()).await;
    let older = accounts.begin_rebuild();
    accounts.rebuild("test").await;
    let models = accounts.registry().read().await.list_models().len();
    assert!(models > 0);
    assert!(!accounts.install(older, ProviderRegistry::empty()).await);
    assert_eq!(accounts.registry().read().await.list_models().len(), models);
}

fn login(access_token: &str) -> serde_json::Value {
    serde_json::json!({
        "access_token": access_token,
        "refresh_token": "refresh-of-the-login",
        "expires_at": null,
    })
}

/// Everything in `dir`, by name.
fn files(dir: &std::path::Path) -> std::collections::BTreeMap<String, Vec<u8>> {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            (name, std::fs::read(path).unwrap())
        })
        .collect()
}

#[tokio::test]
async fn a_migration_behind_a_locked_vault_loses_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    // Stored before its owner asked for encryption.
    let plain = start(
        &pool,
        dir.path(),
        Some(Arc::clone(&vault)),
        false,
        with_variable(),
    )
    .await;
    add_key(&plain, "groq", "groq-stored-plain").await;
    drop(plain);

    let keys = serde_json::json!({
        "deepseek": { "apiKey": "sk-deepseek-saved", "models": ["deepseek-chat"], "accounts": [
            { "id": "default", "apiKey": "sk-deepseek-saved" },
            { "id": "work", "label": "Work", "apiKey": "sk-deepseek-work" },
        ]},
        "openai-codex": { "accounts": [{ "id": "work", "label": "Work", "oauth": true }] },
        "voice-elevenlabs": { "apiKey": "voice-key" },
    });
    let tokens = serde_json::json!({
        "openai-codex": login("codex-default"),
        "openai-codex#work": login("codex-work"),
        "mcp:notes": login("notes"),
    });
    for (name, content) in [("provider_keys.json", keys), ("oauth_tokens.json", tokens)] {
        std::fs::write(dir.path().join(name), content.to_string()).unwrap();
    }
    let originals = files(dir.path());

    let mut running = None;
    for _ in 0..2 {
        let accounts = start(
            &pool,
            dir.path(),
            Some(Arc::clone(&vault)),
            true,
            with_variable(),
        )
        .await;
        assert_eq!(accounts.pending_import(), Some(PendingImport::VaultLocked));
        assert_eq!(files(dir.path()), originals, "nothing is written yet");
        assert_eq!(usable_key(&accounts, "novita").as_deref(), Some(FILE_KEY));
        assert_eq!(
            usable_key(&accounts, "nebius").as_deref(),
            Some("nebius-of-the-env")
        );
        assert_eq!(
            usable_key(&accounts, "groq").as_deref(),
            Some("groq-stored-plain")
        );
        assert!(accounts.store().view().of("deepseek").is_empty());
        running = Some(accounts);
    }

    let accounts = running.unwrap();
    vault.unseal(VAULT_PASSWORD).await.unwrap();
    accounts.vault_unsealed(true, with_variable()).await;
    assert_eq!(accounts.pending_import(), None);

    let check = |accounts: &ProviderAccounts| {
        assert_eq!(usable_key(accounts, "novita").as_deref(), Some(FILE_KEY));
        assert_eq!(
            usable_key(accounts, "nebius").as_deref(),
            Some("nebius-of-the-env")
        );
        assert_eq!(
            usable_key(accounts, "groq").as_deref(),
            Some("groq-stored-plain")
        );
        let view = accounts.store().view();
        let keys: Vec<(&str, &str)> = view
            .automatic("deepseek")
            .into_iter()
            .map(|found| {
                let key: &str = found.key().unwrap().expose_secret();
                (found.account.slug.as_str(), key)
            })
            .collect();
        assert_eq!(keys, [
            ("default", "sk-deepseek-saved"),
            ("work", "sk-deepseek-work"),
        ]);
        assert_eq!(view.provider("deepseek").unwrap().models, ["deepseek-chat"]);
        let logins: Vec<(String, String)> = view
            .of("openai-codex")
            .iter()
            .map(|found| {
                let (tokens, _) = view.login_tokens(&found.account.id).unwrap();
                (
                    found.account.slug.clone(),
                    tokens.access_token.expose_secret().to_string(),
                )
            })
            .collect();
        assert_eq!(logins, [
            ("default".to_string(), "codex-default".to_string()),
            ("work".to_string(), "codex-work".to_string()),
        ]);
    };
    check(&accounts);
    for provider in ["groq", "deepseek", "openai-codex"] {
        for found in accounts.store().view().of(provider) {
            assert_eq!(found.account.protection, Some(Protection::Vault));
        }
    }

    let now = files(dir.path());
    for name in ["provider_keys.json", "oauth_tokens.json"] {
        assert_eq!(
            now[&format!("{name}.pre-accounts.bak")],
            originals[name],
            "the copy is the original"
        );
    }
    let left = |name: &str| String::from_utf8(now[name].clone()).unwrap();
    assert!(left("provider_keys.json").contains("voice-key"));
    assert!(!left("provider_keys.json").contains("sk-deepseek"));
    assert!(left("oauth_tokens.json").contains("mcp:notes"));
    assert!(!left("oauth_tokens.json").contains("codex-"));

    let restarted = start(&pool, dir.path(), Some(vault), true, with_variable()).await;
    check(&restarted);
}
