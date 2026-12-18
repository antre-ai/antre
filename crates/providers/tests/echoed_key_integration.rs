//! A provider that repeats the key it was sent: the key must not reach an
//! error, a limit or a log.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{
    collections::HashMap,
    io::Write,
    sync::{Arc, Mutex},
};

use {
    antre_agents::{
        model::{ChatMessage, LlmProvider, StreamEvent},
        provider_accounts::account_limits_of,
        provider_error::ProviderFailure,
    },
    antre_config::{
        WireApi,
        schema::{FailoverConfig, ProviderAccount, ProviderEntry, ProvidersConfig},
    },
    antre_providers::ProviderRegistry,
    futures::StreamExt,
    secrecy::SecretString,
};

#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

impl Logs {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

impl Write for Logs {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn capture() -> (Logs, tracing::subscriber::DefaultGuard) {
    let logs = Logs::default();
    let writer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    (logs, tracing::subscriber::set_default(subscriber))
}

/// Without the shape of any known key.
fn key(name: &str) -> String {
    format!("Opaque/{name}+credential=")
}

fn registry(name: &str, wire_api: WireApi, base_url: &str) -> ProviderRegistry {
    let account = |suffix: &str| ProviderAccount {
        id: format!("{name}-{suffix}"),
        uid: Some(format!("acc_{name}-{suffix}")),
        api_key: Some(SecretString::from(key(&format!("{name}-{suffix}")))),
        ..Default::default()
    };
    let config = ProvidersConfig {
        offered: vec!["custom-echo".into()],
        providers: HashMap::from([("custom-echo".to_string(), ProviderEntry {
            base_url: Some(base_url.into()),
            models: vec!["model-a".into(), "model-b".into()],
            fetch_models: false,
            wire_api,
            accounts: vec![account("one"), account("two")],
            ..Default::default()
        })]),
        accounts_resolved: true,
        ..Default::default()
    };
    ProviderRegistry::from_config_with_static_catalogs(&config, &HashMap::new(), HashMap::new())
}

fn chain(registry: &ProviderRegistry) -> Arc<dyn LlmProvider> {
    let model = "custom-echo::model-a";
    let failover = FailoverConfig {
        enabled: true,
        ..Default::default()
    };
    registry.failover_chain(registry.get(model).unwrap(), model, None, &failover)
}

async fn stream_errors(provider: &Arc<dyn LlmProvider>) -> Vec<StreamEvent> {
    provider
        .stream(vec![ChatMessage::user("hi")])
        .filter(|event| {
            let failed = matches!(event, StreamEvent::Error(_) | StreamEvent::Failure(_));
            std::future::ready(failed)
        })
        .collect()
        .await
}

fn echoed(request: &mockito::Request) -> String {
    let header = |name: &str| {
        request
            .header(name)
            .first()
            .map(|value| value.to_str().unwrap().to_string())
    };
    header("x-api-key")
        .or_else(|| header("authorization"))
        .unwrap()
}

#[tokio::test]
async fn an_echoed_key_stays_out_of_errors_limits_and_logs() {
    for (wire_api, path, scheme) in [
        (WireApi::ChatCompletions, "/chat/completions", "bearer"),
        (WireApi::Anthropic, "/v1/messages", "x-api-key"),
    ] {
        let mut server = mockito::Server::new_async().await;
        let echo = server
            .mock("POST", path)
            .with_status(429)
            .with_header("retry-after", "120")
            .with_body_from_request(|request| {
                let message = format!("slow down, {}", echoed(request));
                serde_json::json!({ "error": { "type": "rate_limit_error", "message": message } })
                    .to_string()
                    .into_bytes()
            })
            .expect_at_least(2)
            .create_async()
            .await;
        for streamed in [false, true] {
            let name = format!("{scheme}-{streamed}");
            let (logs, _guard) = capture();
            let registry = registry(&name, wire_api, &server.url());
            let provider = chain(&registry);
            let failure = if streamed {
                match stream_errors(&provider).await.as_slice() {
                    [StreamEvent::Failure(failure)] => failure.clone(),
                    events => panic!("{events:?}"),
                }
            } else {
                let error = provider
                    .complete(&[ChatMessage::user("hi")], &[])
                    .await
                    .unwrap_err();
                assert!(!format!("{error:#} {error:?}").contains("Opaque"));
                ProviderFailure::find(&error).unwrap().clone()
            };
            assert!(!failure.chain.is_empty());
            assert!(!format!("{failure:?}").contains("Opaque"));
            for account in ["one", "two"] {
                let limits = account_limits_of(&format!("acc_{name}-{account}"));
                assert_eq!(limits.len(), 1, "{name}");
                assert!(limits[0].message.contains("[REDACTED]"), "{limits:?}");
                assert!(!limits[0].message.contains("Opaque"));
            }
            let probe = registry
                .get("custom-echo::model-b")
                .unwrap()
                .probe()
                .await
                .unwrap_err();
            assert!(!format!("{probe:#} {probe:?}").contains("Opaque"));
            let logs = logs.text();
            assert!(logs.contains("[REDACTED]"), "the refusal is logged: {logs}");
            assert!(!logs.contains("Opaque"), "{logs}");
        }
        echo.assert_async().await;
    }
}

#[tokio::test]
async fn a_key_in_an_error_event_of_a_stream_is_hidden() {
    let mut server = mockito::Server::new_async().await;
    server
        .mock("POST", "/chat/completions")
        .with_header("content-type", "text/event-stream")
        .with_body_from_request(|request| {
            let error = serde_json::json!({ "error": { "message": echoed(request) } });
            format!("data: {error}\n\n").into_bytes()
        })
        .create_async()
        .await;
    let (logs, _guard) = capture();
    let registry = registry("event", WireApi::ChatCompletions, &server.url());
    let provider = registry
        .get_with_account("custom-echo::model-a", Some("event-one"))
        .unwrap();
    let events: Vec<StreamEvent> = provider
        .stream(vec![ChatMessage::user("hi")])
        .collect()
        .await;
    let text = format!("{events:?}");
    assert!(text.contains("[REDACTED]"), "{text}");
    assert!(!text.contains("Opaque"), "{text}");
    assert!(!logs.text().contains("Opaque"));
}

#[tokio::test]
async fn a_key_in_the_url_is_hidden_when_the_server_is_out_of_reach() {
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/v1?key=InTheUrl", closed.local_addr().unwrap());
    drop(closed);
    let (logs, _guard) = capture();
    let registry = registry("url", WireApi::ChatCompletions, &url);
    let provider = chain(&registry);
    let error = provider
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap_err();
    assert!(!format!("{error:#} {error:?}").contains("InTheUrl"));
    let events = stream_errors(&provider).await;
    assert!(!events.is_empty());
    assert!(!format!("{events:?}").contains("InTheUrl"));
    assert!(!logs.text().contains("InTheUrl"), "{}", logs.text());
}
