//! Requests that a page of another site can send without a CORS preflight, to
//! a gateway that trusts every local connection.

use super::*;

const FOREIGN: [&str; 2] = ["https://evil.example", "null"];

impl Server {
    async fn simple_post(&self, path: &str, origin: Option<&str>) -> StatusCode {
        let mut request = self
            .request(Method::POST, path)
            .header("content-type", "text/plain")
            .body(r#"{"query":"mutation { chat { send(message: \"hi\") { ok } } }"}"#);
        if let Some(origin) = origin {
            request = request.header("origin", origin);
        }
        request.send().await.unwrap().status()
    }

    /// Ask for a WebSocket; only a route that answers without side effect.
    async fn upgrade(&self, path: &str, origin: &str) -> StatusCode {
        self.request(Method::GET, path)
            .header("origin", origin)
            .header("connection", "upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
            .header("sec-websocket-protocol", "graphql-transport-ws")
            .send()
            .await
            .unwrap()
            .status()
    }
}

#[tokio::test]
async fn another_site_cannot_change_anything_without_a_password() {
    let server = Server::without_password().await;
    let mut reached = Vec::new();
    for path in ["/api/data/import/preview", "/graphql", "/api/auth/logout"] {
        for origin in FOREIGN {
            let status = server.simple_post(path, Some(origin)).await;
            if status != StatusCode::FORBIDDEN {
                reached.push(format!("{origin} POST {path} -> {status}"));
            }
        }
        let own = format!("http://{}", server.addr);
        for origin in [None, Some(own.as_str())] {
            let status = server.simple_post(path, origin).await;
            assert_ne!(status, StatusCode::FORBIDDEN, "{origin:?} {path}");
        }
    }
    assert!(reached.is_empty(), "{}", reached.join("\n"));
}

#[tokio::test]
async fn another_site_cannot_open_a_websocket() {
    let server = Server::without_password().await;
    for path in ["/graphql", "/ws", "/ws/chat"] {
        for origin in FOREIGN {
            assert_eq!(
                server.upgrade(path, origin).await,
                StatusCode::FORBIDDEN,
                "{origin} {path}"
            );
        }
        let own = format!("http://{}", server.addr);
        assert_eq!(
            server.upgrade(path, &own).await,
            StatusCode::SWITCHING_PROTOCOLS,
            "{path}"
        );
    }
}

#[tokio::test]
async fn webhooks_and_the_openai_api_still_accept_other_sites() {
    let server = Server::with_routes(|router| {
        router.route(
            "/api/webhooks/ingest/{public_id}",
            axum::routing::post(|| async { StatusCode::ACCEPTED }),
        )
    })
    .await;
    assert_eq!(
        server
            .simple_post("/api/webhooks/ingest/abc", Some(FOREIGN[0]))
            .await,
        StatusCode::ACCEPTED
    );
    // Refused for its missing key, not for its origin.
    assert_ne!(
        server
            .simple_post("/v1/chat/completions", Some(FOREIGN[0]))
            .await,
        StatusCode::FORBIDDEN
    );
}
