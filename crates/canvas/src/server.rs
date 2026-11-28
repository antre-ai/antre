//! The render routes that serve designs, snippets and MCP App views.
//!
//! They are served on a separate listener (the render origin) and on the app
//! port under `/_render/`. Either way no cookies are read or set, and access
//! is granted only by signed links (`/d/<token>/...`, `/f/<token>/`) or
//! published share ids (`/p/<id>`). Pages carry a CSP `sandbox`, so they run
//! in an opaque origin even on the app port.

use std::{net::SocketAddr, sync::Arc};

use {
    axum::{
        Router,
        body::Body,
        extract::{Path, Query, State},
        http::{HeaderMap, HeaderValue, StatusCode, header},
        response::{IntoResponse, Redirect, Response},
        routing::get,
    },
    serde::Deserialize,
    tracing::{debug, info, warn},
};

use crate::{
    CanvasService, Error, Result,
    bridge::inject_bridge,
    csp::{
        ASSET_POLICY, CspOptions, Framing, SANDBOX_FLAGS, SHELL_ORIGIN_HEADER,
        apply_common_headers, apply_policy, design_policy, request_origin, shell_origin,
    },
    export::ENTRY_FILE,
    frames::FrameKind,
    publish::valid_share_id,
    render_base::{APP_PORT_PREFIX, Mount, RenderBase},
};

#[derive(Clone)]
struct RenderState {
    service: Arc<CanvasService>,
    mount: Mount,
}

type AppState = RenderState;

/// Router of the separate render origin.
pub fn router(service: Arc<CanvasService>) -> Router {
    routes(RenderState {
        service,
        mount: Mount::Separate,
    })
}

/// Render routes for the app's own router: everything under `/_render/`, and
/// the vendored scripts at `/_vendor/`, where designs reference them. Merge
/// them after the app's middleware (auth, framing headers) is applied: they
/// must not get it.
pub fn app_port_routes(service: Arc<CanvasService>) -> Router {
    let state = RenderState {
        service,
        mount: Mount::AppPort,
    };
    Router::new()
        .route("/_vendor/{name}", get(vendor_handler))
        .with_state(state.clone())
        .nest(APP_PORT_PREFIX, routes(state))
}

async fn healthz() -> Response {
    // Read cross-origin by the web UI to check it can reach this origin.
    let mut response = "ok".into_response();
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    finish(response, ASSET_POLICY)
}

fn routes(state: RenderState) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/_vendor/{name}", get(vendor_handler))
        .route("/d/{token}", get(design_root_redirect))
        .route("/d/{token}/", get(design_index_handler))
        .route("/d/{token}/{*path}", get(design_file_handler))
        .route("/f/{token}", get(frame_root_redirect))
        .route("/f/{token}/", get(frame_handler))
        .route("/p/{share_id}", get(published_wrapper_handler))
        .route("/p/{share_id}/content", get(published_content_handler))
        .fallback(|| async { not_found() })
        .with_state(state)
}

/// Bind the render origin's port and record it on the service.
async fn bind(service: &CanvasService, address: SocketAddr) -> Result<tokio::net::TcpListener> {
    let listener = tokio::net::TcpListener::bind(address).await?;
    service.set_render_address(listener.local_addr()?);
    Ok(listener)
}

/// Serve the render origin over plain HTTP on `listener`, in the background.
pub fn serve(
    service: Arc<CanvasService>,
    listener: tokio::net::TcpListener,
) -> tokio::task::JoinHandle<()> {
    service.set_render_tls(false);
    let app = router(service);
    tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, app).await {
            warn!(%error, "canvas render origin stopped");
        }
    })
}

/// Bind the render origin and serve it over plain HTTP in the background.
pub async fn spawn(
    service: Arc<CanvasService>,
    address: SocketAddr,
) -> Result<(SocketAddr, tokio::task::JoinHandle<()>)> {
    let listener = bind(&service, address).await?;
    let bound = listener.local_addr()?;
    let handle = serve(service, listener);
    info!(address = %bound, "canvas render origin listening");
    Ok((bound, handle))
}

/// Bind the render origin for a server that will use the app's TLS
/// certificate, loaded later in startup. Preview links use `https://` from
/// now on; the caller that loads the certificate takes the listener with
/// [`CanvasService::take_render_listener`] and serves [`router`] on it.
pub async fn bind_for_tls(service: &CanvasService, address: SocketAddr) -> Result<SocketAddr> {
    let listener = bind(service, address).await?;
    let bound = listener.local_addr()?;
    service.set_render_tls(true);
    service.park_render_listener(listener);
    Ok(bound)
}

fn finish(mut response: Response, policy: &str) -> Response {
    let headers = response.headers_mut();
    apply_common_headers(headers);
    apply_policy(headers, policy);
    response
}

