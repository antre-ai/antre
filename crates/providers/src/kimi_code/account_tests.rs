//! Several Kimi Code OAuth logins: each refreshes its own tokens and a pool
//! over them rotates like API-key accounts.

use std::sync::Arc;

use {
    antre_agents::{
        model::{AccountRef, ChatMessage, LlmProvider, StreamEvent},
        provider_accounts::{AccountPool, PoolAccount, account_limits_of},
        provider_error::{ProviderError, ProviderFailure, QuotaWindow},
    },
    antre_oauth::{OAuthTokens, TokenKey, TokenStore},
    futures::StreamExt,
    mockito::Matcher,
    secrecy::{ExposeSecret, SecretString},
};

use {super::KimiCodeProvider, crate::account_logins::tests::logins};

fn tokens(access: &str, refresh: &str, expires_at: u64) -> OAuthTokens {
    OAuthTokens {
        access_token: SecretString::from(access.to_string()),
        refresh_token: Some(SecretString::from(refresh.to_string())),
        id_token: None,
        account_id: None,
        expires_at: Some(expires_at),
    }
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn completion_body() -> String {
    serde_json::json!({
        "choices": [{ "message": { "role": "assistant", "content": "ok" } }],
        "usage": { "prompt_tokens": 1, "completion_tokens": 1 }
    })
    .to_string()
}

fn store_with(dir: &tempfile::TempDir, logins: &[(Option<&str>, OAuthTokens)]) -> TokenStore {
    let store = TokenStore::with_path(dir.path().join("oauth_tokens.json"));
    for (account, tokens) in logins {
        let key = TokenKey::new("kimi-code", *account);
        store.save(&key.storage_key(), tokens).unwrap();
    }
    store
}

fn access_token(store: &TokenStore, account: Option<&str>) -> String {
    store
        .load(&TokenKey::new("kimi-code", account).storage_key())
        .unwrap()
        .access_token
        .expose_secret()
        .to_string()
}

#[tokio::test]
async fn an_expired_account_refreshes_only_its_own_tokens() {
    let mut server = mockito::Server::new_async().await;
    let refresh = server
        .mock("POST", "/token")
        .match_body(Matcher::UrlEncoded(
            "refresh_token".into(),
            "rt-work".into(),
        ))
        .with_header("content-type", "application/json")
        .with_body(r#"{"access_token":"work-new","refresh_token":"rt-work-2","expires_in":3600}"#)
        .expect(1)
        .create_async()
        .await;
    let chat = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer work-new")
        .with_header("content-type", "application/json")
        .with_body(completion_body())
        .expect(1)
        .create_async()
        .await;

    let dir = tempfile::tempdir().unwrap();
    let store = store_with(&dir, &[
        (None, tokens("default-live", "rt-default", now() + 7200)),
        (Some("work"), tokens("work-old", "rt-work", now() - 10)),
    ]);
    let provider = KimiCodeProvider::for_test(
        "kimi-k3",
        store.clone(),
        Some("work"),
        &server.url(),
        &format!("{}/token", server.url()),
    );

    provider
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap();

    refresh.assert_async().await;
    chat.assert_async().await;
    assert_eq!(access_token(&store, Some("work")), "work-new");
    assert_eq!(access_token(&store, None), "default-live");
}

#[tokio::test]
async fn a_missing_login_names_its_account() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(&dir, &[(None, tokens("a", "r", now() + 7200))]);
    let provider =
        KimiCodeProvider::for_test("kimi-k3", store, Some("gone"), "http://127.0.0.1:9", "");
    let error = provider
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("account gone"), "{error}");
}

#[tokio::test]
async fn a_quota_refusal_reports_the_reset_of_the_plan() {
    let mut server = mockito::Server::new_async().await;
    let base_url = format!("{}/quota-refusal", server.url());
    let refused = server
        .mock("POST", "/quota-refusal/chat/completions")
        .with_status(429)
        .with_header("retry-after", "30")
        .with_body(crate::kimi_usage::tests::FIVE_HOUR_REFUSAL)
        .expect(2)
        .create_async()
        .await;
    let (at, body) = crate::kimi_usage::tests::used_up_for_two_hours();
    let usages = server
        .mock("GET", "/quota-refusal/usages")
        .match_header("authorization", "Bearer token-usage")
        .match_header("x-msh-platform", Matcher::Any)
        .with_body(body)
        .expect(1)
        .create_async()
        .await;
    crate::kimi_usage::tests::allow_mock(&base_url);
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(&dir, &[(None, tokens("token-usage", "r", now() + 7200))]);
    let provider = KimiCodeProvider::for_test("kimi-k3", store, None, &base_url, "");

    let expected = ProviderError::QuotaExhausted {
        resets_at: Some(at),
        window: QuotaWindow::Rolling5h,
    };
    let error = provider
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap_err();
    assert_eq!(ProviderFailure::find(&error).unwrap().error, expected);
    let events: Vec<StreamEvent> = provider
        .stream(vec![ChatMessage::user("hi")])
        .collect()
        .await;
    assert!(
        matches!(events.last(), Some(StreamEvent::Failure(failure)) if failure.error == expected),
        "{events:?}"
    );
    refused.assert_async().await;
    usages.assert_async().await;
}

