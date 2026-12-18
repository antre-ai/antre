//! Configuration helpers: API key resolution, model list normalization.

use std::collections::{HashMap, HashSet};

use {
    antre_config::schema::ProvidersConfig,
    secrecy::{ExposeSecret, SecretString},
};

use crate::{model_id::configured_model_for_provider, registry::lead_account};

/// Resolve an env value from overrides or process environment.
pub(crate) fn env_value(env_overrides: &HashMap<String, String>, key: &str) -> Option<String> {
    antre_config::env_value_with_overrides(env_overrides, key)
}

/// The key of the account `provider` uses, with resolved accounts: empty for
/// a server that asks for none, `None` when the account is a login or a
/// setup-token, or when there is no account.
fn account_key(config: &ProvidersConfig, provider: &str) -> Option<SecretString> {
    let account = lead_account(config, provider)?;
    if account.oauth || account.setup_token.is_some() {
        return None;
    }
    Some(
        account
            .api_key
            .clone()
            .unwrap_or_else(|| SecretString::from(String::new())),
    )
}

/// Resolve an API key from config (Secret) or environment variable,
/// keeping the value wrapped in `SecretString` to avoid leaking it. With
/// resolved accounts the account's key is the only one used: the variables
/// are accounts too, and one the user disabled must not come back here.
pub(crate) fn resolve_api_key(
    config: &ProvidersConfig,
    provider: &str,
    env_key: &str,
    env_overrides: &HashMap<String, String>,
) -> Option<SecretString> {
    if config.accounts_resolved {
        return account_key(config, provider);
    }
    config
        .get(provider)
        .and_then(|e| e.api_key.clone())
        .or_else(|| env_value(env_overrides, env_key).map(SecretString::from))
        .or_else(|| antre_config::generic_provider_api_key_from_env(provider, env_overrides))
        .filter(|s| !s.expose_secret().is_empty())
}

/// Resolve the key of an OpenAI-compatible provider. Local ones don't need a
/// key and get a dummy value; Gemini accepts both `GEMINI_API_KEY` and
/// `GOOGLE_API_KEY`.
pub(crate) fn resolve_compat_api_key(
    config: &ProvidersConfig,
    provider: &str,
    env_key: &str,
    requires_api_key: bool,
    env_overrides: &HashMap<String, String>,
) -> Option<SecretString> {
    let key = resolve_api_key(config, provider, env_key, env_overrides);
    if key.is_some() {
        return key;
    }
    if !requires_api_key {
        return Some(SecretString::from(provider));
    }
    if provider == "gemini" && !config.accounts_resolved {
        return env_value(env_overrides, "GOOGLE_API_KEY").map(SecretString::from);
    }
    None
}

/// The Anthropic credential of the account `name` uses. A
/// setup-token that is not allowed leaves nothing: no other credential may
/// stand in for it.
fn account_anthropic_auth(
    config: &ProvidersConfig,
    name: &str,
) -> Option<crate::anthropic::AnthropicAuth> {
    let auth = match lead_account(config, name)?.setup_token.clone() {
        Some(token) => crate::anthropic::AnthropicAuth::setup_token(token),
        None => crate::anthropic::AnthropicAuth::from_single(account_key(config, name)?),
    };
    gate_subscription_token(auth, config.allow_claude_subscription_tokens, name)
}

/// Drop a subscription setup-token unless the user opted in with
/// `providers.allow_claude_subscription_tokens`. Anthropic's consumer terms
/// reportedly forbid subscription OAuth in third-party apps (see
/// `plans/research/providers-inventory.md` §1), so API keys stay the default.
fn gate_subscription_token(
    auth: crate::anthropic::AnthropicAuth,
    allowed: bool,
    provider: &str,
) -> Option<crate::anthropic::AnthropicAuth> {
    if !auth.is_subscription_token() {
        return Some(auth);
    }
    if allowed {
        tracing::warn!(
            provider,
            "using a Claude subscription setup-token; Anthropic's terms may not allow it in third-party apps and requests can be rejected"
        );
        return Some(auth);
    }
    tracing::warn!(
        provider,
        "ignoring Claude subscription setup-token: set providers.allow_claude_subscription_tokens = true to use it (Anthropic's terms may not allow it in third-party apps); use an API key instead"
    );
    None
}

