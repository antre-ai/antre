//! OAuth helpers: redirect URI normalization, Codex CLI token parsing,
//! token import, provider-specific headers, and verification URI building.

use std::path::{Path, PathBuf};

use {
    secrecy::{ExposeSecret, SecretString},
    serde_json::Value,
    tracing::{debug, info},
};

use {
    antre_config::schema::{ExternalCredentialSource, ProvidersConfig},
    antre_oauth::normalize_loopback_redirect,
};

use crate::error::{Error, Result};

// ── Redirect URI normalization ─────────────────────────────────────────────

/// Normalize the `redirect_uri` on a provider `OAuthConfig` loaded via
/// `load_oauth_config` so that loopback values always use the `http`
/// scheme, per RFC 8252 S7.3/S8.3.
///
/// Built-in defaults (e.g. `openai-codex`) already use
/// `http://localhost:1455/auth/callback`, but `load_oauth_config` also
/// reads from `~/.config/antre/oauth_providers.toml` and
/// `ANTRE_OAUTH_{PROVIDER}_REDIRECT_URI`, either of which could
/// accidentally specify `https://localhost`. Without normalization:
///
/// * `callback_port` would parse the port from the HTTPS form and the
///   spawned `CallbackServer` would try to bind on Antre's main TLS
///   port, which is already in use by the gateway.
/// * Strict authorization servers would reject the authorization
///   request with `invalid_redirect_uri`.
///
/// No-op for empty or non-loopback URIs.
pub(crate) fn normalize_loaded_redirect_uri(config: &mut antre_oauth::OAuthConfig) {
    if config.redirect_uri.is_empty() {
        return;
    }
    config.redirect_uri = normalize_loopback_redirect(&config.redirect_uri);
}

// ── Codex CLI auth helpers ─────────────────────────────────────────────────

pub(crate) fn codex_cli_auth_path() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    Some(PathBuf::from(home).join(".codex").join("auth.json"))
}

