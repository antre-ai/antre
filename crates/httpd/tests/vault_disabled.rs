#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(all(feature = "web-ui", feature = "vault"))]
//! Between the moment the vault is disabled and the restart. Alone in its
//! binary: the switch it flips is shared by the whole process.

use std::{net::SocketAddr, sync::Arc};

use {
    antre_gateway::{
        auth::{self, CredentialStore},
        methods::MethodRegistry,
        services::GatewayServices,
        state::GatewayState,
    },
    antre_httpd::server::{build_gateway_base, finalize_gateway_app},
    secrecy::ExposeSecret,
    serde_json::json,
    tokio::net::TcpListener,
};

const PASSWORD: &str = "a password of the test";
const NEW_PASSWORD: &str = "another password of the test";

async fn start_server(
    vault: Arc<antre_vault::Vault>,
    credentials: Arc<CredentialStore>,
) -> SocketAddr {
    let state = GatewayState::with_options(
        auth::resolve_auth(None, None),
        GatewayServices::noop(),
        antre_config::AntreConfig::default(),
        antre_gateway::state::empty_provider_registry(),
        None,
        Some(credentials),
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

struct Client {
    http: reqwest::Client,
    address: SocketAddr,
    cookie: String,
}

impl Client {
    async fn sign_in(address: SocketAddr, password: &str) -> Self {
        let http = reqwest::Client::new();
        let response = http
            .post(format!("http://{address}/api/auth/login"))
            .json(&json!({ "password": password }))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        let cookie = cookie.split(';').next().unwrap().to_string();
        Self {
            http,
            address,
            cookie,
        }
    }

    async fn get(&self, path: &str) -> reqwest::Response {
        let request = self.http.get(format!("http://{}{path}", self.address));
        request.header("cookie", &self.cookie).send().await.unwrap()
    }

    async fn post(&self, path: &str, body: serde_json::Value) -> u16 {
        let request = self.http.post(format!("http://{}{path}", self.address));
        let request = request.header("cookie", &self.cookie).json(&body);
        request.send().await.unwrap().status().as_u16()
    }
}

/// How many stored variables and SSH keys are encrypted.
async fn encrypted_rows(pool: &sqlx::SqlitePool) -> (i64, i64) {
    sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM env_variables WHERE encrypted = 1),
                (SELECT COUNT(*) FROM ssh_keys WHERE encrypted = 1)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_disabled_vault_locks_nothing_and_encrypts_nothing_until_the_restart() {
    let dir = tempfile::tempdir().unwrap();
    antre_config::set_config_dir(dir.path().to_path_buf());
    antre_config::set_data_dir(dir.path().to_path_buf());
    let database = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.path().join("antre.db"))
        .create_if_missing(true);
    let pool = sqlx::SqlitePool::connect_with(database).await.unwrap();
    antre_gateway::db_migrations::run_main_db_migrations(&pool)
        .await
        .unwrap();
    let vault = Arc::new(antre_vault::Vault::new(pool.clone()).await.unwrap());
    let auth_config = antre_config::AuthConfig::default();
    let credentials =
        CredentialStore::with_vault(pool.clone(), &auth_config, Some(Arc::clone(&vault)))
            .await
            .unwrap();
    credentials
        .set_initial_password_and_prepare_vault(PASSWORD)
        .await
        .unwrap();
    credentials
        .set_env_var("REVIEW_TOKEN", "a made-up value")
        .await
        .unwrap();
    let key_id = credentials
        .create_ssh_key("notes", "a made-up key", "public", "fingerprint")
        .await
        .unwrap();
    assert_eq!(encrypted_rows(&pool).await, (1, 1));

    let address = start_server(Arc::clone(&vault), Arc::new(credentials)).await;
    let client = Client::sign_in(address, PASSWORD).await;
    vault.seal().await;
    assert_eq!(client.get("/api/skills").await.status(), 423);
    let status = async || -> serde_json::Value {
        let response = client.get("/api/auth/vault/status").await;
        response.json().await.unwrap()
    };
    assert_eq!(
        status().await,
        json!({ "status": "sealed", "restart_required": false })
    );

    let disable = json!({ "password": PASSWORD });
    assert_eq!(client.post("/api/auth/vault/disable", disable).await, 200);
    assert_eq!(encrypted_rows(&pool).await, (0, 0));
    assert_ne!(client.get("/api/skills").await.status(), 423);
    let off = json!({ "status": "disabled", "restart_required": true });
    assert_eq!(status().await, off);

    // Both unseal the vault again, which must not bring the encryption back.
    let client = Client::sign_in(address, PASSWORD).await;
    assert_eq!(encrypted_rows(&pool).await, (0, 0));
    let change = json!({ "current_password": PASSWORD, "new_password": NEW_PASSWORD });
    assert_eq!(client.post("/api/auth/password/change", change).await, 200);
    let client = Client::sign_in(address, NEW_PASSWORD).await;
    assert_eq!(encrypted_rows(&pool).await, (0, 0));
    let response = client.get("/api/auth/vault/status").await;
    assert_eq!(response.json::<serde_json::Value>().await.unwrap(), off);

    let auth_config = antre_config::AuthConfig {
        vault_enabled: false,
        ..Default::default()
    };
    let restarted = CredentialStore::with_vault(pool, &auth_config, None)
        .await
        .unwrap();
    assert_eq!(restarted.get_all_env_values().await.unwrap(), [(
        "REVIEW_TOKEN".to_string(),
        "a made-up value".to_string()
    )]);
    let key = restarted.get_ssh_private_key(key_id).await.unwrap();
    assert_eq!(key.unwrap().expose_secret(), "a made-up key");
}