fn not_found() -> Response {
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(antre_metrics::canvas::REQUESTS_REJECTED_TOTAL).increment(1);
    finish(
        (StatusCode::NOT_FOUND, "not found").into_response(),
        ASSET_POLICY,
    )
}

fn error_response(error: &Error) -> Response {
    if error.is_client_error() || error.is_not_found() {
        debug!(%error, "render origin request refused");
        return not_found();
    }
    warn!(%error, "render origin request failed");
    finish(
        (StatusCode::INTERNAL_SERVER_ERROR, "error").into_response(),
        ASSET_POLICY,
    )
}

fn host(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
}

fn base_for(state: &RenderState, headers: &HeaderMap) -> Option<RenderBase> {
    if state.mount == Mount::AppPort {
        return RenderBase::app_port(host(headers)?);
    }
    let proxied = headers
        .get(SHELL_ORIGIN_HEADER)
        .and_then(|value| value.to_str().ok());
    let origin = shell_origin(proxied).or_else(|| {
        request_origin(
            state.service.settings.public_url.as_deref(),
            host(headers),
            state.service.render_scheme(),
        )
    })?;
    Some(RenderBase::separate(&origin))
}

/// `frame-ancestors` of a private page: the app's origins only.
fn app_ancestors(state: &RenderState, headers: &HeaderMap) -> String {
    state
        .service
        .settings
        .app
        .ancestors(state.mount, host(headers))
}

fn bytes_response(bytes: Vec<u8>, content_type: &str) -> Response {
    let mut response = Response::new(Body::from(bytes));
    if let Ok(value) = HeaderValue::from_str(content_type) {
        response.headers_mut().insert(header::CONTENT_TYPE, value);
    }
    response
}

async fn vendor_handler(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    match state.service.vendor.get(&name).await {
        Some(file) => finish(bytes_response(file.bytes, file.content_type), ASSET_POLICY),
        None => not_found(),
    }
}