/// Parse Codex CLI `auth.json` content into `OAuthTokens`.
fn parse_codex_cli_tokens(data: &str) -> Option<antre_oauth::OAuthTokens> {
    let json: Value = serde_json::from_str(data).ok()?;
    let tokens = json.get("tokens")?;
    let access_token = tokens.get("access_token")?.as_str()?.to_string();
    if access_token.trim().is_empty() {
        return None;
    }
    let id_token = tokens
        .get("id_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let account_id = tokens
        .get("account_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let refresh_token = tokens
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    Some(antre_oauth::OAuthTokens {
        access_token: SecretString::from(access_token),
        refresh_token: refresh_token.map(SecretString::from),
        id_token: id_token.map(SecretString::from),
        account_id,
        expires_at: None,
    })
}

/// The Codex CLI's tokens in `path`. Read only with the user's consent: an
/// explicit import, or `[providers] external_credentials`.
pub(crate) fn read_codex_cli_tokens(path: &Path) -> Result<antre_oauth::OAuthTokens> {
    let data = std::fs::read_to_string(path)
        .map_err(|error| Error::external(format!("cannot read {}", path.display()), error))?;
    parse_codex_cli_tokens(&data)
        .ok_or_else(|| Error::message(format!("{} holds no Codex access token", path.display())))
}

/// Say once at startup that a Codex CLI login was found and is not used.
pub fn report_external_credentials(config: &ProvidersConfig) {
    let allowed = config
        .external_credentials
        .contains(&ExternalCredentialSource::CodexCli);
    if allowed || !codex_cli_auth_path().is_some_and(|path| path.exists()) {
        return;
    }
    info!(
        "Codex CLI credentials found in ~/.codex/auth.json; not used without consent. \
         Import them from the providers settings, or allow live use with \
         [providers] external_credentials = [\"codex-cli\"]"
    );
}

// ── Provider-specific OAuth helpers ────────────────────────────────────────

/// Build provider-specific extra headers for device-flow OAuth calls.
pub(crate) fn build_provider_headers(provider: &str) -> Option<reqwest::header::HeaderMap> {
    match provider {
        "kimi-code" => Some(antre_oauth::kimi_headers()),
        _ => None,
    }
}

/// Some providers require visiting a URL that already embeds the user_code.
/// Prefer provider-returned `verification_uri_complete`; otherwise synthesize
/// one for known providers.
pub(crate) fn build_verification_uri_complete(
    provider: &str,
    verification_uri: &str,
    user_code: &str,
    provided_complete: Option<String>,
) -> Option<String> {
    if let Some(complete) = provided_complete
        && !complete.trim().is_empty()
    {
        return Some(complete);
    }

    if provider == "kimi-code" {
        let sep = if verification_uri.contains('?') {
            "&"
        } else {
            "?"
        };
        return Some(format!("{verification_uri}{sep}user_code={user_code}"));
    }

    None
}

/// The GitHub user name a Copilot login belongs to; its token is opaque, so
/// only GitHub can say. Best effort: `None` on any failure.
pub(crate) async fn github_login(client: &reqwest::Client, token: &SecretString) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct GithubUser {
        login: String,
    }
    let response = client
        .get("https://api.github.com/user")
        .header("Authorization", format!("token {}", token.expose_secret()))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "antre")
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .inspect_err(|error| debug!(%error, "GitHub user lookup failed"))
        .ok()?;
    if !response.status().is_success() {
        debug!(status = %response.status(), "GitHub user lookup refused");
        return None;
    }
    response
        .json::<GithubUser>()
        .await
        .ok()
        .map(|user| user.login)
        .filter(|login| !login.trim().is_empty())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn make_oauth_config(redirect_uri: &str) -> antre_oauth::OAuthConfig {
        antre_oauth::OAuthConfig {
            client_id: "client".into(),
            client_secret: None,
            auth_url: "https://example.com/authorize".into(),
            token_url: "https://example.com/token".into(),
            redirect_uri: redirect_uri.into(),
            resource: None,
            scopes: Vec::new(),
            extra_auth_params: Vec::new(),
            device_flow: false,
        }
    }

    #[test]
    fn normalize_loaded_redirect_uri_rewrites_https_localhost() {
        let mut config = make_oauth_config("https://localhost:1455/auth/callback");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "http://localhost:1455/auth/callback");
    }

    #[test]
    fn normalize_loaded_redirect_uri_rewrites_https_ipv4_loopback() {
        let mut config = make_oauth_config("https://127.0.0.1:1455/auth/callback");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "http://127.0.0.1:1455/auth/callback");
    }

    #[test]
    fn normalize_loaded_redirect_uri_rewrites_https_ipv6_loopback() {
        let mut config = make_oauth_config("https://[::1]:1455/auth/callback");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "http://[::1]:1455/auth/callback");
    }

    #[test]
    fn normalize_loaded_redirect_uri_preserves_http_scheme() {
        let mut config = make_oauth_config("http://localhost:1455/auth/callback");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "http://localhost:1455/auth/callback");
    }

    #[test]
    fn normalize_loaded_redirect_uri_preserves_real_hostname() {
        let mut config = make_oauth_config("https://antre.lan/auth/callback");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "https://antre.lan/auth/callback");
    }

    #[test]
    fn normalize_loaded_redirect_uri_no_op_on_empty_string() {
        let mut config = make_oauth_config("");
        normalize_loaded_redirect_uri(&mut config);
        assert_eq!(config.redirect_uri, "");
    }

    /// Regression guard for the full integration path.
    #[test]
    fn loaded_openai_codex_redirect_parses_to_http_loopback() {
        use antre_oauth::load_oauth_config;
        let mut config = load_oauth_config("openai-codex").expect("openai-codex should exist");
        normalize_loaded_redirect_uri(&mut config);
        let parsed = url::Url::parse(&config.redirect_uri).expect("parsable URL");
        assert_eq!(parsed.scheme(), "http");
        assert_eq!(parsed.host_str(), Some("localhost"));
    }

    #[test]
    fn verification_uri_complete_prefers_provider_payload() {
        let complete = build_verification_uri_complete(
            "kimi-code",
            "https://auth.kimi.com/device",
            "ABCD-1234",
            Some("https://auth.kimi.com/device?user_code=ABCD-1234".into()),
        );
        assert_eq!(
            complete.as_deref(),
            Some("https://auth.kimi.com/device?user_code=ABCD-1234")
        );
    }

    #[test]
    fn verification_uri_complete_synthesizes_for_kimi() {
        let complete = build_verification_uri_complete(
            "kimi-code",
            "https://auth.kimi.com/device",
            "ABCD-1234",
            None,
        );
        assert_eq!(
            complete.as_deref(),
            Some("https://auth.kimi.com/device?user_code=ABCD-1234")
        );
    }

    #[test]
    fn verification_uri_complete_synthesizes_with_existing_query() {
        let complete = build_verification_uri_complete(
            "kimi-code",
            "https://auth.kimi.com/device?lang=en",
            "ABCD-1234",
            None,
        );
        assert_eq!(
            complete.as_deref(),
            Some("https://auth.kimi.com/device?lang=en&user_code=ABCD-1234")
        );
    }

    #[test]
    fn provider_headers_include_kimi_device_headers() {
        let headers = build_provider_headers("kimi-code").expect("expected kimi-code headers");
        assert!(headers.get("X-Msh-Platform").is_some());
        assert!(headers.get("X-Msh-Device-Id").is_some());
    }

    #[test]
    fn provider_headers_are_none_for_non_kimi() {
        assert!(build_provider_headers("github-copilot").is_none());
    }

    #[test]
    fn codex_cli_tokens_are_read_from_its_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("auth.json");
        std::fs::write(
            &path,
            r#"{"tokens":{"access_token":"at","refresh_token":"rt","account_id":"acc"}}"#,
        )
        .unwrap();
        let tokens = read_codex_cli_tokens(&path).unwrap();
        assert_eq!(tokens.access_token.expose_secret(), "at");
        assert_eq!(tokens.account_id.as_deref(), Some("acc"));
    }

    #[test]
    fn unusable_codex_cli_files_are_reported() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_codex_cli_tokens(&dir.path().join("missing.json")).is_err());
        let path = dir.path().join("auth.json");
        for content in [
            r#"{"tokens":{"access_token":""}}"#,
            r#"{"not_tokens":true}"#,
            "{",
        ] {
            std::fs::write(&path, content).unwrap();
            let error = read_codex_cli_tokens(&path).unwrap_err().to_string();
            assert!(error.contains("no Codex access token"), "{error}");
        }
    }
}