/// Resolve Anthropic credentials for a `custom-*` provider whose
/// `wire_api = "anthropic"`. Each instance gets its own credential, making
/// several Claude accounts selectable as separate providers:
///
/// 1. `setup_token`: a subscription setup-token (opt-in).
/// 2. `api_key`: a single API key or setup-token (detected by `sk-ant-oat`).
///
/// As with other custom providers, credentials come from the config entry or
/// `provider_keys.json`, not from a per-provider env var.
pub(crate) fn resolve_custom_anthropic_auth(
    config: &ProvidersConfig,
    name: &str,
    entry: &antre_config::schema::ProviderEntry,
) -> Option<crate::anthropic::AnthropicAuth> {
    if config.accounts_resolved {
        return account_anthropic_auth(config, name);
    }
    let allowed = config.allow_claude_subscription_tokens;
    if let Some(token) = entry
        .setup_token
        .clone()
        .filter(|token| !token.expose_secret().is_empty())
        && let Some(auth) = gate_subscription_token(
            crate::anthropic::AnthropicAuth::setup_token(token),
            allowed,
            name,
        )
    {
        return Some(auth);
    }

    entry
        .api_key
        .clone()
        .filter(|key| !key.expose_secret().is_empty())
        .map(crate::anthropic::AnthropicAuth::from_single)
        .and_then(|auth| gate_subscription_token(auth, allowed, name))
}

/// Resolve Anthropic credentials, in precedence order. Setup-token sources
/// are skipped unless `providers.allow_claude_subscription_tokens` is set:
///
/// 1. `[providers.anthropic].setup_token`: a subscription setup-token.
/// 2. A single API key or setup-token from `api_key` / `ANTHROPIC_API_KEY`,
///    detected by its `sk-ant-oat` marker.
/// 3. `ANTHROPIC_OAUTH_TOKEN`: a single setup-token (OpenClaw's env name).
/// 4. The `anthropic` entry of `oauth_tokens.json`, e.g. written by
///    `antre import` from an OpenClaw installation.
///
/// With resolved accounts only the account's own credential counts.
pub(crate) fn resolve_anthropic_auth(
    config: &ProvidersConfig,
    env_overrides: &HashMap<String, String>,
) -> Option<crate::anthropic::AnthropicAuth> {
    if config.accounts_resolved {
        return account_anthropic_auth(config, "anthropic");
    }
    if let Some(entry) = config.get("anthropic").filter(|entry| entry.account_scoped) {
        return resolve_custom_anthropic_auth(config, "anthropic", entry);
    }
    let allowed = config.allow_claude_subscription_tokens;
    let gate = |auth| gate_subscription_token(auth, allowed, "anthropic");

    if let Some(auth) = config
        .get("anthropic")
        .and_then(|entry| entry.setup_token.clone())
        .filter(|token| !token.expose_secret().is_empty())
        .and_then(|token| gate(crate::anthropic::AnthropicAuth::setup_token(token)))
    {
        return Some(auth);
    }

    if let Some(auth) = resolve_api_key(config, "anthropic", "ANTHROPIC_API_KEY", env_overrides)
        .and_then(|key| gate(crate::anthropic::AnthropicAuth::from_single(key)))
    {
        return Some(auth);
    }

    if let Some(auth) = env_value(env_overrides, "ANTHROPIC_OAUTH_TOKEN")
        .filter(|token| !token.is_empty())
        .and_then(|token| {
            gate(crate::anthropic::AnthropicAuth::setup_token(
                SecretString::from(token),
            ))
        })
    {
        return Some(auth);
    }

    #[cfg(feature = "provider-anthropic-oauth")]
    if let Some(auth) = antre_oauth::TokenStore::new()
        .load("anthropic")
        .filter(|tokens| !tokens.access_token.expose_secret().is_empty())
        .and_then(|tokens| {
            gate(crate::anthropic::AnthropicAuth::setup_token(
                tokens.access_token.clone(),
            ))
        })
    {
        return Some(auth);
    }

    None
}

