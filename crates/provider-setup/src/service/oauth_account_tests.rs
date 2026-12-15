#![allow(clippy::unwrap_used, clippy::expect_used)]

//! Several OAuth logins of one provider through the setup service.

use {
    super::{LiveProviderSetupService, support::PendingAccount},
    crate::KeyStore,
    antre_config::schema::ProvidersConfig,
    antre_oauth::{OAuthTokens, TokenKey, TokenStore},
    antre_providers::ProviderRegistry,
    antre_service_traits::ProviderSetupService,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    secrecy::{ExposeSecret, SecretString},
    std::sync::Arc,
    tokio::sync::RwLock,
};

fn service() -> (tempfile::TempDir, LiveProviderSetupService) {
    let registry = Arc::new(RwLock::new(ProviderRegistry::empty()));
    let mut svc = LiveProviderSetupService::new(registry, ProvidersConfig::default(), None);
    let dir = tempfile::tempdir().unwrap();
    svc.key_store = KeyStore::with_path(dir.path().join("provider_keys.json"));
    svc.token_store = TokenStore::with_path(dir.path().join("oauth_tokens.json"));
    (dir, svc)
}

fn tokens(access: &str, email: Option<&str>) -> OAuthTokens {
    let id_token = email.map(|email| {
        let claims = serde_json::json!({ "email": email }).to_string();
        SecretString::from(format!("e30.{}.sig", URL_SAFE_NO_PAD.encode(claims)))
    });
    OAuthTokens {
        access_token: SecretString::from(access.to_string()),
        refresh_token: None,
        id_token,
        account_id: None,
        expires_at: None,
    }
}

fn listed(result: &serde_json::Value) -> Vec<(String, Option<String>, bool)> {
    result["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| {
            (
                a["id"].as_str().unwrap().to_string(),
                a["login"].as_str().map(str::to_string),
                a["loggedIn"].as_bool().unwrap(),
            )
        })
        .collect()
}

