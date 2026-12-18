//! "Detect models" asks the providers with the accounts they have now.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use {
    antre_chat::{DisabledModelsStore, LiveModelService},
    antre_config::schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    antre_providers::ProviderRegistry,
    antre_service_traits::ModelService,
    axum::{Json, Router, http::HeaderMap, routing::get},
    serde_json::json,
    tokio::sync::RwLock,
};

#[tokio::test]
async fn an_account_added_after_startup_is_used_by_the_next_detection() {
    let keys: Arc<Mutex<Vec<String>>> = Arc::default();
    let seen = Arc::clone(&keys);
    let list_models = move |headers: HeaderMap| async move {
        let key = headers["authorization"].to_str().unwrap().to_string();
        seen.lock().unwrap().push(key);
        Json(json!({ "data": [{ "id": "deepseek-chat", "object": "model" }] }))
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = Router::new().route("/models", get(list_models));
    let server = tokio::spawn(async move { axum::serve(listener, app).await });

    let config = Arc::new(Mutex::new(ProvidersConfig {
        offered: vec!["deepseek".into()],
        accounts_resolved: true,
        providers: HashMap::from([("deepseek".into(), ProviderEntry {
            base_url: Some(format!("http://{address}")),
            ..Default::default()
        })]),
        ..Default::default()
    }));
    let source = Arc::clone(&config);
    let registry = Arc::new(RwLock::new(ProviderRegistry::empty()));
    let service = LiveModelService::new(
        Arc::clone(&registry),
        Arc::new(RwLock::new(DisabledModelsStore::default())),
        Vec::new(),
    )
    .with_discovery_config(
        Arc::new(move || source.lock().unwrap().clone()),
        HashMap::new(),
    );

    let detect = json!({ "provider": "deepseek" });
    service.detect_supported(detect.clone()).await.unwrap();
    assert!(keys.lock().unwrap().is_empty());

    let added = ProviderAccount {
        id: "work".into(),
        uid: Some("acc_detect_work".into()),
        api_key: Some(secrecy::SecretString::from("added-later")),
        ..Default::default()
    };
    if let Some(entry) = config.lock().unwrap().providers.get_mut("deepseek") {
        entry.accounts.push(added);
    }
    service.detect_supported(detect).await.unwrap();
    let used = keys.lock().unwrap().clone();
    assert!(!used.is_empty());
    assert!(
        used.iter().all(|key| key == "Bearer added-later"),
        "{used:?}"
    );
    assert!(
        registry
            .read()
            .await
            .get("deepseek::deepseek-chat")
            .is_some()
    );
    server.abort();
}