pub(crate) fn configured_models_for_provider(
    config: &ProvidersConfig,
    provider: &str,
) -> Vec<String> {
    let configured = config
        .get(provider)
        .map(static_model_specs)
        .unwrap_or_default();

    normalize_unique_models(
        configured
            .into_iter()
            .map(|model| configured_model_for_provider(model.id.trim()).to_string()),
    )
}

/// A provider's statically declared models: `models` entries, then the rows
/// of `models_file` (entries win field by field). An unreadable file is
/// logged and ignored so one bad path does not take the provider down.
pub(crate) fn static_model_specs(
    entry: &antre_config::schema::ProviderEntry,
) -> Vec<antre_model_catalog::ModelSpec> {
    let file_rows = entry
        .models_file
        .as_deref()
        .map(|path| {
            antre_model_catalog::static_models::load_models_file(path).unwrap_or_else(|error| {
                tracing::warn!(path = %path.display(), %error, "ignoring unreadable models_file");
                Vec::new()
            })
        })
        .unwrap_or_default();
    antre_model_catalog::static_models::merge_static_entries(&entry.models, file_rows)
}

/// A provider's configured extra headers. Invalid names or values are
/// logged and skipped rather than failing every request.
pub(crate) fn provider_headers(
    entry: &antre_config::schema::ProviderEntry,
) -> reqwest::header::HeaderMap {
    let mut headers = reqwest::header::HeaderMap::new();
    for (name, value) in &entry.headers {
        match (
            reqwest::header::HeaderName::from_bytes(name.as_bytes()),
            reqwest::header::HeaderValue::from_str(value),
        ) {
            (Ok(name), Ok(value)) => {
                let secret = ["auth", "cookie", "key", "secret", "token"];
                if secret.iter().any(|word| name.as_str().contains(word))
                    && let Some(credential) = value
                        .to_str()
                        .ok()
                        .and_then(|text| text.split(' ').next_back())
                {
                    crate::redact::remember_key(credential);
                }
                headers.insert(name, value);
            },
            _ => tracing::warn!(header = %name, "ignoring invalid provider header"),
        }
    }
    headers
}

/// Endpoint of an OpenAI-compatible `custom-*` provider. The key is
/// optional: a local server without auth gets an empty key, and no
/// `Authorization` header is sent.
pub(crate) fn custom_openai_endpoint(
    entry: &antre_config::schema::ProviderEntry,
) -> Option<(SecretString, String)> {
    let base_url = entry
        .base_url
        .as_ref()
        .filter(|url| !url.trim().is_empty())?
        .clone();
    let key = entry
        .api_key
        .clone()
        .unwrap_or_else(|| SecretString::from(String::new()));
    Some((key, base_url))
}

pub(crate) fn normalize_unique_models(models: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut normalized_models = Vec::new();
    let mut seen = HashSet::new();
    for model in models {
        let normalized = model.trim().to_string();
        if normalized.is_empty() || !seen.insert(normalized.clone()) {
            continue;
        }
        normalized_models.push(normalized);
    }
    normalized_models
}

pub(crate) fn should_fetch_models(config: &ProvidersConfig, provider: &str) -> bool {
    config.get(provider).is_none_or(|entry| {
        entry.fetch_models && !matches!(entry.catalog, antre_model_catalog::CatalogMode::Static)
    })
}