#[tokio::test]
async fn a_new_account_gets_an_id_of_its_own() {
    let (_dir, svc) = service();
    svc.token_store
        .save("openai-codex", &tokens("legacy", None))
        .unwrap();

    let none = svc
        .requested_account("openai-codex", &serde_json::json!({}))
        .await
        .unwrap();
    assert!(none.is_none(), "no account parameter logs the default in");

    let new = svc
        .requested_account(
            "openai-codex",
            &serde_json::json!({ "newAccount": true, "label": "Work" }),
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(new.id, "work");
    assert_eq!(new.label.as_deref(), Some("Work"));

    let again = svc
        .requested_account("openai-codex", &serde_json::json!({ "account": "default" }))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(again.id, "default");
    assert!(again.label.is_none());

    // Logging in again only targets a listed login.
    assert!(
        svc.requested_account("openai-codex", &serde_json::json!({ "account": "work" }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_finished_login_is_stored_under_its_account_and_listed() {
    let (_dir, svc) = service();
    svc.token_store
        .save("openai-codex", &tokens("legacy", Some("ada@example.com")))
        .unwrap();

    let before = svc
        .accounts_list(serde_json::json!({ "provider": "openai-codex" }))
        .await
        .unwrap();
    assert_eq!(before["logins"], true);
    assert_eq!(before["apiKeys"], false);
    assert_eq!(listed(&before), vec![(
        "default".to_string(),
        Some("ada@example.com".to_string()),
        true
    )]);

    let account = PendingAccount {
        id: "work".into(),
        label: Some("Work".into()),
    };
    svc.login_sink()
        .finish(
            "openai-codex",
            Some(&account),
            tokens("work-token", Some("bob@example.com")),
            &reqwest::Client::new(),
        )
        .await
        .unwrap();

    let work = TokenKey::new("openai-codex", Some("work"));
    let saved = svc.token_store.load(&work.storage_key()).unwrap();
    assert_eq!(saved.access_token.expose_secret(), "work-token");
    assert_eq!(
        svc.token_store
            .load("openai-codex")
            .unwrap()
            .access_token
            .expose_secret(),
        "legacy"
    );

    let after = svc
        .accounts_list(serde_json::json!({ "provider": "openai-codex" }))
        .await
        .unwrap();
    assert_eq!(listed(&after), vec![
        (
            "default".to_string(),
            Some("ada@example.com".to_string()),
            true
        ),
        (
            "work".to_string(),
            Some("bob@example.com".to_string()),
            true
        ),
    ]);
    assert_eq!(after["accounts"][1]["label"], "Work");
    assert_eq!(after["accounts"][1]["oauth"], true);
    assert!(after["accounts"][1]["keyHint"].is_null());
}

#[tokio::test]
async fn removing_a_login_deletes_its_tokens_only() {
    let (_dir, svc) = service();
    svc.token_store
        .save("openai-codex", &tokens("legacy", None))
        .unwrap();
    svc.login_sink()
        .finish(
            "openai-codex",
            Some(&PendingAccount {
                id: "work".into(),
                label: None,
            }),
            tokens("work-token", None),
            &reqwest::Client::new(),
        )
        .await
        .unwrap();

    svc.accounts_remove(serde_json::json!({ "provider": "openai-codex", "id": "work" }))
        .await
        .unwrap();
    assert_eq!(svc.token_store.accounts("openai-codex"), vec!["default"]);
    let ids: Vec<String> = svc
        .key_store
        .accounts("openai-codex")
        .into_iter()
        .map(|a| a.id)
        .collect();
    assert_eq!(ids, vec!["default"]);

    // The default login alone, never written into the list, can go too.
    let (_dir2, legacy) = service();
    legacy
        .token_store
        .save("github-copilot", &tokens("gho", None))
        .unwrap();
    legacy
        .accounts_remove(serde_json::json!({ "provider": "github-copilot", "id": "default" }))
        .await
        .unwrap();
    assert!(legacy.token_store.accounts("github-copilot").is_empty());
    assert!(
        legacy
            .accounts_remove(serde_json::json!({ "provider": "github-copilot", "id": "nope" }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn an_oauth_only_provider_adds_accounts_by_logging_in() {
    let (_dir, svc) = service();
    let error = svc
        .accounts_save(serde_json::json!({
            "provider": "openai-codex",
            "label": "Work",
            "apiKey": "sk-nope",
        }))
        .await
        .unwrap_err();
    assert!(error.to_string().contains("log in"), "{error}");
}

#[tokio::test]
async fn status_reports_one_account() {
    let (_dir, svc) = service();
    svc.token_store
        .save("kimi-code#work", &tokens("w", None))
        .unwrap();
    let status = |account: &str| {
        svc.oauth_status(serde_json::json!({ "provider": "kimi-code", "account": account }))
    };
    assert_eq!(status("work").await.unwrap()["authenticated"], true);
    assert_eq!(status("perso").await.unwrap()["authenticated"], false);
}

#[tokio::test]
async fn status_reports_how_a_flow_ended_once() {
    use super::support::LoginOutcome;
    let (_dir, svc) = service();
    {
        let mut outcomes = svc.login_outcomes.write().await;
        outcomes.insert("state-ok".into(), LoginOutcome::Done);
        outcomes.insert(
            "state-bad".into(),
            LoginOutcome::Failed("invalid_grant".into()),
        );
    }
    let status = |flow: &str| {
        svc.oauth_status(serde_json::json!({ "provider": "openai-codex", "flow": flow }))
    };

    let ok = status("state-ok").await.unwrap();
    assert_eq!(ok["done"], true);
    assert_eq!(ok["authenticated"], true);
    let bad = status("state-bad").await.unwrap();
    assert_eq!(bad["done"], true);
    assert_eq!(bad["authenticated"], false);
    assert_eq!(bad["error"], "invalid_grant");

    let pending = status("state-ok").await.unwrap();
    assert_eq!(pending["done"], false, "an outcome is read once");
}
