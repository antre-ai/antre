#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(feature = "web-ui")]
//! API key scopes on the REST routes, and requests from other sites, through
//! the real router.
//!
//! Never open `/api/terminal/ws` here: it attaches to the tmux session of the
//! developer. Without the upgrade headers, the route is reached or refused
//! just the same and attaches nothing.

use std::{net::SocketAddr, sync::Arc};

use {
    reqwest::{Method, StatusCode},
    serde_json::{Value, json},
    tokio::net::TcpListener,
};

use {
    antre_gateway::{
        auth::{self, CredentialStore},
        methods::{MethodRegistry, authorize_method},
        services::GatewayServices,
        state::GatewayState,
    },
    antre_httpd::{
        AppState,
        route_access::{RouteAccess, route_access},
        server::{build_gateway_base, finalize_gateway_app},
    },
    axum::Router,
};

const READ: &str = "operator.read";
const WRITE: &str = "operator.write";
const ADMIN: &str = "operator.admin";
const APPROVALS: &str = "operator.approvals";
const PAIRING: &str = "operator.pairing";

#[path = "rest_scopes/cross_site.rs"]
mod cross_site;
#[path = "rest_scopes/rpc.rs"]
mod rpc;

type Credential = (&'static str, String);

struct Server {
    addr: SocketAddr,
    store: Arc<CredentialStore>,
    state: Arc<GatewayState>,
    client: reqwest::Client,
}

impl Server {
    /// A server with a password set, so that only credentials give access.
    async fn start() -> Self {
        Self::start_with(GatewayServices::noop()).await
    }

    /// [`Self::start`] with these services.
    async fn start_with(services: GatewayServices) -> Self {
        let server = Self::build(services, |router| router).await;
        server
            .store
            .set_initial_password(&uuid::Uuid::new_v4().to_string())
            .await
            .unwrap();
        server
    }

    /// A server that trusts every local connection.
    async fn without_password() -> Self {
        Self::with_routes(|router| router).await
    }

    async fn with_routes(change: impl FnOnce(Router<AppState>) -> Router<AppState>) -> Self {
        Self::build(GatewayServices::noop(), change).await
    }

    async fn build(
        services: GatewayServices,
        change: impl FnOnce(Router<AppState>) -> Router<AppState>,
    ) -> Self {
        // The directories are global: a test that ends must not delete the ones
        // another test running in this process now uses (`cargo test` threads).
        let dir = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(dir.path().to_path_buf());
        antre_config::set_data_dir(dir.path().to_path_buf());
        std::mem::forget(dir);

        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let store = Arc::new(
            CredentialStore::with_config(pool, &antre_config::AuthConfig::default())
                .await
                .unwrap(),
        );
        let state = GatewayState::with_options(
            auth::resolve_auth(None, None),
            services,
            antre_config::AntreConfig::default(),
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
        let router = change(router.merge(antre_web::web_routes()));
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
        Self {
            addr,
            store,
            state,
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
        }
    }

    /// The `Authorization` header of a new key with these scopes.
    async fn key(&self, scopes: &[&str]) -> Credential {
        let scopes: Vec<String> = scopes.iter().map(|scope| (*scope).to_string()).collect();
        let (_id, key) = self
            .store
            .create_api_key("test", Some(&scopes))
            .await
            .unwrap();
        ("authorization", format!("Bearer {key}"))
    }

    /// The `Cookie` header of a new password session.
    async fn session(&self) -> Credential {
        let token = self.store.create_session().await.unwrap();
        ("cookie", format!("antre_session={token}"))
    }

    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("http://{}{path}", self.addr))
    }

    async fn send(
        &self,
        credential: &Credential,
        method: Method,
        path: &str,
        body: &Value,
    ) -> reqwest::Response {
        self.request(method, path)
            .header(credential.0, &credential.1)
            .json(body)
            .send()
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn only_an_admin_key_creates_keys() {
    let server = Server::start().await;
    let body = json!({ "label": "stronger", "scopes": [ADMIN] });
    for scopes in [&[][..], &[READ], &[WRITE], &[READ, WRITE, APPROVALS]] {
        let key = server.key(scopes).await;
        let before = server.store.list_api_keys().await.unwrap().len();
        let response = server
            .send(&key, Method::POST, "/api/auth/api-keys", &body)
            .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{scopes:?}");
        assert_eq!(server.store.list_api_keys().await.unwrap().len(), before);
    }
    for credential in [server.key(&[ADMIN]).await, server.session().await] {
        let response = server
            .send(&credential, Method::POST, "/api/auth/api-keys", &body)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
    }
}

/// Requests that only an admin key may make. None has an effect, even when it
/// reaches its handler.
const ADMIN_ONLY: &[(Method, &str)] = &[
    (Method::GET, "/api/auth/api-keys"),
    (Method::GET, "/api/auth/passkeys"),
    (Method::DELETE, "/api/auth/api-keys/999"),
    (Method::POST, "/api/auth/password/change"),
    (Method::GET, "/api/env"),
    (Method::POST, "/api/env"),
    (Method::GET, "/api/config"),
    (Method::GET, "/api/config/provenance"),
    (Method::GET, "/api/data/export"),
    (Method::POST, "/api/data/import/preview"),
    (Method::GET, "/api/terminal/ws"),
    (Method::POST, "/api/terminal/windows"),
    (Method::POST, "/api/ssh/targets"),
    (Method::PUT, "/api/sandbox/remote-backends"),
];

#[tokio::test]
async fn a_weaker_key_cannot_reach_the_admin_routes() {
    let server = Server::start().await;
    let mut reached = Vec::new();
    for scopes in [&[][..], &[READ], &[READ, WRITE, APPROVALS]] {
        let key = server.key(scopes).await;
        for (method, path) in ADMIN_ONLY {
            let status = server
                .send(&key, method.clone(), path, &json!("invalid"))
                .await
                .status();
            if status != StatusCode::FORBIDDEN {
                reached.push(format!("{scopes:?} {method} {path} -> {status}"));
            }
        }
    }
    assert!(reached.is_empty(), "{}", reached.join("\n"));
}

#[tokio::test]
async fn admin_keys_and_sessions_reach_the_admin_routes() {
    let server = Server::start().await;
    for credential in [server.key(&[ADMIN]).await, server.session().await] {
        for (method, path) in ADMIN_ONLY {
            let status = server
                .send(&credential, method.clone(), path, &json!("invalid"))
                .await
                .status();
            assert!(
                status != StatusCode::FORBIDDEN && status != StatusCode::UNAUTHORIZED,
                "{method} {path} -> {status}"
            );
        }
    }
}

/// Every `(method, pattern)` of the router. axum has no public list, so the
/// patterns come from its `Debug` output and the methods from the `Allow`
/// header of a request that no handler answers.
async fn real_routes(server: &Server, patterns: &[String]) -> Vec<(Method, String)> {
    let session = server.session().await;
    let probe = Method::from_bytes(b"PROBE").unwrap();
    let mut routes = Vec::new();
    for pattern in patterns {
        let response = server
            .send(&session, probe.clone(), &concrete(pattern), &json!(null))
            .await;
        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "{pattern}"
        );
        for method in response.headers()["allow"].to_str().unwrap().split(',') {
            routes.push((method.trim().parse().unwrap(), pattern.clone()));
        }
    }
    routes
}

/// A path that matches `pattern`.
fn concrete(pattern: &str) -> String {
    pattern
        .split('/')
        .map(|part| {
            if part.starts_with('{') {
                "1"
            } else {
                part
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn patterns_of(router: &Router<AppState>) -> Vec<String> {
    let debug = format!("{router:?}");
    let mut patterns: Vec<String> = debug
        .split("RouteId(")
        .filter_map(|text| text.split_once("): \"/"))
        .filter(|(id, _)| id.bytes().all(|byte| byte.is_ascii_digit()))
        .filter_map(|(_, text)| text.split_once('"'))
        .map(|(path, _)| format!("/{path}"))
        // The two patterns of the fallback, which answers every method.
        .filter(|path| path != "/" && !path.contains("__private__axum"))
        .collect();
    patterns.sort();
    patterns.dedup();
    patterns
}

/// What the handlers answer in the next test: it calls every route, and none
/// may restart the gateway or delete anything.
const REACHED: StatusCode = StatusCode::IM_A_TEAPOT;

#[tokio::test]
async fn every_route_is_declared_and_gives_each_key_its_scope_only() {
    let mut patterns = Vec::new();
    let server = Server::with_routes(|router| {
        patterns = patterns_of(&router);
        router
    })
    .await;
    server
        .store
        .set_initial_password(&uuid::Uuid::new_v4().to_string())
        .await
        .unwrap();
    assert!(patterns.len() > 100, "only found {patterns:?}");
    assert!(patterns.iter().any(|path| path == "/api/auth/api-keys"));
    assert!(patterns.iter().any(|path| path == "/api/terminal/ws"));
    let routes = real_routes(&server, &patterns).await;

    let undeclared: Vec<_> = routes
        .iter()
        .filter(|(method, pattern)| route_access(method, pattern).is_none())
        .collect();
    assert!(
        undeclared.is_empty(),
        "declare these in route_access.rs: {undeclared:?}"
    );

    let stubbed = Server::with_routes(|router| {
        router.layer(axum::middleware::from_fn(
            |_: axum::extract::Request, _: axum::middleware::Next| async { REACHED },
        ))
    })
    .await;
    stubbed
        .store
        .set_initial_password(&uuid::Uuid::new_v4().to_string())
        .await
        .unwrap();

    let keys: [&[&str]; 7] = [
        &[],
        &[READ],
        &[WRITE],
        &[APPROVALS],
        &[PAIRING],
        &[READ, WRITE, APPROVALS, PAIRING],
        &[ADMIN],
    ];
    let mut wrong = Vec::new();
    for scopes in keys {
        let credential = stubbed.key(scopes).await;
        let granted: Vec<String> = scopes.iter().map(|scope| (*scope).to_string()).collect();
        let has = |scope: &str| scopes.contains(&ADMIN) || scopes.contains(&scope);
        for (method, pattern) in &routes {
            let allowed = match route_access(method, pattern).unwrap() {
                RouteAccess::Open => true,
                RouteAccess::Method(rpc) => authorize_method(rpc, "operator", &granted).is_none(),
                RouteAccess::Scope(READ) => has(READ) || has(WRITE),
                RouteAccess::Scope(scope) => has(scope),
            };
            let status = stubbed
                .send(&credential, method.clone(), &concrete(pattern), &json!({}))
                .await
                .status();
            let expected = if allowed {
                REACHED
            } else {
                StatusCode::FORBIDDEN
            };
            if status != expected {
                wrong.push(format!("{scopes:?} {method} {pattern} -> {status}"));
            }
        }
    }
    // A paired device and a login have the same kind of session.
    let session = stubbed.session().await;
    for (method, pattern) in &routes {
        let status = stubbed
            .send(&session, method.clone(), &concrete(pattern), &json!({}))
            .await
            .status();
        if status != REACHED {
            wrong.push(format!("session {method} {pattern} -> {status}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[tokio::test]
async fn the_app_page_takes_read_access() {
    let server = Server::start().await;
    for (scopes, expected) in [
        (&[][..], StatusCode::FORBIDDEN),
        (&[APPROVALS], StatusCode::FORBIDDEN),
        (&[READ], StatusCode::OK),
    ] {
        let key = server.key(scopes).await;
        for path in ["/api/gon", "/", "/settings/security"] {
            let status = server
                .send(&key, Method::GET, path, &json!(null))
                .await
                .status();
            // The page may redirect to the onboarding: what counts is the refusal.
            assert_eq!(
                status == StatusCode::FORBIDDEN,
                expected == StatusCode::FORBIDDEN,
                "{scopes:?} {path} -> {status}"
            );
        }
    }
}

#[tokio::test]
async fn public_routes_need_no_credential_and_the_others_do() {
    let server = Server::start().await;
    for (path, expected) in [
        ("/health", StatusCode::OK),
        ("/api/auth/status", StatusCode::OK),
        ("/api/public/identity", StatusCode::OK),
        ("/api/auth/api-keys", StatusCode::UNAUTHORIZED),
        ("/api/env", StatusCode::UNAUTHORIZED),
    ] {
        let response = server.request(Method::GET, path).send().await.unwrap();
        assert_eq!(response.status(), expected, "{path}");
    }
}

#[tokio::test]
async fn a_key_without_chosen_scopes_gets_admin_and_an_empty_choice_is_refused() {
    let server = Server::start().await;
    let session = server.session().await;
    let create = |body: Value| {
        let (server, session) = (&server, &session);
        async move {
            server
                .send(session, Method::POST, "/api/auth/api-keys", &body)
                .await
                .status()
        }
    };
    assert_eq!(create(json!({ "label": "all" })).await, StatusCode::OK);
    assert_eq!(
        create(json!({ "label": "none", "scopes": [] })).await,
        StatusCode::BAD_REQUEST
    );
    let keys = server.store.list_api_keys().await.unwrap();
    assert_eq!(keys.len(), 1);
    assert_eq!(keys[0].scopes, Some(vec![ADMIN.to_string()]));
}
