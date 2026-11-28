//! Serving the canvas render origin bound by the gateway for TLS.

use std::sync::Arc;

use antre_gateway::state::GatewayState;

/// Serve the render port the gateway bound for TLS, with the app's TLS
/// configuration (same certificate, its own port). Without one, serve it over
/// plain HTTP so previews still load.
pub(super) fn serve_parked_render_origin(
    state: &GatewayState,
    #[cfg(feature = "tls")] tls: Option<Arc<rustls::ServerConfig>>,
    bind: &str,
) {
    let Some(canvas) = state.services.canvas.clone() else {
        return;
    };
    let Some(listener) = canvas.take_render_listener() else {
        return;
    };
    #[cfg(feature = "tls")]
    if let Some(tls) = tls {
        let port = listener
            .local_addr()
            .map(|addr| addr.port())
            .unwrap_or_default();
        let router = antre_canvas::server::router(Arc::clone(&canvas));
        let bind = bind.to_string();
        tokio::spawn(async move {
            if let Err(error) =
                antre_tls::serve_tls_with_http_redirect(listener, tls, router, port, &bind).await
            {
                tracing::warn!(%error, "canvas render origin stopped");
            }
        });
        tracing::info!(port, "canvas render origin listening with TLS");
        return;
    }
    let _ = bind;
    antre_canvas::server::serve(canvas, listener);
}
