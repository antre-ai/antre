use super::*;

fn store() -> (tempfile::TempDir, KeyStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = KeyStore::with_path(dir.path().join("keys.json"));
    (dir, store)
}

fn key(value: &str) -> Option<SecretString> {
    Some(SecretString::from(value.to_string()))
}

fn new_account(label: &str, api_key: &str) -> AccountChange {
    AccountChange {
        label: Some(label.into()),
        api_key: key(api_key),
        ..AccountChange::default()
    }
}

fn ids(accounts: &[StoredAccount]) -> Vec<String> {
    accounts.iter().map(|a| a.id.clone()).collect()
}

#[test]
fn legacy_single_key_reads_as_the_default_account() {
    let (_dir, store) = store();
    assert!(store.accounts("kimi-code").is_empty());
    store.save("kimi-code", "sk-legacy").unwrap();
    let accounts = store.accounts("kimi-code");
    assert_eq!(ids(&accounts), vec![LEGACY_ACCOUNT_ID]);
    assert_eq!(
        accounts[0].api_key.as_ref().unwrap().expose_secret(),
        "sk-legacy"
    );
    // Reading does not rewrite the legacy file.
    assert!(store.load_config("kimi-code").unwrap().accounts.is_empty());
}

#[test]
fn adding_an_account_keeps_the_legacy_key_first_and_mirrored() {
    let (_dir, store) = store();
    store.save("kimi-code", "sk-legacy").unwrap();
    let added = store
        .save_account("kimi-code", new_account("Work Plan", "sk-work"))
        .unwrap();
    assert_eq!(added.id, "work-plan");
    assert_eq!(added.label.as_deref(), Some("Work Plan"));

    let config = store.load_config("kimi-code").unwrap();
    assert_eq!(ids(&config.accounts), vec!["default", "work-plan"]);
    assert_eq!(config.api_key.as_deref(), Some("sk-legacy"));
    assert_eq!(store.load("kimi-code").as_deref(), Some("sk-legacy"));
}

#[test]
fn ids_are_unique_and_slugged() {
    let (_dir, store) = store();
    for _ in 0..3 {
        store
            .save_account("openai", new_account("  Équipe #1 ", "sk"))
            .unwrap();
    }
    store
        .save_account("openai", new_account("!!!", "sk"))
        .unwrap();
    assert_eq!(ids(&store.accounts("openai")), vec![
        "quipe-1",
        "quipe-1-2",
        "quipe-1-3",
        "account"
    ]);
}

#[test]
fn new_account_requires_a_key_and_updates_need_a_known_id() {
    let (_dir, store) = store();
    let missing_key = store.save_account("openai", AccountChange {
        label: Some("x".into()),
        ..AccountChange::default()
    });
    assert!(missing_key.is_err());
    let unknown = store.save_account("openai", AccountChange {
        id: Some("nope".into()),
        ..AccountChange::default()
    });
    assert!(unknown.is_err());
}

#[test]
fn update_changes_only_given_fields_and_first_key_is_mirrored() {
    let (_dir, store) = store();
    store
        .save_account("openai", AccountChange {
            base_url: Some("https://a.example/v1".into()),
            ..new_account("A", "sk-a")
        })
        .unwrap();
    store
        .save_account("openai", new_account("B", "sk-b"))
        .unwrap();

    let renamed = store
        .save_account("openai", AccountChange {
            id: Some("a".into()),
            label: Some("Personal".into()),
            api_key: key("  "),
            ..AccountChange::default()
        })
        .unwrap();
    assert_eq!(renamed.label.as_deref(), Some("Personal"));
    assert_eq!(renamed.api_key.as_ref().unwrap().expose_secret(), "sk-a");
    assert_eq!(renamed.base_url.as_deref(), Some("https://a.example/v1"));

    store
        .save_account("openai", AccountChange {
            id: Some("a".into()),
            api_key: key("sk-a2"),
            base_url: Some(String::new()),
            ..AccountChange::default()
        })
        .unwrap();
    let config = store.load_config("openai").unwrap();
    assert_eq!(config.api_key.as_deref(), Some("sk-a2"));
    assert!(config.accounts[0].base_url.is_none());

    // The single-key save path also updates the first account.
    store.save("openai", "sk-a3").unwrap();
    let first = &store.accounts("openai")[0];
    assert_eq!(first.api_key.as_ref().unwrap().expose_secret(), "sk-a3");
}

#[test]
fn reorder_moves_the_mirrored_key() {
    let (_dir, store) = store();
    store
        .save_account("openai", new_account("A", "sk-a"))
        .unwrap();
    store
        .save_account("openai", new_account("B", "sk-b"))
        .unwrap();
    store
        .reorder_accounts("openai", &["b".into(), "a".into()])
        .unwrap();
    assert_eq!(ids(&store.accounts("openai")), vec!["b", "a"]);
    assert_eq!(store.load("openai").as_deref(), Some("sk-b"));

    assert!(store.reorder_accounts("openai", &["b".into()]).is_err());
    assert!(
        store
            .reorder_accounts("openai", &["b".into(), "zzz".into()])
            .is_err()
    );
    assert_eq!(ids(&store.accounts("openai")), vec!["b", "a"]);
}

#[test]
fn remove_account_and_last_removal_clears_the_key() {
    let (_dir, store) = store();
    store
        .save_account("openai", new_account("A", "sk-a"))
        .unwrap();
    store
        .save_account("openai", new_account("B", "sk-b"))
        .unwrap();
    assert!(store.remove_account("openai", "a").unwrap());
    assert!(!store.remove_account("openai", "a").unwrap());
    assert_eq!(store.load("openai").as_deref(), Some("sk-b"));
    assert!(store.remove_account("openai", "b").unwrap());
    assert!(store.load("openai").is_none());
    assert!(store.accounts("openai").is_empty());
}

#[test]
fn stored_accounts_round_trip_and_redact_debug() {
    let (_dir, store) = store();
    store
        .save_account("openai", new_account("A", "sk-secret"))
        .unwrap();
    let raw = std::fs::read_to_string(store.path()).unwrap();
    let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(json["openai"]["accounts"][0]["apiKey"], "sk-secret");
    assert_eq!(json["openai"]["apiKey"], "sk-secret");
    let debug = format!("{:?}", store.accounts("openai"));
    assert!(!debug.contains("sk-secret"));
    let converted = ProviderAccount::from(&store.accounts("openai")[0]);
    assert_eq!(converted.id, "a");
    assert!(converted.has_credential());
}
