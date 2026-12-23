#![allow(clippy::unwrap_used, clippy::expect_used)]

//! API-key accounts through the setup service: what the UI gets and does.

use {
    super::{
        LiveProviderSetupService,
        tests::{service, service_from},
    },
    crate::{SetupBroadcaster, test_support::sources},
    antre_accounts::{AccountLimitKind, Origin},
    antre_agents::provider_accounts::{AccountLimit, restore_account_limits},
    antre_config::schema::{AutomaticAccount, ProviderAccount, ProviderEntry, ProvidersConfig},
    antre_service_traits::{NoopProviderSetupService, ProviderSetupService},
    secrecy::{ExposeSecret, SecretString},
    serde_json::{Value, json},
    std::sync::{Arc, Mutex},
};

/// Assembled here so that secret scanners do not take them for real keys.
fn claude_token() -> String {
    format!("sk-ant-{}-{}", "oat01", "subscription-secret")
}

fn entry(key: &str) -> ProviderEntry {
    ProviderEntry {
        api_key: Some(SecretString::from(key.to_string())),
        ..ProviderEntry::default()
    }
}

fn file(providers: Vec<(&str, ProviderEntry)>) -> ProvidersConfig {
    ProvidersConfig {
        providers: providers
            .into_iter()
            .map(|(name, entry)| (name.to_string(), entry))
            .collect(),
        ..ProvidersConfig::default()
    }
}

async fn list(svc: &LiveProviderSetupService, provider: &str) -> Value {
    svc.accounts_list(json!({ "provider": provider }))
        .await
        .unwrap()
}

