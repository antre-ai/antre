use {
    super::*,
    wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{method, path},
    },
};

async fn discovery(server: &MockServer) -> StartupDiscovery {
    let providers: ProvidersConfig = toml::from_str(&format!(
        r#"
offered = ["custom-box"]
[custom-box]
api_key = "sk-box"
base_url = "{}/v1"
"#,
        server.uri()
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

async fn down_then_up(failures: u64) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v1/models"))
        .respond_with(ResponseTemplate::new(503))
        .up_to_n_times(failures)
        .with_priority(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v1/models"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "data": [{"id": "box-chat", "object": "model", "created": 1}]
        })))
        .with_priority(2)
        .mount(&server)
        .await;
    server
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
    let server = down_then_up(2).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    assert_eq!(report.failed, ["custom-box"]);
    assert!(discovery.registry.read().await.is_empty());

    discovery
        .retry_failed(report, build, &[Duration::ZERO; 4])
        .await;

    let registry = discovery.registry.read().await;
    assert!(registry.get("custom-box::box-chat").is_some());
    let calls = server.received_requests().await.unwrap().len();
    assert_eq!(calls, 3, "retries stop once the provider answered");
}

#[tokio::test]
async fn retries_stop_when_the_registry_was_rebuilt() {
    let server = down_then_up(1).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;
    *discovery.registry.write().await = ProviderRegistry::empty();

    discovery
        .retry_failed(report, build, &[Duration::ZERO; 2])
        .await;

    assert_eq!(server.received_requests().await.unwrap().len(), 1);
    assert!(discovery.registry.read().await.is_empty());
}

#[tokio::test]
async fn retries_are_bounded() {
    let server = down_then_up(50).await;
    let discovery = discovery(&server).await;
    let (report, build) = first_round(&discovery).await;

    discovery
        .retry_failed(report, build, &[Duration::ZERO; 2])
        .await;

    assert_eq!(server.received_requests().await.unwrap().len(), 3);
}
