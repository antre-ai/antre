//! Network of the tests: WhatsApp can never be reached.

use {
    async_trait::async_trait,
    wacore::net::{HttpClient, HttpRequest, HttpResponse},
    whatsapp_rust_tokio_transport::TokioWebSocketTransportFactory,
};

/// No service listens on this port of the local machine.
const CLOSED_PORT: &str = "ws://127.0.0.1:1";

pub(crate) struct NoHttp;

#[async_trait]
impl HttpClient for NoHttp {
    async fn execute(&self, request: HttpRequest) -> anyhow::Result<HttpResponse> {
        anyhow::bail!("offline, cannot get {}", request.url)
    }
}

pub(crate) fn http_client() -> NoHttp {
    NoHttp
}

pub(crate) fn transport_factory() -> TokioWebSocketTransportFactory {
    TokioWebSocketTransportFactory::new().with_url(CLOSED_PORT)
}
