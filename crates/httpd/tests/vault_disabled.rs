#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(all(feature = "web-ui", feature = "vault"))]
//! The API between the moment the vault is disabled and the restart. Alone in
//! its binary: the switch it flips is shared by the whole process.

use std::{net::SocketAddr, sync::Arc};

use {
    antre_gateway::{
        auth::{self, CredentialStore},
        methods::MethodRegistry,
        services::GatewayServices,
        state::GatewayState,
        vault_lifecycle::set_vault_encryption_runtime_enabled,
    },
    antre_httpd::server::{build_gateway_base, finalize_gateway_app},
    tokio::net::TcpListener,
};

async fn start_server(vault: Arc<antre_vault::Vault>, pool: sqlx::SqlitePool) -> SocketAddr {
    let auth_config = antre_config::AuthConfig::default();
    let credentials = CredentialStore::with_vault(pool, &auth_config, Some(Arc::clone(&vault)))
        .await
        .unwrap();
    let state = GatewayState::with_options(
        auth::resolve_auth(None, None),
        GatewayServices::noop(),
        antre_config::AntreConfig::default(),
        antre_gateway::state::empty_provider_registry(),
        None,
        Some(Arc::new(credentials)),
        None, // pairing_store
        true,
        false,
        false, // trust_docker_loopback
        false,
        None,
        None,
        Arc::new(antre_code_index::CodeIndex::config_only(
            antre_code_index::CodeIndexConfig::default(),
        )),
        18789,
        false,
        None,
        None, // session_event_bus
        #[cfg(feature = "metrics")]
        None,
        #[cfg(feature = "metrics")]
        None,
        Some(vault),
    );
    let methods = Arc::new(MethodRegistry::new());
    #[cfg(feature = "push-notifications")]
    let (router, app_state) = build_gateway_base(state, methods, None, None);
    #[cfg(not(feature = "push-notifications"))]
    let (router, app_state) = build_gateway_base(state, methods, None);
    let app = finalize_gateway_app(router.merge(antre_web::web_routes()), app_state, false);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    addr
}

#[tokio::test]
async fn a_disabled_vault_locks_nothing_and_asks_for_the_restart() {
    let dir = tempfile::tempdir().unwrap();
    antre_config::set_config_dir(dir.path().to_path_buf());
    antre_config::set_data_dir(dir.path().to_path_buf());
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_vault::run_migrations(&pool).await.unwrap();
    let vault = Arc::new(antre_vault::Vault::new(pool.clone()).await.unwrap());
    vault.initialize("a password of the test").await.unwrap();
    vault.seal().await;
    let addr = start_server(vault, pool).await;

    let status = async |path: &str| {
        let response = reqwest::get(format!("http://{addr}{path}")).await.unwrap();
        response.status().as_u16()
    };
    let json = async |path: &str| -> serde_json::Value {
        let response = reqwest::get(format!("http://{addr}{path}")).await.unwrap();
        response.json().await.unwrap()
    };
    assert_eq!(status("/api/skills").await, 423);
    assert_eq!(
        json("/api/auth/vault/status").await,
        serde_json::json!({ "status": "sealed", "restart_required": false })
    );

    // What the disable leaves behind: secrets decrypted, vault sealed.
    set_vault_encryption_runtime_enabled(false);

    assert_ne!(status("/api/skills").await, 423);
    assert_eq!(
        json("/api/auth/vault/status").await,
        serde_json::json!({ "status": "disabled", "restart_required": true })
    );
}