async fn design_root_redirect(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Response {
    // Relative asset URLs only resolve under the trailing slash.
    let prefix = state.mount.prefix();
    finish(
        Redirect::permanent(&format!("{prefix}/d/{token}/")).into_response(),
        ASSET_POLICY,
    )
}

async fn design_index_handler(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> Response {
    serve_design_file(&state, &token, ENTRY_FILE, &headers).await
}

async fn design_file_handler(
    State(state): State<AppState>,
    Path((token, path)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let path = if path.is_empty() || path.ends_with('/') {
        format!("{path}{ENTRY_FILE}")
    } else {
        path
    };
    serve_design_file(&state, &token, &path, &headers).await
}

async fn serve_design_file(
    state: &RenderState,
    token: &str,
    path: &str,
    headers: &HeaderMap,
) -> Response {
    #[cfg(feature = "metrics")]
    let started = std::time::Instant::now();
    let service = &state.service;
    let Ok(claims) = service.verify_token(token) else {
        return not_found();
    };
    let Some(base) = base_for(state, headers) else {
        return not_found();
    };
    let file = match service.serve_file(&claims, path).await {
        Ok(file) => file,
        Err(error) => return error_response(&error),
    };
    #[cfg(feature = "metrics")]
    antre_metrics::histogram!(antre_metrics::canvas::CONTENT_SIZE_BYTES)
        .record(file.bytes.len() as f64);
    let policy = if file.is_html {
        let design_path = format!("d/{token}/");
        let ancestors = app_ancestors(state, headers);
        design_policy(&CspOptions {
            base: &base,
            design_path: Some(&design_path),
            extra_script_sources: &service.settings.script_sources,
            allow_eval: service.settings.allow_eval,
            framing: Framing::Sources(&ancestors),
            connect_sources: &[],
            resource_sources: &[],
        })
    } else {
        ASSET_POLICY.to_string()
    };
    let bytes = if file.is_html {
        with_bridge(file.bytes)
    } else {
        file.bytes
    };
    let mut response = finish(bytes_response(bytes, &file.content_type), &policy);
    if is_font(&file.content_type) {
        // Fonts are fetched in CORS mode and the sandboxed page's origin is
        // opaque (`Origin: null`).
        response.headers_mut().insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("*"),
        );
    }
    #[cfg(feature = "metrics")]
    antre_metrics::histogram!(antre_metrics::canvas::PAGE_SERVE_DURATION_SECONDS)
        .record(started.elapsed().as_secs_f64());
    response
}

/// Previewed HTML with the bridge script; non-UTF-8 documents are served
/// unchanged rather than corrupted.
fn with_bridge(bytes: Vec<u8>) -> Vec<u8> {
    match String::from_utf8(bytes) {
        Ok(html) => inject_bridge(&html).into_bytes(),
        Err(error) => error.into_bytes(),
    }
}

async fn frame_root_redirect(State(state): State<AppState>, Path(token): Path<String>) -> Response {
    let prefix = state.mount.prefix();
    finish(
        Redirect::permanent(&format!("{prefix}/f/{token}/")).into_response(),
        ASSET_POLICY,
    )
}

async fn frame_handler(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> Response {
    let service = &state.service;
    let frame = match service.frame_for_token(&token) {
        Ok(frame) => frame,
        Err(error) => return error_response(&error),
    };
    let Some(base) = base_for(&state, &headers) else {
        return not_found();
    };
    let (body, network) = match frame.kind {
        FrameKind::Artifact => (inject_bridge(&frame.html), None),
        FrameKind::McpApp => (frame.html.clone(), Some(&frame.network)),
    };
    let ancestors = app_ancestors(&state, &headers);
    let policy = design_policy(&CspOptions {
        base: &base,
        design_path: None,
        extra_script_sources: &service.settings.script_sources,
        allow_eval: service.settings.allow_eval,
        framing: Framing::Sources(&ancestors),
        connect_sources: network.map_or(&[], |network| &network.connect_domains),
        resource_sources: network.map_or(&[], |network| &network.resource_domains),
    });
    finish(
        bytes_response(body.into_bytes(), "text/html; charset=utf-8"),
        &policy,
    )
}

fn is_font(content_type: &str) -> bool {
    content_type.starts_with("font/") || content_type == "application/vnd.ms-fontobject"
}

#[derive(Debug, Deserialize)]
struct AccessQuery {
    k: Option<String>,
}

fn valid_access_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 128
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn escape_attr(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

async fn published_wrapper_handler(
    State(state): State<AppState>,
    Path(share_id): Path<String>,
    Query(query): Query<AccessQuery>,
    headers: HeaderMap,
) -> Response {
    let key = query.k.as_deref().filter(|key| valid_access_key(key));
    let Some(base) = base_for(&state, &headers) else {
        return not_found();
    };
    let snapshot = match state.service.published(&share_id, key).await {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => return not_found(),
        Err(error) => return error_response(&error),
    };
    let content_path = base.path(&format!("/p/{share_id}/content"));
    let content_url = match key {
        Some(key) => format!("{content_path}?k={key}"),
        None => content_path,
    };
    let title = escape_attr(&snapshot.title);
    let body = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
<meta name=\"robots\" content=\"noindex, nofollow\">\
<title>{title}</title><style>\
html,body{{margin:0;height:100%;font:13px/1.4 system-ui,sans-serif}}\
body{{display:flex;flex-direction:column}}\
.notice{{padding:6px 12px;background:#1f2937;color:#f9fafb}}\
iframe{{flex:1;border:0;width:100%}}</style></head><body>\
<div class=\"notice\" role=\"note\">Shared design generated by an AI assistant \
(version {version}). Do not enter passwords or personal information.</div>\
<iframe sandbox=\"{SANDBOX_FLAGS}\" referrerpolicy=\"no-referrer\" title=\"{title}\" \
src=\"{src}\"></iframe></body></html>",
        version = snapshot.version,
        src = escape_attr(&content_url),
    );
    // Public links may be embedded anywhere; a private one (opened with its
    // access key) only by the app.
    let ancestors = match key {
        Some(_) => app_ancestors(&state, &headers),
        None => "*".to_string(),
    };
    let policy = format!(
        "default-src 'none'; style-src 'unsafe-inline'; frame-src {origin}; \
         base-uri 'none'; form-action 'none'; frame-ancestors {ancestors}",
        origin = base.origin,
    );
    finish(
        bytes_response(body.into_bytes(), "text/html; charset=utf-8"),
        &policy,
    )
}

async fn published_content_handler(
    State(state): State<AppState>,
    Path(share_id): Path<String>,
    Query(query): Query<AccessQuery>,
    headers: HeaderMap,
) -> Response {
    if !valid_share_id(&share_id) {
        return not_found();
    }
    let key = query.k.as_deref().filter(|key| valid_access_key(key));
    let Some(base) = base_for(&state, &headers) else {
        return not_found();
    };
    let service = &state.service;
    let snapshot = match service.published(&share_id, key).await {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => return not_found(),
        Err(error) => return error_response(&error),
    };
    let policy = design_policy(&CspOptions {
        base: &base,
        design_path: None,
        extra_script_sources: &service.settings.script_sources,
        allow_eval: service.settings.allow_eval,
        framing: Framing::Sources(&base.origin),
        connect_sources: &[],
        resource_sources: &[],
    });
    finish(
        bytes_response(snapshot.html.into_bytes(), "text/html; charset=utf-8"),
        &policy,
    )
}

#[cfg(test)]
#[path = "server_tests.rs"]
mod tests;
