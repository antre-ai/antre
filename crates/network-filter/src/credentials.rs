//! Proxy credentials that tell the proxy which session a sandboxed request
//! comes from.
//!
//! Each session gets a random token. Its sandbox reaches the proxy through
//! `http://antre:<token>@host:port`, so clients send the token in
//! `Proxy-Authorization`. A request without a known token belongs to no
//! session: only the configured list applies to it.

use std::{
    collections::HashMap,
    sync::{OnceLock, RwLock},
};

/// User name in the proxy URL. Only the password (the token) is checked.
pub const PROXY_USER: &str = "antre";

#[derive(Default)]
struct Tables {
    session_by_token: HashMap<String, String>,
    token_by_session: HashMap<String, String>,
    session_by_sandbox: HashMap<String, String>,
}

/// Tokens of the sessions whose sandboxes may use the proxy.
#[derive(Default)]
pub struct ProxyCredentials {
    tables: RwLock<Tables>,
}

fn new_token() -> String {
    // Two v4 UUIDs: 244 random bits from the OS generator.
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

impl ProxyCredentials {
    /// Record that the sandbox `sandbox_key` runs for `session_key`, and
    /// give the session a token if it has none.
    pub fn register_sandbox(&self, sandbox_key: &str, session_key: &str) {
        {
            let tables = self.tables.read().unwrap_or_else(|e| e.into_inner());
            if tables
                .session_by_sandbox
                .get(sandbox_key)
                .map(String::as_str)
                == Some(session_key)
                && tables.token_by_session.contains_key(session_key)
            {
                return;
            }
        }
        let mut tables = self.tables.write().unwrap_or_else(|e| e.into_inner());
        if tables
            .session_by_sandbox
            .get(sandbox_key)
            .map(String::as_str)
            != Some(session_key)
        {
            tables
                .session_by_sandbox
                .insert(sandbox_key.to_string(), session_key.to_string());
        }
        if !tables.token_by_session.contains_key(session_key) {
            let token = new_token();
            tables
                .session_by_token
                .insert(token.clone(), session_key.to_string());
            tables
                .token_by_session
                .insert(session_key.to_string(), token);
        }
    }

    /// The token a command in the sandbox `sandbox_key` sends to the proxy.
    #[must_use]
    pub fn token_for_sandbox(&self, sandbox_key: &str) -> Option<String> {
        let tables = self.tables.read().unwrap_or_else(|e| e.into_inner());
        let session = tables.session_by_sandbox.get(sandbox_key)?;
        tables.token_by_session.get(session).cloned()
    }

    /// The session a token belongs to.
    #[must_use]
    pub fn session_for_token(&self, token: &str) -> Option<String> {
        let tables = self.tables.read().unwrap_or_else(|e| e.into_inner());
        tables.session_by_token.get(token).cloned()
    }

    /// Revoke a session's token and forget its sandboxes.
    pub fn forget_session(&self, session_key: &str) {
        let mut tables = self.tables.write().unwrap_or_else(|e| e.into_inner());
        if let Some(token) = tables.token_by_session.remove(session_key) {
            tables.session_by_token.remove(&token);
        }
        tables
            .session_by_sandbox
            .retain(|_, session| session != session_key);
    }
}

/// The process-wide credentials, shared by the sandbox backends that inject
/// them and the proxy that checks them.
pub fn registry() -> &'static ProxyCredentials {
    static REGISTRY: OnceLock<ProxyCredentials> = OnceLock::new();
    REGISTRY.get_or_init(ProxyCredentials::default)
}

/// The proxy URL for `host:port`, with the sandbox's token when it has one.
#[must_use]
pub fn proxy_url(host: &str, port: u16, sandbox_key: &str) -> String {
    match registry().token_for_sandbox(sandbox_key) {
        Some(token) => format!("http://{PROXY_USER}:{token}@{host}:{port}"),
        None => format!("http://{host}:{port}"),
    }
}

/// The token in a `Proxy-Authorization: Basic …` header value.
#[must_use]
pub fn token_from_header(value: &str) -> Option<String> {
    use base64::Engine as _;
    let (scheme, encoded) = value.trim().split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .ok()?;
    let decoded = String::from_utf8(decoded).ok()?;
    let (_, token) = decoded.split_once(':')?;
    (!token.is_empty()).then(|| token.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, base64::Engine as _};

    fn basic(credentials: &str) -> String {
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(credentials)
        )
    }

    #[test]
    fn each_session_gets_its_own_token() {
        let credentials = ProxyCredentials::default();
        credentials.register_sandbox("box-a", "session:a");
        credentials.register_sandbox("box-b", "session:b");
        let token_a = credentials.token_for_sandbox("box-a").unwrap();
        let token_b = credentials.token_for_sandbox("box-b").unwrap();
        assert_ne!(token_a, token_b);
        assert_eq!(token_a.len(), 64);
        assert_eq!(
            credentials.session_for_token(&token_a).as_deref(),
            Some("session:a")
        );
        assert_eq!(
            credentials.session_for_token(&token_b).as_deref(),
            Some("session:b")
        );
    }

    #[test]
    fn registering_again_keeps_the_token() {
        let credentials = ProxyCredentials::default();
        credentials.register_sandbox("box", "session:a");
        let first = credentials.token_for_sandbox("box").unwrap();
        credentials.register_sandbox("box", "session:a");
        assert_eq!(credentials.token_for_sandbox("box").unwrap(), first);
    }

    #[test]
    fn unknown_tokens_and_sandboxes_belong_to_no_session() {
        let credentials = ProxyCredentials::default();
        assert!(credentials.token_for_sandbox("box").is_none());
        assert!(credentials.session_for_token("guess").is_none());
    }

    #[test]
    fn forgetting_a_session_revokes_its_token() {
        let credentials = ProxyCredentials::default();
        credentials.register_sandbox("box", "session:a");
        let token = credentials.token_for_sandbox("box").unwrap();
        credentials.forget_session("session:a");
        assert!(credentials.session_for_token(&token).is_none());
        assert!(credentials.token_for_sandbox("box").is_none());
    }

    #[test]
    fn reads_the_token_from_basic_credentials() {
        assert_eq!(
            token_from_header(&basic("antre:abc123")).as_deref(),
            Some("abc123")
        );
        assert_eq!(
            token_from_header(&format!("  basic {}", basic("x:tok")[6..].trim())).as_deref(),
            Some("tok")
        );
        assert!(token_from_header(&basic("antre:")).is_none());
        assert!(token_from_header(&basic("no-colon")).is_none());
        assert!(token_from_header("Bearer abc").is_none());
        assert!(token_from_header("Basic !!!").is_none());
    }

    #[test]
    fn the_proxy_url_carries_the_sandbox_token() {
        registry().register_sandbox("credentials-test-box", "credentials-test-session");
        let url = proxy_url("host.docker.internal", 18791, "credentials-test-box");
        let token = registry()
            .token_for_sandbox("credentials-test-box")
            .unwrap();
        assert_eq!(
            url,
            format!("http://antre:{token}@host.docker.internal:18791")
        );
        assert_eq!(
            proxy_url("host.docker.internal", 18791, "unknown-box"),
            "http://host.docker.internal:18791"
        );
    }
}
