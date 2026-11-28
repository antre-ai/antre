//! Where a render page is served from, and which origins may frame it.
//!
//! Render pages are served in two places: on the separate render origin
//! (its own port or hostname), and on the app port under [`APP_PORT_PREFIX`],
//! which works behind any reverse proxy. CSP sources differ between the two.

use crate::csp::VENDOR_PREFIX;

/// Path prefix of the render routes on the app port.
pub const APP_PORT_PREFIX: &str = "/_render";

/// Which listener serves a render route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mount {
    /// The separate render origin, routes at its root.
    Separate,
    /// The app's own port, routes under [`APP_PORT_PREFIX`].
    AppPort,
}

impl Mount {
    #[must_use]
    pub fn prefix(self) -> &'static str {
        match self {
            Self::Separate => "",
            Self::AppPort => APP_PORT_PREFIX,
        }
    }
}

/// CSP sources describing where a render page is served from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderBase {
    /// Sources matching the page's own origin (`frame-src` of the published
    /// wrapper, `frame-ancestors` of published content).
    pub origin: String,
    /// Source of the render routes, ending with `/`: images, styles, fonts and
    /// media may load from under it, and a design's own scripts from its
    /// `d/<token>/` subpath.
    pub files: String,
    /// Source of the vendored scripts, ending with `/`.
    pub vendor: String,
    pub mount: Mount,
}

impl RenderBase {
    /// The separate render origin as the browser sees it
    /// (`https://127.0.0.1:18790`).
    #[must_use]
    pub fn separate(origin: &str) -> Self {
        Self {
            origin: origin.to_string(),
            files: format!("{origin}/"),
            vendor: format!("{origin}{VENDOR_PREFIX}"),
            mount: Mount::Separate,
        }
    }

    /// The app port, reached with `host` (the request's `Host` header).
    /// Sources are scheme-less so they follow the scheme the browser used,
    /// even behind a TLS-terminating proxy. CSP cannot name an IPv6 literal:
    /// those fall back to `'self'`, which allows the whole app origin.
    #[must_use]
    pub fn app_port(host: &str) -> Option<Self> {
        let host = valid_host(host)?;
        let (files, vendor) = if host.starts_with('[') {
            ("'self'".to_string(), "'self'".to_string())
        } else {
            (
                format!("{host}{APP_PORT_PREFIX}/"),
                format!("{host}{VENDOR_PREFIX}"),
            )
        };
        Some(Self {
            origin: self_and(Some(host)),
            files,
            vendor,
            mount: Mount::AppPort,
        })
    }

    /// Path of a render route under this mount (`/d/x/` → `/_render/d/x/`).
    #[must_use]
    pub fn path(&self, route: &str) -> String {
        format!("{}{route}", self.mount.prefix())
    }
}

/// A `Host` header value safe to put in a CSP source, or `None`.
#[must_use]
pub fn valid_host(host: &str) -> Option<&str> {
    let host = host.trim();
    let valid = !host.is_empty()
        && host.len() <= 255
        && host.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b':' | b'[' | b']')
        });
    valid.then_some(host)
}

fn self_and(host: Option<&str>) -> String {
    match host.filter(|host| !host.starts_with('[')) {
        Some(host) => format!("'self' {host}"),
        None => "'self'".to_string(),
    }
}

const LOOPBACK_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];

/// What the render server knows about the app's own origin.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AppOrigin {
    /// Port the app listens on.
    pub port: Option<u16>,
    /// Public origin of the app (`server.external_url`).
    pub external_url: Option<String>,
}

impl AppOrigin {
    /// `frame-ancestors` sources of a private page: the app's origins only.
    ///
    /// On the app port that is the page's own origin. On the separate origin
    /// it is the request's host name on the app port (with every loopback
    /// spelling, since the UI may use any of them), plus the public origin.
    #[must_use]
    pub fn ancestors(&self, mount: Mount, host: Option<&str>) -> String {
        let host = host.and_then(valid_host);
        let mut sources = match mount {
            Mount::AppPort => vec![self_and(host)],
            Mount::Separate => self.separate_ancestors(host),
        };
        sources.extend(self.external_url.clone());
        if sources.is_empty() {
            sources.push("'self'".to_string());
        }
        sources.join(" ")
    }

    fn separate_ancestors(&self, host: Option<&str>) -> Vec<String> {
        let (Some(port), Some(name)) = (self.port, host.and_then(crate::csp::host_without_port))
        else {
            return Vec::new();
        };
        let names: Vec<&str> = if LOOPBACK_HOSTS.contains(&name) {
            // CSP cannot name `[::1]`; an IPv6 loopback UI needs external_url.
            LOOPBACK_HOSTS[..2].to_vec()
        } else if name.starts_with('[') {
            Vec::new()
        } else {
            vec![name]
        };
        // Both schemes: the desktop shell serves the page under its own
        // scheme, which a scheme-less source would not match.
        names
            .into_iter()
            .flat_map(|name| ["http", "https"].map(|scheme| format!("{scheme}://{name}:{port}")))
            .collect()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn separate_base_covers_the_whole_origin() {
        let base = RenderBase::separate("https://box.lan:4001");
        assert_eq!(base.files, "https://box.lan:4001/");
        assert_eq!(base.vendor, "https://box.lan:4001/_vendor/");
        assert_eq!(base.path("/d/tok/"), "/d/tok/");
    }

    #[test]
    fn app_port_base_is_scheme_less_and_limited_to_render_paths() {
        let base = RenderBase::app_port("antre.example.com").unwrap();
        assert_eq!(base.origin, "'self' antre.example.com");
        assert_eq!(base.files, "antre.example.com/_render/");
        assert_eq!(base.vendor, "antre.example.com/_vendor/");
        assert_eq!(base.path("/d/tok/"), "/_render/d/tok/");
        let ipv6 = RenderBase::app_port("[::1]:4000").unwrap();
        assert_eq!(ipv6.origin, "'self'");
        assert_eq!(ipv6.files, "'self'");
        assert!(RenderBase::app_port("a; script-src *").is_none());
        assert!(RenderBase::app_port("").is_none());
    }

    #[test]
    fn private_pages_are_framed_by_the_app_only() {
        let app = AppOrigin {
            port: Some(4000),
            external_url: Some("https://antre.example.com".into()),
        };
        assert_eq!(
            app.ancestors(Mount::AppPort, Some("box.lan:4000")),
            "'self' box.lan:4000 https://antre.example.com"
        );
        assert_eq!(
            app.ancestors(Mount::Separate, Some("box.lan:4001")),
            "http://box.lan:4000 https://box.lan:4000 https://antre.example.com"
        );
        let loopback = AppOrigin {
            port: Some(4000),
            external_url: None,
        }
        .ancestors(Mount::Separate, Some("127.0.0.1:4001"));
        assert_eq!(
            loopback,
            "http://localhost:4000 https://localhost:4000 http://127.0.0.1:4000 https://127.0.0.1:4000"
        );
        assert_eq!(
            AppOrigin::default().ancestors(Mount::Separate, Some("evil; x")),
            "'self'"
        );
        assert!(!loopback.contains('*'));
    }
}
