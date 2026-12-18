//! OAuth logins from the account store to the calls, as the gateway wires
//! them. The store is process-wide, so this file holds a single test.

#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(feature = "provider-kimi-code")]

use std::collections::HashMap;

use {
    antre_accounts::{AccountStore, LoginRecord},
    antre_agents::{model::ChatMessage, provider_error::ProviderFailure},
    antre_config::schema::{ProviderEntry, ProvidersConfig},
    antre_oauth::OAuthTokens,
    antre_providers::{ProviderRegistry, set_account_store},
    secrecy::SecretString,
};

async fn store() -> AccountStore {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .in_memory(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    antre_vault::run_migrations(&pool).await.unwrap();
    AccountStore::open(pool, None, false).await.unwrap()
}

#[tokio::test]
async fn stored_logins_answer_under_their_account() {
    let mut server = mockito::Server::new_async().await;
    server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer token-one")
        .with_status(429)
        .with_header("retry-after", "120")
        .with_body(r#"{"error":{"message":"rate limited","type":"rate_limit_error"}}"#)
        .create_async()
        .await;
    server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer token-two")
        .with_header("content-type", "application/json")
        .with_body(r#"{"choices":[{"message":{"role":"assistant","content":"two"}}]}"#)
        .create_async()
        .await;

    let store = store().await;
    let mut ids = Vec::new();
    for name in ["one", "two"] {
        let record = LoginRecord {
            label: Some(format!("Login {name}")),
            login: Some(format!("{name}@example.com")),
            ..LoginRecord::default()
        };
        let tokens = OAuthTokens {
            access_token: SecretString::from(format!("token-{name}")),
            refresh_token: None,
            id_token: None,
            account_id: None,
            expires_at: None,
        };
        let account = store
            .record_login("kimi-code", record, &tokens)
            .await
            .unwrap();
        ids.push(account.id);
    }
    let base = ProvidersConfig {
        offered: vec!["kimi-code".into()],
        providers: HashMap::from([("kimi-code".to_string(), ProviderEntry {
            base_url: Some(server.url()),
            models: vec!["k3.1-pro".into()],
            fetch_models: false,
            ..ProviderEntry::default()
        })]),
        ..ProvidersConfig::default()
    };
    let config = store.view().providers_config(&base);
    set_account_store(store);
    let env = HashMap::from([("KIMI_API_KEY".to_string(), "sk-env".to_string())]);
    let registry =
        ProviderRegistry::from_config_with_static_catalogs(&config, &env, HashMap::new());

    let model = "kimi-code::k3.1-pro";
    let hello = [ChatMessage::user("hi")];
    let automatic = registry.get(model).unwrap();
    let reply = automatic.complete(&hello, &[]).await.unwrap();
    assert_eq!(reply.text.as_deref(), Some("two"));

    let pinned = registry.get_with_account(model, Some(&ids[0])).unwrap();
    let error = pinned.complete(&hello, &[]).await.unwrap_err();
    let account = ProviderFailure::find(&error)
        .unwrap()
        .account
        .clone()
        .unwrap();
    assert_eq!(
        (account.id, account.label),
        (ids[0].clone(), "Login one".to_string())
    );
}
