//! Import LLM provider configuration from OpenClaw.
//!
//! Reads auth-profiles.json for API keys and openclaw.json for model selection,
//! then stores them as provider accounts.

use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

use {
    antre_accounts::{AccountStore, AccountView, LoginRecord, NewAccount, ProviderChange},
    antre_config::schema::ModelChoice,
    antre_oauth::OAuthTokens,
    secrecy::{ExposeSecret, SecretString},
    tracing::debug,
};

use crate::{
    detect::{OpenClawDetection, resolve_agent_auth_profiles_path},
    report::{CategoryReport, ImportCategory, ImportStatus},
    types::{OpenClawAuthProfile, OpenClawAuthProfileStore, OpenClawConfig},
};

/// What OpenClaw knows about one provider.
#[derive(Debug, Clone, Default)]
pub struct ImportedProvider {
    pub api_key: Option<SecretString>,
    /// Preferred models, best first.
    pub models: Vec<String>,
}

/// Imported provider data ready to be stored.
#[derive(Debug, Clone, Default)]
pub struct ImportedProviders {
    pub providers: HashMap<String, ImportedProvider>,
    /// Provider name → OAuth token set.
    pub oauth_tokens: HashMap<String, OAuthTokens>,
    /// Primary model reference (e.g. "claude-opus-4-6").
    pub primary_model: Option<String>,
    /// Primary model provider name.
    pub primary_provider: Option<String>,
    /// Fallback models, as `provider::model` on Automatic.
    pub fallback_models: Vec<ModelChoice>,
}

/// Providers Antre logs in to. A token of any other one is sent as a key.
const LOGIN_PROVIDERS: &[&str] = &["openai-codex", "github-copilot", "kimi-code"];

/// Map an OpenClaw provider name to a Antre provider name.
pub fn map_provider_name(oc_name: &str) -> String {
    match oc_name.to_lowercase().as_str() {
        "anthropic" => "anthropic".to_string(),
        "openai" => "openai".to_string(),
        "google" => "gemini".to_string(),
        "groq" => "groq".to_string(),
        "xai" => "xai".to_string(),
        "deepseek" => "deepseek".to_string(),
        "ollama" => "ollama".to_string(),
        "openrouter" => "openrouter".to_string(),
        _ => oc_name.to_string(),
    }
}

/// Parse an OpenClaw model reference like `"anthropic/claude-opus-4-6"`
/// into `(provider_name, model_id)`.
pub fn parse_model_ref(model_ref: &str) -> Option<(String, String)> {
    let (provider, model) = model_ref.split_once('/')?;
    if provider.is_empty() || model.is_empty() {
        return None;
    }
    Some((map_provider_name(provider), model.to_string()))
}

