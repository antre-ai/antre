#![allow(clippy::unwrap_used, clippy::expect_used)]
//! `/api/data/export` and `/api/data/import`, through the authenticated
//! router. One test: the directories and the account store are global to the
//! process.

use std::{io::Read, net::SocketAddr, path::Path, sync::Arc};

use {
    antre_accounts::{AccountStore, NewAccount},
    antre_gateway::{
        auth::{self, CredentialStore},
        methods::MethodRegistry,
        services::GatewayServices,
        state::GatewayState,
    },
    antre_httpd::server::{build_gateway_base, finalize_gateway_app},
    secrecy::{ExposeSecret, SecretString},
    sqlx::{SqlitePool, sqlite::SqliteConnectOptions},
    tokio::net::TcpListener,
};

const KEY: &str = "sk-route-account-0123456789";
const ENV_KEY: &str = "sk-route-variable-9876543210";

/// Point the process at a new instance in `directory`.
async fn instance(directory: &Path) -> AccountStore {
    antre_config::set_config_dir(directory.to_path_buf());
    antre_config::set_data_dir(directory.to_path_buf());
    let pool = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(directory.join("antre.db"))
            .create_if_missing(true),
    )
    .await
    .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    let store = AccountStore::open(pool, None, false).await.unwrap();
    antre_providers::set_account_store(store.clone());
    store
}

async fn start_server() -> (SocketAddr, Arc<CredentialStore>) {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    let credentials = Arc::new(
        CredentialStore::with_config(pool, &antre_config::AuthConfig::default())
            .await
            .unwrap(),
    );
    let state = GatewayState::with_options(
        auth::resolve_auth(None, None),
        GatewayServices::noop(),
        antre_config::AntreConfig::default(),
        antre_gateway::state::empty_provider_registry(),
        None,
        Some(Arc::clone(&credentials)),
        None,
        false,
        false,
        false,
        false,
        None,
        None,
        Arc::new(antre_code_index::CodeIndex::config_only(
            antre_code_index::CodeIndexConfig::default(),
        )),
        18789,
        false,
        None,
        None,
        #[cfg(feature = "metrics")]
        None,
        #[cfg(feature = "metrics")]
        None,
        #[cfg(feature = "vault")]
        None,
    );
    let methods = Arc::new(MethodRegistry::new());
    #[cfg(feature = "push-notifications")]
    let (router, app_state) = build_gateway_base(state, methods, None, None);
    #[cfg(not(feature = "push-notifications"))]
    let (router, app_state) = build_gateway_base(state, methods, None);
    let app = finalize_gateway_app(router.merge(antre_web::web_routes()), app_state, false);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    (address, credentials)
}

fn holds(archive: &[u8], text: &str) -> bool {
    let mut bytes = Vec::new();
    flate2::read::GzDecoder::new(archive)
        .read_to_end(&mut bytes)
        .unwrap();
    bytes
        .windows(text.len())
        .any(|window| window == text.as_bytes())
}

#[tokio::test]
async fn archives_leave_and_arrive_through_the_routes() {
    let source = tempfile::tempdir().unwrap();
    let store = instance(source.path()).await;
    store
        .add_account("zai", NewAccount {
            slug: Some("work".into()),
            key: Some(SecretString::from(KEY.to_string())),
            ..NewAccount::default()
        })
        .await
        .unwrap();
    std::fs::write(
        source.path().join("antre.toml"),
        format!("[env]\nOPENAI_API_KEY = \"{ENV_KEY}\"\n"),
    )
    .unwrap();
    let (address, credentials) = start_server().await;
    credentials
        .set_initial_password("a-test-password")
        .await
        .unwrap();
    let cookie = format!(
        "antre_session={}",
        credentials.create_session().await.unwrap()
    );
    let client = reqwest::Client::new();
    let export = format!("http://{address}/api/data/export");
    let import = format!("http://{address}/api/data/import");

    assert_eq!(client.get(&export).send().await.unwrap().status(), 401);
    let anonymous = client.post(&import).body("x").send().await.unwrap();
    assert_eq!(anonymous.status(), 401);

    let download = async |url: String| {
        let response = client
            .get(url)
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        response.bytes().await.unwrap()
    };
    let bare = download(format!("{export}?include_provider_keys=false")).await;
    assert!(!holds(&bare, KEY));
    assert!(!holds(&bare, ENV_KEY));
    let full = download(export.clone()).await;
    assert!(holds(&full, KEY));
    assert!(holds(&full, ENV_KEY));

    let target = tempfile::tempdir().unwrap();
    let store = instance(target.path()).await;
    let upload = async |url: String| {
        let response = client
            .post(url)
            .header("Cookie", &cookie)
            .body(full.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        response.json::<serde_json::Value>().await.unwrap()
    };
    let preview = upload(format!("{import}/preview")).await;
    assert_eq!(preview["ok"], true);
    assert!(store.view().of("zai").is_empty());

    let result = upload(import.clone()).await;
    assert_eq!(result["ok"], true);
    assert!(!result.to_string().contains(KEY));
    // The running store knows the account without a restart.
    let view = store.view();
    let key = view.find("zai", "work").unwrap().key().unwrap();
    assert_eq!(key.expose_secret(), KEY);
}
