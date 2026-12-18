#![allow(clippy::unwrap_used, clippy::expect_used)]

//! Several OAuth logins of one provider through the setup service.

use {
    super::{
        LiveProviderSetupService,
        support::{LoginOutcome, PendingAccount},
        tests::service,
    },
    antre_oauth::OAuthTokens,
    antre_service_traits::ProviderSetupService,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    secrecy::{ExposeSecret, SecretString},
};

const PROVIDER: &str = "openai-codex";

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

/// Finish a login; returns the account's id.
async fn log_in(
    svc: &LiveProviderSetupService,
    account: PendingAccount,
    tokens: OAuthTokens,
) -> String {
    svc.login_sink()
        .finish(PROVIDER, &account, tokens, &reqwest::Client::new())
        .await
        .unwrap()
}

fn labelled(label: &str) -> PendingAccount {
    PendingAccount {
        id: None,
        label: Some(label.into()),
    }
}

async fn list(svc: &LiveProviderSetupService) -> serde_json::Value {
    svc.accounts_list(serde_json::json!({ "provider": PROVIDER }))
        .await
        .unwrap()
}

fn access_token(svc: &LiveProviderSetupService, id: &str) -> Option<String> {
    let (tokens, _) = svc.accounts.store().view().login_tokens(id)?;
    Some(tokens.access_token.expose_secret().to_string())
}

#[tokio::test]
async fn a_start_request_names_the_account_to_log_in() {
    let svc = service().await;
    let requested = |params: serde_json::Value| svc.requested_account(PROVIDER, &params);

    let first = requested(serde_json::json!({})).unwrap();
    assert_eq!(first, Some(PendingAccount::default()));

    let id = log_in(&svc, PendingAccount::default(), tokens("first", None)).await;
    let already = requested(serde_json::json!({})).unwrap();
    assert!(already.is_none(), "a provider with a login needs no other");

    let new = requested(serde_json::json!({ "newAccount": true, "label": "Work" })).unwrap();
    assert_eq!(new, Some(labelled("Work")));
    for reference in [id.as_str(), "default"] {
        let again = requested(serde_json::json!({ "account": reference })).unwrap();
        assert_eq!(again.unwrap().id.as_deref(), Some(id.as_str()));
    }
    // Logging in again only targets a listed login.
    assert!(requested(serde_json::json!({ "account": "work" })).is_err());

    // A login that lost its tokens is the one logged in again.
    svc.accounts.store().log_out(&id).await.unwrap();
    let lost = requested(serde_json::json!({})).unwrap().unwrap();
    assert_eq!(lost.id, Some(id));
}

#[tokio::test]
async fn finished_logins_are_listed_with_who_they_belong_to() {
    let svc = service().await;
    let first = log_in(
        &svc,
        PendingAccount::default(),
        tokens("ada-token", Some("ada@example.com")),
    )
    .await;
    let work = log_in(
        &svc,
        labelled("Work"),
        tokens("bob-token", Some("bob@example.com")),
    )
    .await;

    let listed = list(&svc).await;
    assert_eq!(listed["logins"], true);
    assert_eq!(listed["apiKeys"], false);
    let accounts = listed["accounts"].as_array().unwrap();
    assert_eq!(accounts.len(), 2);
    assert_eq!(accounts[0]["id"], first);
    assert_eq!(accounts[0]["login"], "ada@example.com");
    assert_eq!(accounts[1]["id"], work);
    assert_eq!(accounts[1]["slug"], "work");
    assert_eq!(accounts[1]["label"], "Work");
    assert_eq!(accounts[1]["login"], "bob@example.com");
    assert_eq!(accounts[1]["credential"], "oauth");
    assert_eq!(accounts[1]["status"], "ready");
    assert!(accounts[1]["keyHint"].is_null());
    assert!(!listed.to_string().contains("-token"));

    let again = PendingAccount {
        id: Some(work.clone()),
        label: None,
    };
    assert_eq!(
        log_in(&svc, again, tokens("bob-newer", None)).await,
        work,
        "the same account is logged in again"
    );
    assert_eq!(access_token(&svc, &work).as_deref(), Some("bob-newer"));
    assert_eq!(access_token(&svc, &first).as_deref(), Some("ada-token"));
    assert_eq!(list(&svc).await["accounts"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn removing_a_login_deletes_its_tokens_only() {
    let svc = service().await;
    let first = log_in(&svc, PendingAccount::default(), tokens("first", None)).await;
    let work = log_in(&svc, labelled("Work"), tokens("work", None)).await;
    let remove =
        |id: &str| svc.accounts_remove(serde_json::json!({ "provider": PROVIDER, "id": id }));

    remove("work").await.unwrap();
    assert!(access_token(&svc, &work).is_none());
    assert!(access_token(&svc, &first).is_some());
    assert!(remove("work").await.is_err());
    remove(&first).await.unwrap();
    assert!(list(&svc).await["accounts"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn a_login_imported_twice_is_one_account() {
    let svc = service().await;
    for access in ["old", "new"] {
        svc.import_login(
            PROVIDER,
            "Codex CLI",
            &tokens(access, Some("ada@example.com")),
        )
        .await
        .unwrap();
    }
    let listed = list(&svc).await;
    assert_eq!(listed["accounts"].as_array().unwrap().len(), 1);
    assert_eq!(listed["accounts"][0]["label"], "Codex CLI");
    let id = listed["accounts"][0]["id"].as_str().unwrap();
    assert_eq!(access_token(&svc, id).as_deref(), Some("new"));
}

#[tokio::test]
async fn an_oauth_only_provider_adds_accounts_by_logging_in() {
    let svc = service().await;
    let error = svc
        .accounts_save(serde_json::json!({
            "provider": PROVIDER,
            "label": "Work",
            "apiKey": "sk-nope",
        }))
        .await
        .unwrap_err();
    assert!(error.to_string().contains("log in"), "{error}");
    assert!(!error.to_string().contains("sk-nope"));
}

#[tokio::test]
async fn status_reports_one_account() {
    let svc = service().await;
    let id = log_in(&svc, labelled("Work"), tokens("w", None)).await;
    let status = |account: &str| {
        svc.oauth_status(serde_json::json!({ "provider": PROVIDER, "account": account }))
    };
    assert_eq!(status("work").await.unwrap()["authenticated"], true);
    assert_eq!(status(&id).await.unwrap()["authenticated"], true);
    assert_eq!(status("perso").await.unwrap()["authenticated"], false);
}

#[tokio::test]
async fn status_reports_how_a_flow_ended_once() {
    let svc = service().await;
    {
        let mut outcomes = svc.login_outcomes.write().await;
        outcomes.insert("state-ok".into(), LoginOutcome::Done("acc_1".into()));
        outcomes.insert(
            "state-bad".into(),
            LoginOutcome::Failed("invalid_grant".into()),
        );
    }
    let status =
        |flow: &str| svc.oauth_status(serde_json::json!({ "provider": PROVIDER, "flow": flow }));

    let ok = status("state-ok").await.unwrap();
    assert_eq!(ok["done"], true);
    assert_eq!(ok["authenticated"], true);
    assert_eq!(ok["account"], "acc_1");
    let bad = status("state-bad").await.unwrap();
    assert_eq!(bad["done"], true);
    assert_eq!(bad["authenticated"], false);
    assert_eq!(bad["error"], "invalid_grant");

    let pending = status("state-ok").await.unwrap();
    assert_eq!(pending["done"], false, "an outcome is read once");
}
