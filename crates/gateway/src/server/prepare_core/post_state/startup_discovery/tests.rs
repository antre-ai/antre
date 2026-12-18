use std::sync::atomic::{AtomicUsize, Ordering};

use {
    super::*,
    tokio::io::{AsyncReadExt, AsyncWriteExt},
};

const OK: &str = "200 OK";

/// Closes the first connections without an answer, as a network that is not
/// up yet, then answers every request with `status` and one model.
struct FlakyServer {
    url: String,
    calls: Arc<AtomicUsize>,
}

impl FlakyServer {
    async fn start(drops: usize, status: &'static str) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&calls);
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                if counter.fetch_add(1, Ordering::SeqCst) < drops {
                    continue;
                }
                let mut request = [0_u8; 4096];
                let _ = stream.read(&mut request).await;
                let body = r#"{"data":[{"id":"box-chat","object":"model","created":1}]}"#;
                let answer = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(answer.as_bytes()).await;
            }
        });
        Self { url, calls }
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

async fn discovery(server: &FlakyServer) -> StartupDiscovery {
    discovery_with(&format!(
        r#"api_key = "sk-box"
base_url = "{}/v1""#,
        server.url
    ))
    .await
}

async fn discovery_with(custom_box: &str) -> StartupDiscovery {
    let providers: ProvidersConfig = toml::from_str(&format!(
        r#"
offered = ["custom-box"]
[custom-box]
{custom_box}
"#
    ))
    .unwrap();
    StartupDiscovery {
        registry: Arc::new(tokio::sync::RwLock::new(ProviderRegistry::empty())),
        state: GatewayState::new(
            crate::auth::ResolvedAuth {
                mode: crate::auth::AuthMode::Token,
                token: None,
                password: None,
            },
            crate::services::GatewayServices::noop(),
        ),
        providers,
        env_overrides: HashMap::new(),
        global_cw_overrides: HashMap::new(),
        #[cfg(feature = "local-llm")]
        local_llm: None,
        #[cfg(feature = "local-llm")]
        local_idle_timeout: None,
    }
}

async fn first_round(discovery: &StartupDiscovery) -> (DiscoveryReport, u64) {
    let pending =
        ProviderRegistry::fire_discoveries(&discovery.providers, &discovery.env_overrides);
    let report = collect(pending).await.unwrap();
    let build = discovery.install(&report.models, None).await.unwrap();
    (report, build)
}

#[tokio::test]
async fn a_provider_down_at_startup_gets_its_models_from_a_retry() {
    let server = FlakyServer::start(2, OK).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    assert_eq!(report.unreachable, ["custom-box"]);
    assert!(discovery.registry.read().await.is_empty());

    discovery
        .retry_unreachable(report, build, &[Duration::ZERO; 4])
        .await;

    let registry = discovery.registry.read().await;
    assert!(registry.get("custom-box::box-chat").is_some());
    let calls = server.calls();
    assert_eq!(calls, 3, "retries stop once the provider answered");
}

#[tokio::test]
async fn retries_stop_when_the_registry_was_rebuilt() {
    let server = FlakyServer::start(1, OK).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    *discovery.registry.write().await = ProviderRegistry::empty();

    discovery
        .retry_unreachable(report, build, &[Duration::ZERO; 2])
        .await;

    assert_eq!(server.calls(), 1);
    assert!(discovery.registry.read().await.is_empty());
}

#[tokio::test]
async fn retries_are_bounded() {
    let server = FlakyServer::start(50, OK).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;

    discovery
        .retry_unreachable(report, build, &[Duration::ZERO; 2])
        .await;

    assert_eq!(server.calls(), 3);
}

#[tokio::test]
async fn a_refused_key_is_not_retried() {
    let server = FlakyServer::start(0, "401 Unauthorized").await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    assert!(report.unreachable.is_empty());

    discovery
        .retry_unreachable(report, build, &[Duration::ZERO; 2])
        .await;

    assert_eq!(server.calls(), 1);
}

#[tokio::test]
async fn the_registry_stays_usable_during_a_retry() {
    let server = FlakyServer::start(50, OK).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    let registry = Arc::clone(&discovery.registry);
    // A write lock held by the retry would wait for this read lock for good.
    let _reading = registry.read().await;

    tokio::time::timeout(
        Duration::from_secs(10),
        discovery.retry_unreachable(report, build, &[Duration::ZERO; 2]),
    )
    .await
    .unwrap();
    assert_eq!(server.calls(), 3);
}

#[tokio::test]
async fn a_custom_anthropic_provider_is_retried_too() {
    let server = FlakyServer::start(1, OK).await;
    let discovery = discovery_with(&format!(
        r#"api_key = "sk-box"
base_url = "{}"
wire_api = "anthropic""#,
        server.url
    ))
    .await;
    let (report, build) = first_round(&discovery).await;
    assert_eq!(report.unreachable, ["custom-box"]);

    discovery
        .retry_unreachable(report, build, &[Duration::ZERO; 2])
        .await;

    let registry = discovery.registry.read().await;
    assert!(registry.get("custom-box::box-chat").is_some());
}
