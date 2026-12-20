//! `antre-render://<port>/...`: the design canvas render origin of a daemon on
//! this machine, served under the shell's own scheme instead of a plain-HTTP
//! port. Requests are proxied to `http://127.0.0.1:<port>`, for the render
//! routes only. The web UI rewrites loopback `http://` preview links to this
//! scheme when `window.__ANTRE_SHELL__.renderScheme` is set.

use std::{sync::OnceLock, time::Duration};

use tauri::http::{Method, Request, Response, StatusCode, header};

pub const SCHEME: &str = "antre-render";
/// Tells the render server the origin the page has here, for its CSP.
const ORIGIN_HEADER: &str = "x-antre-render-origin";
const ROUTES: &[&str] = &["/d/", "/f/", "/p/", "/_vendor/"];
const TIMEOUT: Duration = Duration::from_secs(60);
/// Response headers that describe the proxied connection, not the content.
const HOP_BY_HOP: &[&str] = &[
    "connection",
    "keep-alive",
    "transfer-encoding",
    "set-cookie",
];

/// Script run in every page of the window before its own scripts. It offers
/// the scheme to the pages of a daemon on this machine only (a remote one is
/// reached over its own TLS render origin), and never on Windows, where Tauri
/// maps custom schemes to `http://<scheme>.localhost/` and the port cannot be
/// carried in the host.
#[must_use]
pub fn init_script() -> Option<String> {
    (!cfg!(windows)).then(|| {
        format!(
            r#"if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && location.protocol === "http:")
  window.__ANTRE_SHELL__ = Object.freeze({{ renderScheme: {SCHEME:?} }});"#
        )
    })
}

/// Render port and path (with query) a request maps to, if it is allowed.
fn target(uri: &tauri::http::Uri) -> Option<(u16, String)> {
    if uri.scheme_str() != Some(SCHEME) {
        return None;
    }
    let port: u16 = uri.host()?.parse().ok().filter(|port| *port != 0)?;
    let path = uri.path();
    if path.contains("..") || !ROUTES.iter().any(|route| path.starts_with(route)) {
        return None;
    }
    let path_and_query = uri.path_and_query().map_or(path, |pq| pq.as_str());
    Some((port, path_and_query.to_string()))
}

fn client() -> Option<&'static reqwest::Client> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                // Redirects (`/d/<token>` → `/d/<token>/`) must reach the page
                // so relative URLs resolve against the final address.
                .redirect(reqwest::redirect::Policy::none())
                .timeout(TIMEOUT)
                .build()
                .inspect_err(|error| tracing::error!(%error, "no client for {SCHEME}"))
                .ok()
        })
        .as_ref()
}

fn status_only(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

/// Answer one `antre-render://` request.
pub async fn proxy(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return status_only(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some((port, path)) = target(request.uri()) else {
        return status_only(StatusCode::NOT_FOUND);
    };
    let Some(client) = client() else {
        return status_only(StatusCode::BAD_GATEWAY);
    };
    let upstream = match client
        .request(
            request.method().clone(),
            format!("http://127.0.0.1:{port}{path}"),
        )
        .header(ORIGIN_HEADER, format!("{SCHEME}://{port}"))
        .send()
        .await
    {
        Ok(upstream) => upstream,
        Err(error) => {
            tracing::debug!(%error, port, "render origin unreachable");
            return status_only(StatusCode::BAD_GATEWAY);
        },
    };
    let status = upstream.status();
    let headers = upstream.headers().clone();
    let body = match upstream.bytes().await {
        Ok(body) => body.to_vec(),
        Err(error) => {
            tracing::debug!(%error, port, "render origin response failed");
            return status_only(StatusCode::BAD_GATEWAY);
        },
    };
    let mut response = Response::new(body);
    *response.status_mut() = status;
    for (name, value) in &headers {
        if !HOP_BY_HOP.contains(&name.as_str()) && name != header::CONTENT_LENGTH {
            response.headers_mut().append(name, value.clone());
        }
    }
    response
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn uri(raw: &str) -> tauri::http::Uri {
        raw.parse().unwrap()
    }

    #[test]
    fn maps_render_routes_on_a_port() {
        assert_eq!(
            target(&uri("antre-render://4000/d/tok/index.html?x=1")),
            Some((4000, "/d/tok/index.html?x=1".to_string()))
        );
        assert_eq!(
            target(&uri("antre-render://4000/_vendor/tailwind.js")),
            Some((4000, "/_vendor/tailwind.js".to_string()))
        );
    }

    #[test]
    fn refuses_other_hosts_paths_and_schemes() {
        assert_eq!(target(&uri("antre-render://example.com/d/tok/")), None);
        assert_eq!(target(&uri("antre-render://0/d/tok/")), None);
        assert_eq!(target(&uri("antre-render://4000/api/sessions")), None);
        assert_eq!(target(&uri("antre-render://4000/d/../api")), None);
        assert_eq!(target(&uri("https://4000/d/tok/")), None);
    }

    #[test]
    fn only_a_daemon_of_this_machine_gets_the_scheme() {
        let script = init_script();
        assert_eq!(script.is_some(), !cfg!(windows));
        if let Some(script) = script {
            assert!(script.contains("\"antre-render\""));
            assert!(script.starts_with("if ([\"localhost\""));
        }
    }
}