/// Import provider configuration from an OpenClaw installation.
pub fn import_providers(detection: &OpenClawDetection) -> (CategoryReport, ImportedProviders) {
    let mut result = ImportedProviders::default();
    let warnings = Vec::new();
    let mut imported_providers: HashSet<String> = HashSet::new();

    // 1. Load auth profiles from all agents
    let mut provider_keys: HashMap<String, String> = HashMap::new();
    let mut oauth_tokens: HashMap<String, OAuthTokens> = HashMap::new();
    for agent_id in &detection.agent_ids {
        let agent_dir = detection.home_dir.join("agents").join(agent_id);
        if let Some(profiles_path) = resolve_agent_auth_profiles_path(&agent_dir)
            && let Some(store) = load_auth_profiles(&profiles_path)
        {
            for profile in store.profiles.values() {
                let provider = map_provider_name(profile.provider());
                if let Some(key) = extract_api_key(profile)
                    && !key.is_empty()
                {
                    debug!(provider = %provider, "found API key for provider");
                    provider_keys.entry(provider.clone()).or_insert(key);
                }
                if let Some(tokens) = extract_oauth_tokens(profile) {
                    oauth_tokens.entry(provider).or_insert(tokens);
                }
            }
        }
    }

    // 2. Also check for a credentials directory
    let oauth_path = detection.home_dir.join("credentials").join("oauth.json");
    if let Some(store) = load_auth_profiles(&oauth_path) {
        for profile in store.profiles.values() {
            let provider = map_provider_name(profile.provider());
            if let Some(key) = extract_api_key(profile)
                && !key.is_empty()
            {
                provider_keys.entry(provider.clone()).or_insert(key);
            }
            if let Some(tokens) = extract_oauth_tokens(profile) {
                oauth_tokens.entry(provider).or_insert(tokens);
            }
        }
    }

    // 3. Load config for model preferences
    let config = load_config(&detection.home_dir.join("openclaw.json"));

    // 4. Parse primary model
    if let Some(ref primary) = config.agents.defaults.model.primary
        && let Some((provider, model)) = parse_model_ref(primary)
    {
        debug!(provider = %provider, model = %model, "parsed primary model");
        result.primary_provider = Some(provider.clone());
        result.primary_model = Some(model.clone());

        // Ensure provider entry exists with model preference
        let entry = result.providers.entry(provider.clone()).or_default();
        if !entry.models.contains(&model) {
            entry.models.push(model);
        }
        imported_providers.insert(provider);
    }

    // 5. Parse fallback models
    for fallback in &config.agents.defaults.model.fallbacks {
        if let Some((provider, model)) = parse_model_ref(fallback) {
            result
                .fallback_models
                .push(ModelChoice::from(format!("{provider}::{model}")));
            let entry = result.providers.entry(provider.clone()).or_default();
            if !entry.models.contains(&model) {
                entry.models.push(model);
            }
            imported_providers.insert(provider);
        }
    }

    // 6. Merge API keys into provider configs
    for (provider, key) in provider_keys {
        let entry = result.providers.entry(provider.clone()).or_default();
        entry.api_key = Some(SecretString::from(key));
        imported_providers.insert(provider);
    }

    // 7. Merge OAuth tokens.
    for (provider, tokens) in oauth_tokens {
        result.oauth_tokens.insert(provider.clone(), tokens);
        imported_providers.insert(provider);
    }

    // Ensure model-only providers are counted as imported providers.
    for provider in result.providers.keys() {
        imported_providers.insert(provider.clone());
    }

    let items = imported_providers.len();

    let status = if items == 0 {
        ImportStatus::Skipped
    } else {
        ImportStatus::Success
    };

    let has_warnings = !warnings.is_empty();
    let mut report = CategoryReport {
        category: ImportCategory::Providers,
        status,
        items_imported: items,
        items_updated: 0,
        items_skipped: 0,
        warnings,
        errors: Vec::new(),
    };

    if has_warnings {
        report.status = ImportStatus::Partial;
    }

    (report, result)
}

/// Store the imported keys, logins and preferred models as accounts.
///
/// Existing accounts are never changed. Next to them, an imported one stands
/// by, so Automatic does not start spending on it unasked. Returns what went
/// wrong; OpenClaw's files are only read, so the import can run again.
pub async fn store_providers(imported: &ImportedProviders, accounts: &AccountStore) -> Vec<String> {
    let mut errors = Vec::new();
    let mut names: Vec<&String> = imported
        .providers
        .keys()
        .chain(imported.oauth_tokens.keys())
        .collect();
    names.sort();
    names.dedup();
    for name in names {
        match store_provider(name, imported, accounts).await {
            Ok(()) => {},
            Err(antre_accounts::Error::VaultLocked) => {
                errors.push(
                    "the vault is locked, so keys cannot be stored: unlock it in \
                     Settings › Encryption, then import again"
                        .to_string(),
                );
                break;
            },
            Err(error) => errors.push(format!("failed to store {name}: {error}")),
        }
    }
    errors
}