#[tokio::test]
async fn a_pool_of_oauth_logins_moves_past_a_rate_limited_one() {
    let mut server = mockito::Server::new_async().await;
    let limited = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer token-a")
        .with_status(429)
        .with_body(r#"{"error":{"message":"rate limited","type":"rate_limit_error"}}"#)
        .expect(1)
        .create_async()
        .await;
    let served = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer token-b")
        .with_header("content-type", "application/json")
        .with_body(completion_body())
        .expect(2)
        .create_async()
        .await;

    let dir = tempfile::tempdir().unwrap();
    let store = store_with(&dir, &[
        (None, tokens("token-a", "r-a", now() + 7200)),
        (Some("work"), tokens("token-b", "r-b", now() + 7200)),
    ]);
    let login = |account: Option<&str>| -> Arc<dyn LlmProvider> {
        Arc::new(KimiCodeProvider::for_test(
            "kimi-k3",
            store.clone(),
            account,
            &server.url(),
            "",
        ))
    };
    // Limits are process-wide per account id: these are only used here.
    let account = |slug: &str| AccountRef {
        id: format!("acc_kimi-pool-{slug}"),
        slug: slug.into(),
        label: slug.into(),
    };
    let pool = AccountPool::new("kimi-code", vec![
        PoolAccount {
            account: account("default"),
            provider: login(None),
        },
        PoolAccount {
            account: account("work"),
            provider: login(Some("work")),
        },
    ])
    .unwrap();

    let reply = pool
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap();
    assert_eq!(reply.text.as_deref(), Some("ok"));
    let limits = account_limits_of("acc_kimi-pool-default");
    assert_eq!(limits.len(), 1, "the first login is blocked");
    assert!(account_limits_of("acc_kimi-pool-work").is_empty());

    // The blocked login is skipped until its limit ends.
    pool.complete(&[ChatMessage::user("again")], &[])
        .await
        .unwrap();
    limited.assert_async().await;
    served.assert_async().await;
}

#[tokio::test]
async fn an_account_renews_its_login_in_the_account_store() {
    let mut server = mockito::Server::new_async().await;
    let refresh = server
        .mock("POST", "/token")
        .match_body(Matcher::UrlEncoded(
            "refresh_token".into(),
            "refresh-old".into(),
        ))
        .with_header("content-type", "application/json")
        .with_body(r#"{"access_token":"new","refresh_token":"refresh-new","expires_in":3600}"#)
        .expect(1)
        .create_async()
        .await;
    let chat = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer new")
        .with_header("content-type", "application/json")
        .with_body(completion_body())
        .expect(2)
        .create_async()
        .await;
    let (store, ids) = logins("kimi-code", &[
        ("one", "untouched", Some(now() + 7200)),
        ("two", "old", Some(now() - 10)),
    ])
    .await;
    let mut provider = KimiCodeProvider::new("kimi-k3".into())
        .with_oauth_account(Some(&ids[1]))
        .with_account_store(store.clone())
        .with_base_url(server.url());
    if let super::AuthMode::Login { refresh_url, .. } = &mut provider.auth_mode {
        *refresh_url = format!("{}/token", server.url());
    }
    for _ in 0..2 {
        provider
            .complete(&[ChatMessage::user("hi")], &[])
            .await
            .unwrap();
    }
    refresh.assert_async().await;
    chat.assert_async().await;
    let stored = |id: &str| {
        let (tokens, _) = store.view().login_tokens(id).unwrap();
        tokens.access_token.expose_secret().to_string()
    };
    assert_eq!([stored(&ids[0]), stored(&ids[1])], ["untouched", "new"]);
}

#[tokio::test]
async fn a_refused_refresh_is_an_auth_failure() {
    let mut server = mockito::Server::new_async().await;
    server
        .mock("POST", "/token")
        .with_status(400)
        .with_body(r#"{"error":"invalid_grant"}"#)
        .create_async()
        .await;
    let (store, ids) = logins("kimi-code", &[("one", "old", Some(now() - 10))]).await;
    let mut provider = KimiCodeProvider::new("kimi-k3".into())
        .with_oauth_account(Some(&ids[0]))
        .with_account_store(store);
    if let super::AuthMode::Login { refresh_url, .. } = &mut provider.auth_mode {
        *refresh_url = format!("{}/token", server.url());
    }
    let events: Vec<StreamEvent> = provider
        .stream(vec![ChatMessage::user("hi")])
        .collect()
        .await;
    assert!(
        matches!(events.last(), Some(StreamEvent::Failure(failure)) if failure.error == ProviderError::Auth),
        "{events:?}"
    );
}