/// The models to register for a provider under its `catalog` mode.
pub(crate) fn models_for_catalog_mode(
    config: &ProvidersConfig,
    provider: &str,
    discovered: Vec<crate::DiscoveredModel>,
) -> Vec<crate::DiscoveredModel> {
    let preferred = configured_models_for_provider(config, provider);
    let mode = config
        .get(provider)
        .map(|entry| entry.catalog)
        .unwrap_or_default();
    match mode {
        antre_model_catalog::CatalogMode::Static => {
            crate::discovered_model::merge_preferred_and_discovered_models(preferred, Vec::new())
        },
        antre_model_catalog::CatalogMode::Live => {
            crate::discovered_model::merge_preferred_and_discovered_models(preferred, discovered)
        },
        antre_model_catalog::CatalogMode::LiveStatic if discovered.is_empty() => {
            tracing::warn!(
                provider,
                "live+static catalog: discovery returned nothing, using the static models"
            );
            crate::discovered_model::merge_preferred_and_discovered_models(preferred, Vec::new())
        },
        antre_model_catalog::CatalogMode::LiveStatic => {
            let served: Vec<String> = discovered.iter().map(|model| model.id.clone()).collect();
            let merged =
                antre_model_catalog::static_models::merge_live_and_static(&preferred, &served);
            if !merged.missing.is_empty() {
                tracing::warn!(provider, models = ?merged.missing, "static models no longer served by the provider; dropped");
            }
            if !merged.unknown.is_empty() {
                tracing::warn!(provider, models = ?merged.unknown, "provider serves models without a static entry; added with live metadata");
            }
            crate::registry::record_catalog_mismatch(provider, &merged);
            let mut by_id: HashMap<String, crate::DiscoveredModel> = discovered
                .into_iter()
                .map(|model| (model.id.clone(), model))
                .collect();
            merged
                .ids
                .into_iter()
                .map(|id| {
                    by_id
                        .remove(&id)
                        .unwrap_or_else(|| crate::DiscoveredModel::new(id.clone(), id))
                })
                .collect()
        },
    }
}

pub(crate) fn subscription_preference_rank(provider_name: &str) -> usize {
    if matches!(provider_name, "openai-codex" | "github-copilot") {
        0
    } else {
        1
    }
}