fn slugs(listed: &Value) -> Vec<String> {
    listed["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|account| account["slug"].as_str().unwrap().to_string())
        .collect()
}

async fn available(svc: &LiveProviderSetupService, provider: &str) -> Value {
    let all = svc.available().await.unwrap();
    all.as_array()
        .unwrap()
        .iter()
        .find(|row| row["name"] == provider)
        .cloned()
        .unwrap_or(Value::Null)
}

#[tokio::test]
async fn accounts_are_added_renamed_ordered_and_removed() {
    let svc = service().await;
    for (label, key) in [("", "sk-first-key-0001"), ("Work", "sk-work-key-00002")] {
        let saved = svc
            .accounts_save(json!({ "provider": "deepseek", "label": label, "apiKey": key }))
            .await
            .unwrap();
        assert_eq!(saved["account"]["status"], "ready");
        assert!(!saved.to_string().contains(key));
    }
    let listed = list(&svc, "deepseek").await;
    assert_eq!(slugs(&listed), ["default", "work"]);
    assert_eq!(listed["automatic"], "rotate");
    assert_eq!(listed["automaticReadOnly"], false);
    assert_eq!(listed["apiKeys"], true);
    let work = &listed["accounts"][1];
    assert!(work["id"].as_str().unwrap().starts_with("acc_"));
    assert_eq!(work["label"], "Work");
    assert_eq!(work["credential"], "api_key");
    assert_eq!(work["origin"], "ui");
    assert_eq!(work["keyHint"], "0002");
    assert_eq!(work["protection"], "plain");
    assert_eq!(work["readOnly"], false);
    assert_eq!(work["limits"], json!([]));

    svc.accounts_reorder(json!({ "provider": "deepseek", "ids": [work["id"]] }))
        .await
        .unwrap();
    svc.accounts_save(json!({ "provider": "deepseek", "id": "default", "label": "Home" }))
        .await
        .unwrap();
    let listed = list(&svc, "deepseek").await;
    assert_eq!(slugs(&listed), ["work", "default"]);
    assert_eq!(listed["accounts"][1]["label"], "Home");

    for params in [
        json!({ "provider": "deepseek" }),
        json!({ "provider": "deepseek", "ids": ["nobody"] }),
    ] {
        assert!(svc.accounts_reorder(params).await.is_err());
    }
    let remove = |id: &str| svc.accounts_remove(json!({ "provider": "deepseek", "id": id }));
    remove("default").await.unwrap();
    assert!(remove("default").await.is_err());
    assert!(
        svc.accounts_remove(json!({ "provider": "deepseek" }))
            .await
            .is_err()
    );
    assert_eq!(slugs(&list(&svc, "deepseek").await), ["work"]);
}

#[tokio::test]
async fn bad_input_is_refused_before_anything_is_written() {
    let svc = service().await;
    for params in [
        json!({ "apiKey": "sk" }),
        json!({ "provider": "openai-codex", "apiKey": "sk" }),
        json!({ "provider": "deepseek", "apiKey": "sk", "baseUrl": "not a url" }),
        json!({ "provider": "deepseek", "label": "no key" }),
        json!({ "provider": "deepseek", "id": "missing", "label": "x" }),
    ] {
        assert!(svc.accounts_save(params.clone()).await.is_err(), "{params}");
    }
    assert!(slugs(&list(&svc, "deepseek").await).is_empty());
    assert!(
        NoopProviderSetupService
            .accounts_list(json!({}))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn accounts_of_the_file_and_the_environment_are_changed_there() {
    let key = "sk-file-key-000001";
    let env_key = "novita-env-key-0001";
    let mut novita = entry(key);
    novita.automatic = Some(AutomaticAccount::First);
    let svc = service_from(
        sources(file(vec![("novita", novita)]), &[(
            "NOVITA_API_KEY",
            env_key,
        )]),
        None,
    )
    .await;

    let listed = list(&svc, "novita").await;
    assert_eq!(slugs(&listed), ["default", "novita_api_key"]);
    assert_eq!(listed["automatic"], "first");
    assert_eq!(listed["automaticReadOnly"], true);
    assert_eq!(listed["accounts"][0]["origin"], "config");
    assert_eq!(
        listed["accounts"][0]["reference"],
        "providers.novita.api_key"
    );
    assert_eq!(listed["accounts"][0]["readOnly"], true);
    assert_eq!(listed["accounts"][0]["protection"], Value::Null);
    assert_eq!(listed["accounts"][1]["origin"], "env");
    assert_eq!(listed["accounts"][1]["reference"], "NOVITA_API_KEY");
    assert_eq!(listed["accounts"][1]["standby"], true);
    for secret in [key, env_key] {
        assert!(!listed.to_string().contains(secret));
    }

    for (id, place) in [
        ("default", "providers.novita.api_key"),
        ("novita_api_key", "NOVITA_API_KEY"),
    ] {
        let params = json!({ "provider": "novita", "id": id, "apiKey": "sk-x" });
        let refused = svc.accounts_save(params).await.unwrap_err().to_string();
        assert!(refused.contains(place), "{refused}");
        let params = json!({ "provider": "novita", "id": id });
        let refused = svc.accounts_remove(params).await.unwrap_err().to_string();
        assert!(refused.contains(place), "{refused}");
    }
    let automatic = json!({ "provider": "novita", "automatic": "rotate" });
    let refused = svc.accounts_automatic(automatic).await.unwrap_err();
    assert!(refused.to_string().contains("antre.toml"), "{refused}");
}

#[tokio::test]
async fn automatic_is_set_per_provider() {
    let svc = service().await;
    svc.accounts_automatic(json!({ "provider": "deepseek", "automatic": "first" }))
        .await
        .unwrap();
    assert_eq!(list(&svc, "deepseek").await["automatic"], "first");
    for automatic in [json!("random"), Value::Null] {
        let params = json!({ "provider": "deepseek", "automatic": automatic });
        assert!(svc.accounts_automatic(params).await.is_err());
    }
}

#[tokio::test]
async fn an_ignored_claude_token_is_shown_with_its_reason() {
    let token = claude_token();
    let svc = service_from(sources(file(vec![("anthropic", entry(&token))]), &[]), None).await;

    let row = available(&svc, "anthropic").await;
    assert_eq!(row["account"]["status"], "ignored");
    assert_eq!(row["account"]["origin"], "config");
    let reason = row["account"]["reason"].as_str().unwrap();
    assert!(
        reason.contains("allow_claude_subscription_tokens"),
        "{reason}"
    );
    let listed = list(&svc, "anthropic").await;
    assert_eq!(listed["accounts"][0]["status"], "ignored");
    assert_eq!(listed["accounts"][0]["credential"], "setup_token");

    let checked = svc
        .validate_key(json!({ "provider": "anthropic", "apiKey": token }))
        .await
        .unwrap();
    assert_eq!(checked["valid"], false);
    for answer in [row, listed, checked] {
        assert!(!answer.to_string().contains("subscription-secret"));
    }
}

#[tokio::test]
async fn each_provider_shows_the_account_in_use() {
    let svc = service_from(
        sources(file(vec![("novita", entry("sk-file-novita-01"))]), &[]),
        None,
    )
    .await;
    let row = available(&svc, "novita").await;
    assert_eq!(row["configured"], true);
    assert_eq!(row["account"]["origin"], "config");
    assert_eq!(row["account"]["keyHint"], "a-01");
    assert_eq!(row["account"]["status"], "ready");
    assert!(row["account"].get("reason").is_none());
    assert_eq!(available(&svc, "nebius").await["account"], Value::Null);
}

#[tokio::test]
async fn saving_a_key_again_changes_the_default_account() {
    let svc = service().await;
    let save = |params: Value| svc.save_key(params);
    save(json!({
        "provider": "deepseek", "apiKey": "sk-one-000000000001",
        "baseUrl": "https://proxy.example/v1", "models": ["deepseek::chat"],
    }))
    .await
    .unwrap();
    save(json!({ "provider": "deepseek", "apiKey": "sk-two-000000000002" }))
        .await
        .unwrap();

    let listed = list(&svc, "deepseek").await;
    assert_eq!(slugs(&listed), ["default"]);
    assert_eq!(listed["accounts"][0]["keyHint"], "0002");
    let row = available(&svc, "deepseek").await;
    assert_eq!(row["configured"], true);
    assert_eq!(row["baseUrl"], "https://proxy.example/v1");
    assert_eq!(row["models"], json!(["chat"]));
    for answer in [listed, row] {
        assert!(!answer.to_string().contains("sk-"));
    }

    assert!(save(json!({ "provider": "deepseek" })).await.is_err());
    assert!(
        save(json!({ "provider": "deepseek", "apiKey": " " }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_server_without_key_gets_an_account_at_its_endpoint() {
    let svc = service().await;
    for base_url in [Value::Null, json!("http://box.local:11434")] {
        svc.save_key(json!({ "provider": "ollama", "apiKey": "", "baseUrl": base_url }))
            .await
            .unwrap();
    }
    let ui: Vec<_> = svc
        .accounts
        .store()
        .view()
        .of("ollama")
        .iter()
        .filter(|resolved| resolved.account.origin == Origin::Ui)
        .map(|resolved| resolved.account.endpoint.clone())
        .collect();
    assert_eq!(ui, [Some("http://box.local:11434/v1".to_string())]);
    assert_eq!(available(&svc, "ollama").await["configured"], true);
}

#[tokio::test]
async fn a_removed_provider_stays_off_until_it_is_set_up_again() {
    let svc = service_from(
        sources(file(vec![("novita", entry("sk-file-novita-01"))]), &[]),
        None,
    )
    .await;
    svc.save_key(json!({ "provider": "novita", "apiKey": "sk-ui-novita-0001" }))
        .await
        .unwrap();
    svc.remove_key(json!({ "provider": "novita" }))
        .await
        .unwrap();

    assert_eq!(slugs(&list(&svc, "novita").await), ["default"]);
    assert_eq!(available(&svc, "novita").await["configured"], false);
    assert!(!svc.accounts.config().is_enabled("novita"));
    // The file does not turn it off, so it is not written.
    assert!(svc.accounts.file_config().is_enabled("novita"));

    svc.save_key(json!({ "provider": "novita", "apiKey": "sk-ui-novita-0002" }))
        .await
        .unwrap();
    assert!(svc.accounts.config().is_enabled("novita"));
}

#[tokio::test]
async fn a_custom_server_is_added_once_per_endpoint() {
    let svc = service().await;
    for (key, model) in [
        ("sk-a-00000000000001", "one"),
        ("sk-b-00000000000002", "two"),
    ] {
        let added = svc
            .add_custom(json!({
                "baseUrl": "https://api.box.example/v1", "apiKey": key, "model": model,
            }))
            .await
            .unwrap();
        assert_eq!(added["providerName"], "custom-box-example");
        assert_eq!(added["displayName"], "box.example");
    }
    let row = available(&svc, "custom-box-example").await;
    assert_eq!(row["isCustom"], true);
    assert_eq!(row["models"], json!(["two"]));
    assert_eq!(row["account"]["keyHint"], "0002");
    assert_eq!(slugs(&list(&svc, "custom-box-example").await), ["default"]);

    svc.remove_key(json!({ "provider": "custom-box-example" }))
        .await
        .unwrap();
    assert_eq!(available(&svc, "custom-box-example").await, Value::Null);
}

#[tokio::test]
async fn choices_list_the_providers_with_several_accounts() {
    let svc = service().await;
    for (provider, label) in [
        ("deepseek", "A"),
        ("deepseek", "B"),
        ("groq", "Only"),
        ("mistral", "A"),
        ("mistral", "B"),
    ] {
        svc.accounts_save(json!({
            "provider": provider, "label": label, "apiKey": format!("sk-{provider}-{label}-00001"),
        }))
        .await
        .unwrap();
    }
    svc.remove_key(json!({ "provider": "mistral" }))
        .await
        .unwrap();

    let id = svc
        .accounts
        .store()
        .view()
        .find("deepseek", "a")
        .unwrap()
        .account
        .id
        .clone();
    let now = time::OffsetDateTime::now_utc();
    restore_account_limits(vec![AccountLimit {
        account_id: id.clone(),
        kind: AccountLimitKind::Quota5h,
        until: now + time::Duration::hours(1),
        reset_known: true,
        reported_at: now,
        message: "limit reached for sk-deepseek-A-00001".into(),
    }]);

    let choices = svc.accounts_choices().await.unwrap();
    let deepseek = &choices["providers"]["deepseek"];
    assert_eq!(deepseek["automatic"], "rotate");
    assert_eq!(deepseek["accounts"][0]["id"], id);
    assert_eq!(deepseek["accounts"][0]["status"], "limited");
    let limit = &deepseek["accounts"][0]["limits"][0];
    assert_eq!(limit["kind"], "quota_5h");
    assert_eq!(limit["resetKnown"], true);
    assert_eq!(limit["message"], "limit reached for [REDACTED]");
    assert_eq!(deepseek["accounts"][1]["status"], "ready");
    assert!(choices["providers"].get("groq").is_none());
    assert!(choices["providers"].get("mistral").is_none());
}

#[tokio::test]
async fn an_account_turned_off_is_kept_and_not_called() {
    let svc = service().await;
    svc.accounts_save(json!({ "provider": "deepseek", "apiKey": "sk-off-000000000001" }))
        .await
        .unwrap();
    svc.accounts_save(json!({ "provider": "deepseek", "id": "default", "enabled": false }))
        .await
        .unwrap();
    let listed = list(&svc, "deepseek").await;
    assert_eq!(listed["accounts"][0]["enabled"], false);
    assert_eq!(listed["accounts"][0]["status"], "disabled");
    // Still shown, or nobody could turn it on again.
    assert_eq!(available(&svc, "deepseek").await["configured"], true);
    assert!(svc.accounts.store().view().automatic("deepseek").is_empty());
}

#[derive(Default)]
struct Recorder(Mutex<Vec<String>>);

#[async_trait::async_trait]
impl SetupBroadcaster for Recorder {
    async fn broadcast(&self, topic: &str, payload: Value) {
        assert_eq!(payload, json!({}));
        self.0.lock().unwrap().push(topic.to_string());
    }
}

#[tokio::test]
async fn clients_are_told_about_each_change() {
    let svc = service().await;
    let recorder = Arc::new(Recorder::default());
    svc.set_broadcaster(Arc::clone(&recorder) as Arc<dyn SetupBroadcaster>);
    svc.accounts_save(json!({ "provider": "deepseek", "apiKey": "sk-told-00000000001" }))
        .await
        .unwrap();
    svc.accounts_automatic(json!({ "provider": "deepseek", "automatic": "first" }))
        .await
        .unwrap();
    svc.accounts_remove(json!({ "provider": "deepseek", "id": "default" }))
        .await
        .unwrap();
    assert_eq!(*recorder.0.lock().unwrap(), [
        "providers.accounts.changed",
        "providers.accounts.changed",
        "providers.accounts.changed",
    ]);
}

#[tokio::test]
async fn backups_of_the_old_files_are_listed_and_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let svc = {
        let accounts = crate::test_support::start(
            &crate::test_support::pool().await,
            dir.path(),
            None,
            false,
            sources(ProvidersConfig::default(), &[]),
        )
        .await;
        LiveProviderSetupService::new(accounts, None)
    };
    let backup = dir.path().join("provider_keys.json.pre-accounts.bak");
    let current = dir.path().join("provider_keys.json");
    for path in [&backup, &current] {
        std::fs::write(path, r#"{"openai":"sk-in-a-backup"}"#).unwrap();
    }
    let listed = svc.accounts_backups().await.unwrap();
    assert_eq!(listed["paths"], json!([backup]));
    assert_eq!(listed["pendingImport"], Value::Null);
    let deleted = svc.accounts_delete_backups().await.unwrap();
    assert_eq!(deleted, json!({ "ok": true, "deleted": 1 }));
    assert!(!backup.exists() && current.exists());
}

#[tokio::test]
async fn several_file_accounts_reach_the_registry_configuration() {
    let account = |id: &str, key: &str| ProviderAccount {
        id: id.into(),
        api_key: Some(SecretString::from(key.to_string())),
        ..ProviderAccount::default()
    };
    let accounts = vec![account("one", "sk-one"), account("two", "sk-two")];
    let svc = service_from(
        sources(
            file(vec![("novita", ProviderEntry {
                accounts,
                ..ProviderEntry::default()
            })]),
            &[],
        ),
        None,
    )
    .await;
    let config = svc.accounts.config();
    assert!(config.accounts_resolved);
    let keys: Vec<&str> = config
        .get("novita")
        .unwrap()
        .accounts
        .iter()
        .take(2)
        .filter_map(|account| account.api_key.as_ref())
        .map(|key| key.expose_secret())
        .collect();
    assert_eq!(keys, ["sk-one", "sk-two"]);
}

/// Accounts of `provider` in the UI, in order, with their ids.
async fn add_accounts(
    svc: &LiveProviderSetupService,
    provider: &str,
    slugs: &[&str],
) -> Vec<String> {
    let mut ids = Vec::new();
    for slug in slugs {
        let saved = svc
            .accounts_save(json!({
                "provider": provider, "label": slug, "apiKey": format!("sk-{provider}-{slug}"),
            }))
            .await
            .unwrap();
        ids.push(saved["account"]["id"].as_str().unwrap().to_string());
    }
    ids
}

fn limit_account(account_id: &str) {
    let now = time::OffsetDateTime::now_utc();
    restore_account_limits(vec![AccountLimit {
        account_id: account_id.to_string(),
        kind: AccountLimitKind::RateLimit,
        until: now + time::Duration::hours(1),
        reset_known: true,
        reported_at: now,
        message: "slow down".into(),
    }]);
}

async fn in_use(svc: &LiveProviderSetupService, provider: &str) -> (String, String) {
    let account = available(svc, provider).await["account"].clone();
    let text = |name: &str| account[name].as_str().unwrap().to_string();
    (text("label"), text("status"))
}

fn shown(label: &str, status: &str) -> (String, String) {
    (label.to_string(), status.to_string())
}

#[tokio::test]
async fn the_account_shown_is_the_one_that_answers_now() {
    let svc = service().await;
    let ids = add_accounts(&svc, "deepseek", &["a", "b", "spare"]).await;
    let change = |id: &str, name: &str, value: bool| {
        svc.accounts_save(json!({ "provider": "deepseek", "id": id, name: value }))
    };
    change("spare", "standby", true).await.unwrap();
    assert_eq!(in_use(&svc, "deepseek").await, shown("a", "ready"));

    limit_account(&ids[0]);
    assert_eq!(in_use(&svc, "deepseek").await, shown("b", "ready"));
    limit_account(&ids[1]);
    assert_eq!(
        in_use(&svc, "deepseek").await,
        shown("a", "limited"),
        "a limit does not wake a standby account"
    );

    change("a", "enabled", false).await.unwrap();
    assert_eq!(in_use(&svc, "deepseek").await, shown("b", "limited"));
    change("b", "enabled", false).await.unwrap();
    assert_eq!(in_use(&svc, "deepseek").await, shown("spare", "ready"));
    change("spare", "enabled", false).await.unwrap();
    assert_eq!(in_use(&svc, "deepseek").await, shown("a", "disabled"));
}

#[tokio::test]
async fn with_first_the_account_shown_stays_when_limited() {
    let svc = service().await;
    let ids = add_accounts(&svc, "groq", &["a", "b"]).await;
    svc.accounts_automatic(json!({ "provider": "groq", "automatic": "first" }))
        .await
        .unwrap();
    limit_account(&ids[0]);
    assert_eq!(in_use(&svc, "groq").await, shown("a", "limited"));
    svc.accounts_save(json!({ "provider": "groq", "id": "a", "enabled": false }))
        .await
        .unwrap();
    assert_eq!(in_use(&svc, "groq").await, shown("b", "ready"));
}

/// The fields of `crates/web/ui/src/types/account.ts`.
#[tokio::test]
async fn payloads_have_the_fields_the_ui_reads() {
    fn keys(value: &Value) -> Vec<&str> {
        let mut keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        keys
    }
    let svc = service().await;
    let ids = add_accounts(&svc, "cerebras", &["a", "b"]).await;
    limit_account(&ids[0]);

    let listed = list(&svc, "cerebras").await;
    assert_eq!(keys(&listed), [
        "accounts",
        "apiKeys",
        "automatic",
        "automaticReadOnly",
        "logins",
        "provider",
    ]);
    assert_eq!(keys(&listed["accounts"][0]), [
        "credential",
        "enabled",
        "endpoint",
        "id",
        "keyHint",
        "label",
        "limits",
        "login",
        "origin",
        "protection",
        "readOnly",
        "reference",
        "slug",
        "standby",
        "status",
    ]);
    assert_eq!(keys(&listed["accounts"][0]["limits"][0]), [
        "kind",
        "message",
        "resetKnown",
        "until",
    ]);
    assert_eq!(listed["accounts"][0]["limits"][0]["kind"], "rate_limit");
    let choices = svc.accounts_choices().await.unwrap();
    assert_eq!(keys(&choices["providers"]["cerebras"]), [
        "accounts",
        "automatic"
    ]);
    assert_eq!(keys(&choices["providers"]["cerebras"]["accounts"][0]), [
        "id", "label", "limits", "slug", "status",
    ]);
    svc.accounts_automatic(json!({ "provider": "cerebras", "automatic": "first" }))
        .await
        .unwrap();
    assert_eq!(keys(&available(&svc, "cerebras").await["account"]), [
        "keyHint",
        "label",
        "login",
        "origin",
        "protection",
        "reason",
        "status",
    ]);
}

#[tokio::test]
async fn a_limited_account_is_tried_again_when_its_limit_is_cleared() {
    let svc = service().await;
    svc.accounts_save(json!({
        "provider": "deepseek", "label": "Retry", "apiKey": "sk-deepseek-retry-00001",
    }))
    .await
    .unwrap();
    let id = svc
        .accounts
        .store()
        .view()
        .find("deepseek", "retry")
        .unwrap()
        .account
        .id
        .clone();
    let now = time::OffsetDateTime::now_utc();
    restore_account_limits(vec![AccountLimit {
        account_id: id.clone(),
        kind: AccountLimitKind::QuotaWeekly,
        until: now + time::Duration::days(2),
        reset_known: true,
        reported_at: now,
        message: "weekly limit".into(),
    }]);
    let status = |listed: Value| listed["accounts"][0]["status"].clone();
    assert_eq!(status(list(&svc, "deepseek").await), "limited");

    let cleared = svc
        .accounts_clear_limits(json!({ "provider": "deepseek", "id": "retry" }))
        .await
        .unwrap();
    assert_eq!(cleared["account"], id);
    assert_eq!(status(list(&svc, "deepseek").await), "ready");

    for params in [
        json!({ "provider": "deepseek" }),
        json!({ "provider": "deepseek", "id": "nobody" }),
    ] {
        assert!(svc.accounts_clear_limits(params).await.is_err());
    }
}