async fn store_provider(
    name: &str,
    imported: &ImportedProviders,
    accounts: &AccountStore,
) -> antre_accounts::Result<()> {
    let provider = imported.providers.get(name);
    if let Some(key) = provider.and_then(|provider| provider.api_key.as_ref()) {
        store_key(name, key, accounts).await?;
    }
    if let Some(tokens) = imported.oauth_tokens.get(name) {
        if LOGIN_PROVIDERS.contains(&name) {
            let view = accounts.view();
            if !has_login(&view, name, tokens) {
                let record = LoginRecord {
                    standby: !view.of(name).is_empty(),
                    ..LoginRecord::default()
                };
                accounts.record_login(name, record, tokens).await?;
            }
        } else {
            store_key(name, &tokens.access_token, accounts).await?;
        }
    }
    let models = provider.map_or(&[][..], |provider| provider.models.as_slice());
    let has_models = accounts
        .view()
        .provider(name)
        .is_some_and(|settings| !settings.models.is_empty());
    if !models.is_empty() && !has_models {
        accounts
            .change_provider(name, ProviderChange {
                models: Some(models.to_vec()),
                ..ProviderChange::default()
            })
            .await?;
    }
    Ok(())
}

async fn store_key(
    provider: &str,
    key: &SecretString,
    accounts: &AccountStore,
) -> antre_accounts::Result<()> {
    let view = accounts.view();
    let known = view.of(provider);
    let repeated = known
        .iter()
        .filter_map(|found| found.key())
        .any(|found| found.expose_secret().trim() == key.expose_secret().trim());
    if repeated {
        debug!(provider, "key is already an account, skipping");
        return Ok(());
    }
    accounts
        .add_account(provider, NewAccount {
            key: Some(key.clone()),
            standby: !known.is_empty(),
            ..NewAccount::default()
        })
        .await?;
    Ok(())
}

/// A refreshed login has other tokens, so its owner is compared too.
fn has_login(view: &AccountView, provider: &str, tokens: &OAuthTokens) -> bool {
    view.of(provider)
        .iter()
        .filter_map(|found| view.login_tokens(&found.account.id))
        .any(|(known, _)| {
            known.access_token.expose_secret() == tokens.access_token.expose_secret()
                || (known.account_id.is_some() && known.account_id == tokens.account_id)
        })
}

fn load_config(path: &Path) -> OpenClawConfig {
    if !path.is_file() {
        return OpenClawConfig::default();
    }
    let Ok(content) = std::fs::read_to_string(path) else {
        return OpenClawConfig::default();
    };
    json5::from_str(&content).unwrap_or_default()
}

fn load_auth_profiles(path: &Path) -> Option<OpenClawAuthProfileStore> {
    if !path.is_file() {
        return None;
    }
    let content = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&content).ok()
}

fn extract_api_key(profile: &OpenClawAuthProfile) -> Option<String> {
    match profile {
        OpenClawAuthProfile::ApiKey { key, .. } => key.clone(),
        _ => None,
    }
}

fn extract_oauth_tokens(profile: &OpenClawAuthProfile) -> Option<OAuthTokens> {
    match profile {
        OpenClawAuthProfile::Token { token, expires, .. } => {
            let access = token.as_ref()?.trim();
            if access.is_empty() {
                return None;
            }
            Some(OAuthTokens {
                access_token: SecretString::from(access.to_string()),
                refresh_token: None,
                id_token: None,
                account_id: None,
                expires_at: normalize_expiry(*expires),
            })
        },
        OpenClawAuthProfile::Oauth {
            access_token,
            refresh_token,
            expires,
            account_id,
            ..
        } => {
            let access = access_token.as_ref()?.trim();
            if access.is_empty() {
                return None;
            }
            Some(OAuthTokens {
                access_token: SecretString::from(access.to_string()),
                refresh_token: refresh_token
                    .as_ref()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| SecretString::from(s.to_string())),
                id_token: None,
                account_id: account_id.clone(),
                expires_at: normalize_expiry(*expires),
            })
        },
        _ => None,
    }
}