#[cfg_attr(
    not(any(feature = "provider-openai-codex", feature = "provider-github-copilot")),
    allow(dead_code)
)]
pub(crate) fn oauth_discovery_enabled(config: &ProvidersConfig, provider_name: &str) -> bool {
    config.get(provider_name).is_none_or(|entry| entry.enabled)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn anthropic_entry(
        api_key: Option<&str>,
        setup_token: Option<&str>,
    ) -> antre_config::schema::ProviderEntry {
        antre_config::schema::ProviderEntry {
            api_key: api_key.map(|key| SecretString::from(key.to_string())),
            setup_token: setup_token.map(|token| SecretString::from(token.to_string())),
            ..Default::default()
        }
    }

    fn config_with_anthropic(
        entry: antre_config::schema::ProviderEntry,
        allow: bool,
    ) -> ProvidersConfig {
        let mut config = ProvidersConfig {
            allow_claude_subscription_tokens: allow,
            ..ProvidersConfig::default()
        };
        config.providers.insert("anthropic".into(), entry);
        config
    }

    #[test]
    fn setup_token_is_ignored_without_opt_in() {
        let config = config_with_anthropic(anthropic_entry(None, Some("sk-ant-oat01-x")), false);
        let env = HashMap::from([("ANTHROPIC_API_KEY".to_string(), String::new())]);
        let auth = resolve_anthropic_auth(&config, &env);
        assert!(auth.is_none_or(|auth| !auth.is_subscription_token()));
    }

    #[test]
    fn setup_token_falls_back_to_api_key_without_opt_in() {
        let config = config_with_anthropic(
            anthropic_entry(Some("sk-ant-api03-key"), Some("sk-ant-oat01-x")),
            false,
        );
        let auth = resolve_anthropic_auth(&config, &HashMap::new()).expect("api key auth");
        assert!(!auth.is_subscription_token());
    }

    #[test]
    fn setup_token_is_used_with_opt_in() {
        let config = config_with_anthropic(anthropic_entry(None, Some("sk-ant-oat01-x")), true);
        let auth = resolve_anthropic_auth(&config, &HashMap::new()).expect("setup-token auth");
        assert!(auth.is_subscription_token());
    }

    #[test]
    fn setup_token_in_api_key_slot_is_gated() {
        let config = config_with_anthropic(anthropic_entry(Some("sk-ant-oat01-x"), None), false);
        let entry = anthropic_entry(Some("sk-ant-oat01-x"), None);
        assert!(resolve_custom_anthropic_auth(&config, "custom-claude", &entry).is_none());

        let allowed = ProvidersConfig {
            allow_claude_subscription_tokens: true,
            ..ProvidersConfig::default()
        };
        let auth = resolve_custom_anthropic_auth(&allowed, "custom-claude", &entry)
            .expect("allowed setup-token");
        assert!(auth.is_subscription_token());
        let _ = config;
    }

    fn with_account(
        provider: &str,
        account: antre_config::schema::ProviderAccount,
    ) -> ProvidersConfig {
        let entry = antre_config::schema::ProviderEntry {
            accounts: vec![account],
            ..Default::default()
        };
        ProvidersConfig {
            providers: HashMap::from([(provider.to_string(), entry)]),
            accounts_resolved: true,
            ..ProvidersConfig::default()
        }
    }

    #[test]
    fn a_resolved_account_is_the_only_credential() {
        use antre_config::schema::ProviderAccount;
        let env = HashMap::from([
            ("ANTHROPIC_API_KEY".to_string(), "sk-env".to_string()),
            (
                "ANTHROPIC_OAUTH_TOKEN".to_string(),
                "sk-ant-oat01-env".to_string(),
            ),
            ("GEMINI_API_KEY".to_string(), "sk-env".to_string()),
            ("GOOGLE_API_KEY".to_string(), "sk-env".to_string()),
        ]);
        let key = |config: &ProvidersConfig| {
            resolve_compat_api_key(config, "gemini", "GEMINI_API_KEY", true, &env)
                .map(|key| key.expose_secret().to_string())
        };
        let keyed = ProviderAccount {
            api_key: Some(SecretString::from("sk-account".to_string())),
            ..Default::default()
        };
        assert_eq!(
            key(&with_account("gemini", keyed)).as_deref(),
            Some("sk-account")
        );
        // A keyless server, and a login.
        let keyless = with_account("gemini", ProviderAccount::default());
        assert_eq!(key(&keyless).as_deref(), Some(""));
        let login = ProviderAccount {
            oauth: true,
            ..Default::default()
        };
        assert_eq!(key(&with_account("gemini", login)), None);
        let no_account = ProvidersConfig {
            accounts_resolved: true,
            ..ProvidersConfig::default()
        };
        assert_eq!(key(&no_account), None);
        assert!(resolve_anthropic_auth(&no_account, &env).is_none());

        // A setup-token that is not allowed is not replaced by anything.
        let token = ProviderAccount {
            api_key: Some(SecretString::from("sk-ant-api03-key".to_string())),
            setup_token: Some(SecretString::from("sk-ant-oat01-x".to_string())),
            ..Default::default()
        };
        let mut config = with_account("anthropic", token);
        assert!(resolve_anthropic_auth(&config, &env).is_none());
        config.allow_claude_subscription_tokens = true;
        let auth = resolve_anthropic_auth(&config, &env).expect("allowed setup-token");
        assert!(auth.is_subscription_token());
    }

    #[test]
    fn custom_api_key_is_never_gated() {
        let config = ProvidersConfig::default();
        let entry = anthropic_entry(Some("sk-ant-api03-key"), None);
        let auth =
            resolve_custom_anthropic_auth(&config, "custom-claude", &entry).expect("api key");
        assert!(!auth.is_subscription_token());
    }

    fn custom_entry(
        models: Vec<&str>,
        catalog: antre_model_catalog::CatalogMode,
    ) -> ProvidersConfig {
        let mut config = ProvidersConfig::default();
        config
            .providers
            .insert("custom-box".into(), antre_config::schema::ProviderEntry {
                base_url: Some("http://box:8000/v1".into()),
                models: models.into_iter().map(Into::into).collect(),
                catalog,
                ..Default::default()
            });
        config
    }

    fn ids(models: &[crate::DiscoveredModel]) -> Vec<&str> {
        models.iter().map(|m| m.id.as_str()).collect()
    }

    #[test]
    fn catalog_modes_decide_the_model_list() {
        use antre_model_catalog::CatalogMode;
        let served = || {
            vec![
                crate::DiscoveredModel::new("b", "B"),
                crate::DiscoveredModel::new("c", "C"),
            ]
        };
        let config = custom_entry(vec!["a", "b"], CatalogMode::Static);
        assert!(!should_fetch_models(&config, "custom-box"));
        assert_eq!(
            ids(&models_for_catalog_mode(&config, "custom-box", served())),
            ["a", "b"]
        );

        let config = custom_entry(vec!["a", "b"], CatalogMode::Live);
        assert!(should_fetch_models(&config, "custom-box"));
        assert_eq!(
            ids(&models_for_catalog_mode(&config, "custom-box", served())),
            ["a", "b", "c"]
        );

        let config = custom_entry(vec!["a", "b"], CatalogMode::LiveStatic);
        let merged = models_for_catalog_mode(&config, "custom-box", served());
        assert_eq!(ids(&merged), ["b", "c"]);
        assert_eq!(merged[1].display_name, "C");
        assert_eq!(
            ids(&models_for_catalog_mode(&config, "custom-box", Vec::new())),
            ["a", "b"]
        );
    }

    #[test]
    fn models_file_rows_join_configured_models() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("greenpt-models.json");
        std::fs::write(
            &path,
            r#"{"models": [{"id": "deepseek-v4.1-flash", "contextWindow": 1000000}, {"id": "a"}]}"#,
        )
        .unwrap();
        let mut config = custom_entry(vec!["a"], antre_model_catalog::CatalogMode::Static);
        if let Some(entry) = config.providers.get_mut("custom-box") {
            entry.models_file = Some(path);
        }
        assert_eq!(configured_models_for_provider(&config, "custom-box"), [
            "a",
            "deepseek-v4.1-flash"
        ]);
        let specs = static_model_specs(&config.providers["custom-box"]);
        assert_eq!(specs[1].context_window, Some(1_000_000));

        if let Some(entry) = config.providers.get_mut("custom-box") {
            entry.models_file = Some(dir.path().join("missing.json"));
        }
        assert_eq!(configured_models_for_provider(&config, "custom-box"), ["a"]);
    }

    #[test]
    fn provider_headers_skip_invalid_entries() {
        let entry = antre_config::schema::ProviderEntry {
            headers: HashMap::from([
                ("User-Agent".to_string(), "claude-code/2.1.280".to_string()),
                ("bad header".to_string(), "x".to_string()),
                ("X-Bad-Value".to_string(), "line\nbreak".to_string()),
            ]),
            ..Default::default()
        };
        let headers = provider_headers(&entry);
        assert_eq!(headers.len(), 1);
        assert_eq!(headers["user-agent"], "claude-code/2.1.280");
    }

    #[test]
    fn custom_endpoint_key_is_optional() {
        let config = custom_entry(vec![], antre_model_catalog::CatalogMode::Live);
        let (key, base_url) = custom_openai_endpoint(&config.providers["custom-box"]).unwrap();
        assert!(key.expose_secret().is_empty());
        assert_eq!(base_url, "http://box:8000/v1");
        let no_url = antre_config::schema::ProviderEntry::default();
        assert!(custom_openai_endpoint(&no_url).is_none());
    }

    #[test]
    fn oauth_discovery_enabled_ignores_offered_allowlist() {
        let config = ProvidersConfig {
            offered: vec!["openai".into()],
            ..ProvidersConfig::default()
        };
        assert!(oauth_discovery_enabled(&config, "openai-codex"));
        assert!(oauth_discovery_enabled(&config, "github-copilot"));
    }

    #[test]
    fn oauth_discovery_enabled_respects_explicit_disable() {
        let mut config = ProvidersConfig {
            offered: vec!["openai".into()],
            ..ProvidersConfig::default()
        };
        config
            .providers
            .insert("openai-codex".into(), antre_config::schema::ProviderEntry {
                enabled: false,
                ..Default::default()
            });
        config.providers.insert(
            "github-copilot".into(),
            antre_config::schema::ProviderEntry {
                enabled: false,
                ..Default::default()
            },
        );
        assert!(!oauth_discovery_enabled(&config, "openai-codex"));
        assert!(!oauth_discovery_enabled(&config, "github-copilot"));
    }
}
