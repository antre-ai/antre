#![cfg(all(feature = "openai-api", feature = "web-ui"))]
#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Gateway wiring of the OpenAI-compatible API: `/v1` does its own key
//! auth, `openai.*` keys never reach operator routes, the settings routes
//! manage keys, and CORS stays same-origin unless origins are listed.

use std::{net::SocketAddr, sync::Arc};

use {
    antre_gateway::{
        auth::{self, CredentialStore},
        methods::MethodRegistry,
        services::GatewayServices,
        state::GatewayState,
    },
    antre_httpd::server::{build_gateway_base, finalize_gateway_app},
    serde_json::{Value, json},
    tokio::net::TcpListener,
};

struct Server {
    addr: SocketAddr,
    store: Arc<CredentialStore>,
    state: Arc<GatewayState>,
}

impl Server {
    async fn start(with_password: bool) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(tmp.path().to_path_buf());
        antre_config::set_data_dir(tmp.path().to_path_buf());
        std::mem::forget(tmp);

        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let store = Arc::new(
            CredentialStore::with_config(pool, &antre_config::AuthConfig::default())
                .await
                .unwrap(),
        );
        if with_password {
            store
                .set_initial_password("pw-openai-api-test")
                .await
                .unwrap();
        }
        let mut config = antre_config::AntreConfig::default();
        config.openai_api.enabled = true;
        let state = GatewayState::with_options(
            auth::resolve_auth(None, None),
            GatewayServices::noop(),
            config,
            antre_gateway::state::empty_provider_registry(),
            None,
            Some(Arc::clone(&store)),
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
        let (router, app_state) = build_gateway_base(Arc::clone(&state), methods, None, None);
        #[cfg(not(feature = "push-notifications"))]
        let (router, app_state) = build_gateway_base(Arc::clone(&state), methods, None);
        let app = finalize_gateway_app(router, app_state, false);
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
        Self { addr, store, state }
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }

    async fn get(&self, path: &str, key: Option<&str>) -> reqwest::Response {
        let mut request = reqwest::Client::new().get(self.url(path));
        if let Some(key) = key {
            request = request.bearer_auth(key);
        }
        request.send().await.unwrap()
    }
}

#[tokio::test]
async fn v1_requires_a_key_even_from_loopback_before_setup() {
    let server = Server::start(false).await;
    let response = server.get("/v1/models", None).await;
    assert_eq!(response.status(), 401);
    let body: Value = response.json().await.unwrap();
    assert_eq!(body["error"]["code"], "invalid_api_key");
}

#[tokio::test]
async fn openai_and_operator_keys_stay_apart() {
    let server = Server::start(true).await;
    let (_, operator_key) = server
        .store
        .create_api_key("op", Some(&["operator.admin".into()]))
        .await
        .unwrap();
    let scopes = vec!["openai.passthrough".to_string()];
    let (_, openai_key) = server
        .store
        .create_api_key("ide", Some(&scopes))
        .await
        .unwrap();

    assert_eq!(
        server.get("/v1/models", Some(&openai_key)).await.status(),
        200
    );
    assert_eq!(
        server.get("/v1/models", Some(&operator_key)).await.status(),
        401
    );
    assert_eq!(
        server
            .get("/api/openai-api/settings", Some(&openai_key))
            .await
            .status(),
        401
    );
    assert_eq!(
        server
            .get("/api/openai-api/settings", Some(&operator_key))
            .await
            .status(),
        200
    );
}

