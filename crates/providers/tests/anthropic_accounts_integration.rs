//! Claude subscriptions as accounts: discovery and calls with setup tokens.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use {
    antre_agents::model::ChatMessage,
    antre_config::schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    antre_providers::{DiscoveryReport, ProviderRegistry, fetch_discoverable_models},
    secrecy::SecretString,
};

const MODELS: &str = r#"{"data":[{"type":"model","id":"claude-accounts-test","display_name":"Accounts Test","created_at":"2026-01-01T00:00:00Z"}],"has_more":false}"#;
const MESSAGE: &str = r#"{"id":"m1","type":"message","role":"assistant","model":"claude-accounts-test","content":[{"type":"text","text":"hello"}],"stop_reason":"end_turn","usage":{"input_tokens":1,"output_tokens":1}}"#;

fn config(base_url: &str, allow_subscriptions: bool) -> ProvidersConfig {
    let account = |id: &str| ProviderAccount {
        id: id.into(),
        setup_token: Some(SecretString::from(format!("sk-ant-oat01-{id}"))),
        ..Default::default()
    };
    ProvidersConfig {
        offered: vec!["anthropic".into()],
        allow_claude_subscription_tokens: allow_subscriptions,
        providers: HashMap::from([("anthropic".to_string(), ProviderEntry {
            base_url: Some(base_url.into()),
            accounts: vec![account("perso"), account("work")],
            ..Default::default()
        })]),
        ..Default::default()
    }
}

fn discover(config: &ProvidersConfig, env: &HashMap<String, String>) -> DiscoveryReport {
    DiscoveryReport::collect(ProviderRegistry::fire_discoveries(config, env))
}

#[test]
fn setup_token_accounts_discover_models_and_answer() {
    let mut server = mockito::Server::new();
    let models = server
        .mock("GET", "/v1/models")
        .match_header("authorization", "Bearer sk-ant-oat01-perso")
        .with_body(MODELS)
        .expect(2)
        .create();
    let message = server
        .mock("POST", "/v1/messages")
        .match_header("authorization", "Bearer sk-ant-oat01-perso")
        .with_body(MESSAGE)
        .create();
    let config = config(&server.url(), true);
    let env = HashMap::new();
    let report = discover(&config, &env);
    assert!(report.unreachable.is_empty(), "{report:?}");

    let registry = ProviderRegistry::from_config_with_prefetched(
        &config,
        &env,
        &report.models,
        HashMap::new(),
    );
    let provider = registry.get("anthropic::claude-accounts-test").unwrap();
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let answer = runtime
        .block_on(provider.complete(&[ChatMessage::user("hi")], &[]))
        .unwrap();
    assert_eq!(answer.text.as_deref(), Some("hello"));
    message.assert();

    let refreshed = runtime.block_on(fetch_discoverable_models(&config, &env, Some("anthropic")));
    assert!(
        !refreshed.is_empty(),
        "a manual refresh must read the accounts too"
    );
    models.assert();
}

#[test]
fn a_refused_account_gives_way_at_once_and_a_retry_starts_with_the_next() {
    let mut server = mockito::Server::new();
    let refused = server
        .mock("GET", "/v1/models")
        .match_header("authorization", "Bearer sk-ant-oat01-perso")
        .with_status(401)
        .expect(1)
        .create();
    server
        .mock("GET", "/v1/models")
        .match_header("authorization", "Bearer sk-ant-oat01-work")
        .with_body(MODELS)
        .create();
    let config = config(&server.url(), true);
    let env = HashMap::new();
    let report = discover(&config, &env);
    assert!(
        report.unreachable.is_empty(),
        "a refused key is not asked again"
    );
    assert_eq!(report.models["anthropic"].len(), 1);

    let retried = DiscoveryReport::collect(ProviderRegistry::retry_discoveries(
        &config,
        &env,
        &["anthropic".to_string()],
        1,
    ));
    assert!(retried.unreachable.is_empty());
    assert_eq!(retried.models["anthropic"].len(), 1);
    refused.assert();
}
