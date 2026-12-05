//! Calls move to the next account of a provider on a rate limit, through
//! the real registration and HTTP code.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use {
    antre_agents::{
        model::{ChatMessage, StreamEvent},
        provider_accounts::{AccountLimitReason, account_limit},
    },
    antre_config::schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    antre_providers::ProviderRegistry,
    futures::StreamExt,
    secrecy::SecretString,
};

fn account(id: &str, key: &str) -> ProviderAccount {
    ProviderAccount {
        id: id.into(),
        label: None,
        api_key: Some(SecretString::from(key.to_string())),
        ..Default::default()
    }
}

fn registry(base_url: &str, provider: &str) -> ProviderRegistry {
    let mut config = ProvidersConfig {
        offered: vec![provider.into()],
        ..Default::default()
    };
    config.providers.insert(provider.into(), ProviderEntry {
        base_url: Some(base_url.into()),
        models: vec!["deepseek-chat".into()],
        fetch_models: false,
        accounts: vec![account("first", "sk-first"), account("second", "sk-second")],
        ..Default::default()
    });
    ProviderRegistry::from_config_with_static_catalogs(&config, &HashMap::new(), HashMap::new())
}

const COMPLETION: &str = r#"{"id":"c1","object":"chat.completion","created":1,"model":"deepseek-chat","choices":[{"index":0,"message":{"role":"assistant","content":"from second"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}"#;

#[tokio::test]
async fn rate_limited_account_hands_over_to_the_next() {
    let mut server = mockito::Server::new_async().await;
    let limited = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer sk-first")
        .with_status(429)
        .with_header("retry-after", "120")
        .with_body(r#"{"error":{"message":"rate limited","type":"rate_limit_error"}}"#)
        .expect(1)
        .create_async()
        .await;
    let ok = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", "Bearer sk-second")
        .with_status(200)
        .with_header("content-type", "application/json")
        .with_body(COMPLETION)
        .expect_at_least(1)
        .create_async()
        .await;

    let provider = registry(&server.url(), "deepseek")
        .get("deepseek::deepseek-chat")
        .unwrap();
    let response = provider
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap();
    assert_eq!(response.text.as_deref(), Some("from second"));
    let limit = account_limit("deepseek", "first").unwrap();
    assert_eq!(limit.reason, AccountLimitReason::RateLimit);
    assert!(account_limit("deepseek", "second").is_none());

    // The limited account is skipped while its limit lasts.
    provider
        .complete(&[ChatMessage::user("again")], &[])
        .await
        .unwrap();
    limited.assert_async().await;
    ok.assert_async().await;
}

#[tokio::test]
async fn every_account_limited_reports_a_temporary_limit() {
    let mut server = mockito::Server::new_async().await;
    server
        .mock("POST", "/chat/completions")
        .with_status(429)
        .with_body(r#"{"error":{"message":"rate limited"}}"#)
        .create_async()
        .await;
    let provider = registry(&server.url(), "zai")
        .get("zai::deepseek-chat")
        .unwrap();
    let events: Vec<StreamEvent> = provider
        .stream(vec![ChatMessage::user("hi")])
        .collect()
        .await;
    match events.last() {
        Some(StreamEvent::Failure(failure)) => {
            assert!(failure.error.is_temporary_limit(), "{failure:?}");
        },
        other => panic!("unexpected terminal event: {other:?}"),
    }
    assert!(account_limit("zai", "first").is_some());
    assert!(account_limit("zai", "second").is_some());
}