fn normalize_expiry(expires: Option<u64>) -> Option<u64> {
    let value = expires?;
    if value > 1_000_000_000_000 {
        Some(value / 1000)
    } else {
        Some(value)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        crate::detect::OpenClawDetection,
        secrecy::{ExposeSecret, SecretString},
    };

    #[test]
    fn parse_model_ref_valid() {
        let (p, m) = parse_model_ref("anthropic/claude-opus-4-6").unwrap();
        assert_eq!(p, "anthropic");
        assert_eq!(m, "claude-opus-4-6");
    }

    #[test]
    fn parse_model_ref_google_maps_to_gemini() {
        let (p, m) = parse_model_ref("google/gemini-2.5-pro").unwrap();
        assert_eq!(p, "gemini");
        assert_eq!(m, "gemini-2.5-pro");
    }

    #[test]
    fn parse_model_ref_invalid() {
        assert!(parse_model_ref("no-slash").is_none());
        assert!(parse_model_ref("/model").is_none());
        assert!(parse_model_ref("provider/").is_none());
    }

    #[test]
    fn map_provider_names() {
        assert_eq!(map_provider_name("anthropic"), "anthropic");
        assert_eq!(map_provider_name("google"), "gemini");
        assert_eq!(map_provider_name("Google"), "gemini");
        assert_eq!(map_provider_name("openai"), "openai");
        assert_eq!(map_provider_name("unknown-provider"), "unknown-provider");
    }

    #[test]
    fn import_with_auth_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();

        // Config
        std::fs::write(
            home.join("openclaw.json"),
            r#"{"agents":{"defaults":{"model":{"primary":"anthropic/claude-opus-4-6","fallbacks":["openai/gpt-4o"]}}}}"#,
        )
        .unwrap();

        // Auth profiles
        let agent_dir = home.join("agents").join("main").join("agent");
        std::fs::create_dir_all(&agent_dir).unwrap();
        std::fs::write(
            agent_dir.join("auth-profiles.json"),
            r#"{"version":1,"profiles":{"anthropic-main":{"type":"api_key","provider":"anthropic","key":"sk-ant-test"}}}"#,
        )
        .unwrap();

        let detection = OpenClawDetection {
            home_dir: home.to_path_buf(),
            has_config: true,
            has_credentials: true,
            has_mcp_servers: false,
            workspace_dir: home.join("workspace"),
            has_memory: false,
            has_skills: false,
            agent_ids: vec!["main".to_string()],
            session_count: 0,
            unsupported_channels: Vec::new(),
            has_workspace_files: false,
            workspace_files_found: Vec::new(),
        };

        let (report, result) = import_providers(&detection);
        assert_eq!(report.status, ImportStatus::Success);
        assert!(result.providers.contains_key("anthropic"));
        let key = result.providers["anthropic"].api_key.as_ref().unwrap();
        assert_eq!(key.expose_secret(), "sk-ant-test");
        assert_eq!(result.primary_provider.as_deref(), Some("anthropic"));
        assert_eq!(result.primary_model.as_deref(), Some("claude-opus-4-6"));
        assert_eq!(result.fallback_models, [ModelChoice::from(
            "openai::gpt-4o"
        )]);
    }

    async fn store() -> AccountStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        AccountStore::open(pool, None, false).await.unwrap()
    }

    fn one(name: &str, key: &str, model: &str) -> ImportedProviders {
        ImportedProviders {
            providers: HashMap::from([(name.to_string(), ImportedProvider {
                api_key: Some(SecretString::from(key.to_string())),
                models: vec![model.to_string()],
            })]),
            ..ImportedProviders::default()
        }
    }

    #[tokio::test]
    async fn keys_become_accounts_once() {
        let store = store().await;
        let imported = one("anthropic", "sk-test", "claude-opus-4-6");
        assert!(store_providers(&imported, &store).await.is_empty());
        assert!(store_providers(&imported, &store).await.is_empty());

        let view = store.view();
        assert_eq!(view.of("anthropic").len(), 1);
        let key = view.of("anthropic")[0].key().unwrap();
        assert_eq!(key.expose_secret(), "sk-test");
        assert_eq!(view.provider("anthropic").unwrap().models, [
            "claude-opus-4-6"
        ]);
    }

    #[tokio::test]
    async fn existing_accounts_are_kept_and_used_first() {
        let store = store().await;
        for key in ["sk-first", "sk-second"] {
            store
                .add_account("openai", NewAccount {
                    key: Some(SecretString::from(key.to_string())),
                    ..NewAccount::default()
                })
                .await
                .unwrap();
        }
        let imported = one("openai", "sk-openclaw", "gpt-4o");
        assert!(store_providers(&imported, &store).await.is_empty());

        let view = store.view();
        assert_eq!(view.of("openai").len(), 3);
        assert_eq!(view.automatic("openai").len(), 2);
        assert!(view.of("openai")[2].account.standby);
    }

    #[tokio::test]
    async fn a_name_that_cannot_be_a_provider_is_reported() {
        let mut imported = one("my provider", "sk-a", "m");
        imported
            .providers
            .extend(one("openai", "sk-b", "m").providers);
        let store = store().await;
        let errors = store_providers(&imported, &store).await;
        assert_eq!(errors.len(), 1);
        assert!(errors[0].contains("my provider"));
        assert_eq!(store.view().of("openai").len(), 1);
    }

    #[test]
    fn import_oauth_profile_alias_fields() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();

        let agent_dir = home.join("agents").join("main").join("agent");
        std::fs::create_dir_all(&agent_dir).unwrap();
        std::fs::write(
            agent_dir.join("auth-profiles.json"),
            r#"{
                "version": 1,
                "profiles": {
                    "codex-main": {
                        "type": "oauth",
                        "provider": "openai-codex",
                        "access": "at-123",
                        "refresh": "rt-456",
                        "expires": 1770231225962,
                        "accountId": "acct-1"
                    }
                }
            }"#,
        )
        .unwrap();

        let detection = OpenClawDetection {
            home_dir: home.to_path_buf(),
            has_config: false,
            has_credentials: true,
            has_mcp_servers: false,
            workspace_dir: home.join("workspace"),
            has_memory: false,
            has_skills: false,
            agent_ids: vec!["main".to_string()],
            session_count: 0,
            unsupported_channels: Vec::new(),
            has_workspace_files: false,
            workspace_files_found: Vec::new(),
        };

        let (report, result) = import_providers(&detection);
        assert_eq!(report.status, ImportStatus::Success);
        assert_eq!(report.items_imported, 1);

        let tokens = result
            .oauth_tokens
            .get("openai-codex")
            .expect("oauth tokens should be imported");
        assert_eq!(tokens.access_token.expose_secret(), "at-123");
        assert_eq!(
            tokens
                .refresh_token
                .as_ref()
                .map(|token| token.expose_secret()),
            Some("rt-456")
        );
        // OpenClaw stores milliseconds; Antre token store expects seconds.
        assert_eq!(tokens.expires_at, Some(1_770_231_225));
        assert_eq!(tokens.account_id.as_deref(), Some("acct-1"));
    }

    #[tokio::test]
    async fn logins_are_stored_with_their_tokens() {
        let store = store().await;
        let tokens = |access: &str| OAuthTokens {
            access_token: SecretString::from(access.to_string()),
            refresh_token: Some(SecretString::from("rt-456".to_string())),
            id_token: None,
            account_id: Some("acct-1".to_string()),
            expires_at: Some(1_770_231_225),
        };
        let mut imported = ImportedProviders {
            oauth_tokens: HashMap::from([
                ("openai-codex".to_string(), tokens("at-123")),
                ("anthropic".to_string(), tokens("sk-ant-oat01-token")),
            ]),
            ..ImportedProviders::default()
        };
        assert!(store_providers(&imported, &store).await.is_empty());
        imported
            .oauth_tokens
            .insert("openai-codex".to_string(), tokens("at-refreshed"));
        assert!(store_providers(&imported, &store).await.is_empty());

        let view = store.view();
        assert_eq!(view.of("openai-codex").len(), 1);
        let account = &view.of("openai-codex")[0].account;
        let (stored, _) = view.login_tokens(&account.id).unwrap();
        assert_eq!(stored.access_token.expose_secret(), "at-123");
        assert_eq!(stored.refresh_token.unwrap().expose_secret(), "rt-456");
        assert_eq!(stored.expires_at, Some(1_770_231_225));
        assert_eq!(
            view.of("anthropic")[0].account.credential,
            antre_accounts::Credential::SetupToken
        );
    }
}