#[tokio::test]
async fn settings_routes_manage_keys_and_settings() {
    let server = Server::start(true).await;
    let (_, admin) = server
        .store
        .create_api_key("admin", Some(&["operator.admin".into()]))
        .await
        .unwrap();
    let client = reqwest::Client::new();

    let reader_scopes = vec!["operator.read".to_string()];
    let (_, reader) = server
        .store
        .create_api_key("reader", Some(&reader_scopes))
        .await
        .unwrap();
    assert_eq!(
        server
            .get("/api/openai-api/keys", Some(&reader))
            .await
            .status(),
        403
    );

    let bad = client
        .post(server.url("/api/openai-api/keys"))
        .bearer_auth(&admin)
        .json(&json!({"label": "x", "scopes": ["operator.admin"]}))
        .send()
        .await
        .unwrap();
    assert_eq!(bad.status(), 400);

    let created: Value = client
        .post(server.url("/api/openai-api/keys"))
        .bearer_auth(&admin)
        .json(&json!({"label": "Cursor", "scopes": ["openai.passthrough", "openai.agent:main"]}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let key = created["key"].as_str().unwrap().to_string();
    let id = created["id"].as_i64().unwrap();

    let listed: Value = server
        .get("/api/openai-api/keys", Some(&admin))
        .await
        .json()
        .await
        .unwrap();
    let keys = listed["keys"].as_array().unwrap();
    assert_eq!(keys.len(), 1, "operator keys are not listed: {listed}");
    assert_eq!(keys[0]["label"], "Cursor");
    assert_eq!(
        keys[0]["scopes"],
        json!(["openai.passthrough", "openai.agent:main"])
    );
    assert_eq!(listed["agents"][0]["id"], "main");

    let operator_list: Value = server
        .get("/api/auth/api-keys", Some(&admin))
        .await
        .json()
        .await
        .unwrap();
    assert!(
        operator_list["api_keys"]
            .as_array()
            .unwrap()
            .iter()
            .all(|k| k["label"] != "Cursor"),
        "OpenAI keys stay out of the operator key list: {operator_list}"
    );

    let models: Value = server
        .get("/v1/models", Some(&key))
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(models["data"][0]["id"], "agent:main");

    let saved: Value = client
        .put(server.url("/api/openai-api/settings"))
        .bearer_auth(&admin)
        .json(&json!({"requests_per_minute": 5, "allowed_origins": ["https://app.example.com"]}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(saved["requests_per_minute"], 5);
    assert_eq!(server.state.config().openai_api.requests_per_minute, 5);

    let invalid = client
        .put(server.url("/api/openai-api/settings"))
        .bearer_auth(&admin)
        .json(&json!({"allowed_origins": ["*"]}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), 400);

    let operator_id = server
        .store
        .list_api_keys()
        .await
        .unwrap()
        .into_iter()
        .find(|k| k.label == "admin")
        .unwrap()
        .id;
    let refused = client
        .delete(server.url(&format!("/api/openai-api/keys/{operator_id}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(refused.status(), 404, "operator keys are not revoked here");

    let revoked = client
        .delete(server.url(&format!("/api/openai-api/keys/{id}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(revoked.status(), 200);
    assert_eq!(server.get("/v1/models", Some(&key)).await.status(), 401);
}

async fn preflight_origin(server: &Server, path: &str, origin: &str) -> Option<String> {
    reqwest::Client::new()
        .request(reqwest::Method::OPTIONS, server.url(path))
        .header("origin", origin)
        .header("access-control-request-method", "POST")
        .header(
            "access-control-request-headers",
            "authorization,content-type",
        )
        .send()
        .await
        .unwrap()
        .headers()
        .get("access-control-allow-origin")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

#[tokio::test]
async fn cors_is_off_until_origins_are_listed() {
    let server = Server::start(true).await;
    let origin = "https://app.example.com";
    assert_eq!(
        preflight_origin(&server, "/v1/chat/completions", origin).await,
        None
    );

    let mut config = (*server.state.config()).clone();
    config.openai_api.allowed_origins = vec![origin.to_string()];
    server.state.replace_config(config);
    assert_eq!(
        preflight_origin(&server, "/v1/chat/completions", origin).await,
        Some(origin.to_string())
    );
    assert_eq!(
        preflight_origin(&server, "/v1/chat/completions", "https://evil.example").await,
        None
    );
    assert_eq!(
        preflight_origin(&server, "/api/openai-api/keys", origin).await,
        None,
        "listed origins only open /v1"
    );
}
