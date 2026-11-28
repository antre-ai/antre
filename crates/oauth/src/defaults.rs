use std::collections::HashMap;

use crate::{config_dir::antre_config_dir, types::OAuthConfig};

/// Default OAuth configurations for known providers.
fn builtin_defaults() -> HashMap<String, OAuthConfig> {
    let mut m = HashMap::new();
    // GitHub Copilot uses device flow (handled by the provider itself),
    // but we store a config entry so `load_oauth_config` returns Some
    // and the gateway recognises it as an OAuth provider.
    m.insert("github-copilot".into(), OAuthConfig {
        client_id: "Iv1.b507a08c87ecfe98".into(),
        client_secret: None,
        auth_url: "https://github.com/login/device/code".into(),
        token_url: "https://github.com/login/oauth/access_token".into(),
        redirect_uri: String::new(),
        resource: None,
        scopes: vec![],
        extra_auth_params: vec![],
        device_flow: true,
    });
    m.insert("kimi-code".into(), OAuthConfig {
        client_id: "17e5f671-d194-4dfb-9706-5516cb48c098".into(),
        client_secret: None,
        auth_url: "https://auth.kimi.com/api/oauth/device_authorization".into(),
        token_url: "https://auth.kimi.com/api/oauth/token".into(),
        redirect_uri: String::new(),
        resource: None,
        scopes: vec![],
        extra_auth_params: vec![],
        device_flow: true,
    });
    m.insert("openai-codex".into(), OAuthConfig {
        client_id: "app_EMoamEEZ73f0CkXaXp7hrann".into(),
        client_secret: None,
        auth_url: "https://auth.openai.com/oauth/authorize".into(),
        token_url: "https://auth.openai.com/oauth/token".into(),
        redirect_uri: "http://localhost:1455/auth/callback".into(),
        resource: None,
        scopes: vec![
            "openid".into(),
            "profile".into(),
            "email".into(),
            "offline_access".into(),
        ],
        extra_auth_params: vec![
            ("id_token_add_organizations".into(), "true".into()),
            ("codex_cli_simplified_flow".into(), "true".into()),
        ],
        device_flow: false,
    });
    m
}

/// Path to the OAuth providers config file. A legacy `oauth_providers.json`
/// next to it is converted on first read.
fn config_path() -> std::path::PathBuf {
    antre_config_dir().join(antre_config::human_file::OAUTH_PROVIDERS_FILE)
}

fn file_overrides(path: &std::path::Path) -> HashMap<String, OAuthConfig> {
    match antre_config::human_file::load(path) {
        Ok(overrides) => overrides.unwrap_or_default(),
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "ignoring unreadable OAuth provider overrides");
            HashMap::new()
        },
    }
}

/// Load the OAuth config for a provider.
///
/// Priority:
/// 1. User config file (`~/.config/antre/oauth_providers.toml`)
/// 2. Environment variables (`ANTRE_OAUTH_{PROVIDER}_CLIENT_ID`, etc.)
/// 3. Built-in defaults
pub fn load_oauth_config(provider: &str) -> Option<OAuthConfig> {
    // Start from builtin defaults
    let mut config = builtin_defaults().remove(provider)?;

    // Override from config file
    if let Some(file_config) = file_overrides(&config_path()).remove(provider) {
        config = file_config;
    }

    // Override individual fields from env vars
    let env_prefix = format!("ANTRE_OAUTH_{}_", provider.to_uppercase().replace('-', "_"));
    if let Ok(v) = std::env::var(format!("{env_prefix}CLIENT_ID")) {
        config.client_id = v;
    }
    if let Ok(v) = std::env::var(format!("{env_prefix}AUTH_URL")) {
        config.auth_url = v;
    }
    if let Ok(v) = std::env::var(format!("{env_prefix}TOKEN_URL")) {
        config.token_url = v;
    }
    if let Ok(v) = std::env::var(format!("{env_prefix}REDIRECT_URI")) {
        config.redirect_uri = v;
    }

    Some(config)
}

/// The callback port for a provider config (parsed from redirect_uri).
pub fn callback_port(config: &OAuthConfig) -> u16 {
    url::Url::parse(&config.redirect_uri)
        .ok()
        .and_then(|u| u.port())
        .unwrap_or(1455)
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overrides_load_from_toml_and_migrate_from_json() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("oauth_providers.toml");
        assert!(file_overrides(&path).is_empty());

        std::fs::write(
            tmp.path().join("oauth_providers.json"),
            r#"{"custom":{"client_id":"id","auth_url":"https://a/auth","token_url":"https://a/token","redirect_uri":"http://localhost:1999/cb","scopes":["x"],"extra_auth_params":[["k","v"]],"device_flow":false}}"#,
        )
        .unwrap();
        let custom = file_overrides(&path).remove("custom").unwrap();
        assert_eq!(custom.client_id, "id");
        assert_eq!(callback_port(&custom), 1999);
        assert!(path.exists());
        assert!(tmp.path().join("oauth_providers.json.bak").exists());
        assert_eq!(file_overrides(&path)["custom"].extra_auth_params, vec![(
            "k".to_string(),
            "v".to_string()
        )]);

        std::fs::write(&path, "not toml [").unwrap();
        assert!(file_overrides(&path).is_empty());
    }

    #[test]
    fn load_github_copilot_config() {
        let config = load_oauth_config("github-copilot").expect("should have github-copilot");
        assert_eq!(config.client_id, "Iv1.b507a08c87ecfe98");
        assert!(config.device_flow);
        assert!(config.redirect_uri.is_empty());
        assert_eq!(config.auth_url, "https://github.com/login/device/code");
        assert_eq!(
            config.token_url,
            "https://github.com/login/oauth/access_token"
        );
    }

    #[test]
    fn load_openai_codex_config() {
        let config = load_oauth_config("openai-codex").expect("should have openai-codex");
        assert!(!config.device_flow);
        assert!(!config.redirect_uri.is_empty());
    }

    #[test]
    fn load_kimi_code_config() {
        let config = load_oauth_config("kimi-code").expect("should have kimi-code");
        assert_eq!(config.client_id, "17e5f671-d194-4dfb-9706-5516cb48c098");
        assert!(config.device_flow);
        assert!(config.redirect_uri.is_empty());
        assert_eq!(
            config.auth_url,
            "https://auth.kimi.com/api/oauth/device_authorization"
        );
        assert_eq!(config.token_url, "https://auth.kimi.com/api/oauth/token");
    }

    #[test]
    fn load_unknown_provider_returns_none() {
        assert!(load_oauth_config("nonexistent-provider").is_none());
    }

    #[test]
    fn callback_port_empty_redirect_uri() {
        let config = load_oauth_config("github-copilot").unwrap();
        // Empty redirect_uri should return default port
        assert_eq!(callback_port(&config), 1455);
    }

    #[test]
    fn callback_port_with_redirect_uri() {
        let config = load_oauth_config("openai-codex").unwrap();
        assert_eq!(callback_port(&config), 1455);
    }
}
