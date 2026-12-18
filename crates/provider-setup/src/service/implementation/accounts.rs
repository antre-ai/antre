//! `providers.accounts.*`: list, add, change, reorder and remove the
//! accounts of a provider. API-key accounts are added here; OAuth logins
//! are added through `providers.oauth.start` with `newAccount`.

use {
    secrecy::{ExposeSecret, SecretString},
    serde::Serialize,
    serde_json::Value,
    tracing::info,
};

use {
    antre_agents::provider_accounts::{AccountLimitReason, account_limit, clear_account_limit},
    antre_config::schema::ProviderAccount,
    antre_oauth::{TokenKey, load_oauth_config, login_hint},
    antre_providers::registry::accounts::effective_accounts,
    antre_service_traits::{ServiceError, ServiceResult},
};

use {
    super::LiveProviderSetupService,
    crate::{
        accounts::{AccountChange, StoredAccount},
        config_helpers::set_provider_enabled_in_config,
        custom_providers::is_custom_provider,
        known_providers::{AuthType, known_providers},
        oauth_accounts::{delete_login_tokens, listed_accounts},
        provider_base_url::validate_provider_base_url,
    },
};

/// Where an account is defined; only `store` accounts can be edited.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum AccountSource {
    Store,
    Config,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountLimitView {
    reason: AccountLimitReason,
    /// Milliseconds since the Unix epoch.
    until: i64,
    /// `false` when `until` is only when the account is tried again.
    reset_known: bool,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountView {
    id: String,
    label: String,
    /// Last characters of the key, never the key itself.
    key_hint: Option<String>,
    base_url: Option<String>,
    source: AccountSource,
    limit: Option<AccountLimitView>,
    /// An OAuth login rather than an API key.
    oauth: bool,
    /// Who the OAuth login belongs to, when known.
    login: Option<String>,
    /// Whether the OAuth login has tokens; always true for key accounts.
    logged_in: bool,
}

/// What an OAuth account adds to its view.
#[derive(Default)]
struct LoginState {
    login: Option<String>,
    logged_in: bool,
}

fn key_hint(account: &ProviderAccount) -> Option<String> {
    let secret = account.api_key.as_ref().or(account.setup_token.as_ref())?;
    let chars: Vec<char> = secret.expose_secret().trim().chars().collect();
    if chars.len() < 8 {
        return Some("…".into());
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    Some(format!("…{tail}"))
}

fn view(
    provider: &str,
    account: &ProviderAccount,
    source: AccountSource,
    login: LoginState,
) -> AccountView {
    AccountView {
        oauth: account.oauth,
        login: login.login,
        logged_in: !account.oauth || login.logged_in,
        id: account.id.clone(),
        label: account.display_label().to_string(),
        key_hint: if account.oauth {
            None
        } else {
            key_hint(account)
        },
        base_url: account.base_url.clone(),
        source,
        limit: account_limit(provider, &account.id).map(|limit| AccountLimitView {
            reason: limit.reason,
            until: (limit.until.unix_timestamp_nanos() / 1_000_000) as i64,
            reset_known: limit.reset_known,
            message: limit.message,
        }),
    }
}

fn param_str<'a>(params: &'a Value, name: &str) -> Option<&'a str> {
    params.get(name).and_then(Value::as_str)
}

/// Which kinds of accounts a provider takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AccountKinds {
    api_keys: bool,
    logins: bool,
}

fn account_kinds(provider: &str) -> AccountKinds {
    let auth_type = known_providers()
        .iter()
        .find(|known| known.name == provider)
        .map(|known| known.auth_type);
    AccountKinds {
        api_keys: is_custom_provider(provider) || auth_type == Some(AuthType::ApiKey),
        logins: !is_custom_provider(provider)
            && matches!(auth_type, Some(AuthType::ApiKey | AuthType::Oauth))
            && load_oauth_config(provider).is_some(),
    }
}

fn provider_param(params: &Value) -> Result<(String, AccountKinds), ServiceError> {
    let provider = param_str(params, "provider")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .ok_or_else(|| ServiceError::message("missing 'provider' parameter"))?;
    let kinds = account_kinds(provider);
    if !(kinds.api_keys || kinds.logins) {
        return Err(ServiceError::message(format!(
            "provider '{provider}' does not take accounts"
        )));
    }
    Ok((provider.to_string(), kinds))
}

impl LiveProviderSetupService {
    async fn rebuild_after_account_change(&self, provider: &str, action: &'static str) {
        let effective = self.effective_config();
        let new_registry = self.build_registry(&effective);
        let model_count = new_registry.list_models().len();
        *self.registry.write().await = new_registry;
        info!(
            provider,
            action,
            models = model_count,
            "provider accounts changed, registry rebuilt"
        );
    }

    fn login_state(
        &self,
        provider: &str,
        account: &ProviderAccount,
        stored: &[StoredAccount],
    ) -> LoginState {
        if !account.oauth {
            return LoginState::default();
        }
        let key = TokenKey::new(provider, Some(&account.id));
        let tokens = self.token_store.load(&key.storage_key());
        let recorded = stored
            .iter()
            .find(|s| s.id == account.id)
            .and_then(|s| s.login.clone());
        LoginState {
            login: recorded.or_else(|| tokens.as_ref().and_then(login_hint)),
            logged_in: tokens.is_some(),
        }
    }

    /// Before the stored list changes, write the default login into it.
    fn list_default_login(&self, provider: &str, kinds: AccountKinds) -> Result<(), ServiceError> {
        if !kinds.logins {
            return Ok(());
        }
        self.key_store
            .list_default_login(provider, &self.token_store)
            .map_err(ServiceError::message)
    }

    pub(super) async fn accounts_list_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        let stored = if kinds.logins {
            listed_accounts(&self.key_store, &self.token_store, &provider)
        } else {
            self.key_store.accounts(&provider)
        };
        let effective = self.effective_config();
        let mut accounts: Vec<AccountView> = effective
            .get(&provider)
            .map(effective_accounts)
            .unwrap_or_default()
            .iter()
            .map(|account| {
                let source = if stored.iter().any(|s| s.id == account.id) {
                    AccountSource::Store
                } else {
                    AccountSource::Config
                };
                let login = self.login_state(&provider, account, &stored);
                view(&provider, account, source, login)
            })
            .collect();
        if accounts.is_empty() {
            accounts = stored
                .iter()
                .map(|account| {
                    let account = ProviderAccount::from(account);
                    let login = self.login_state(&provider, &account, &stored);
                    view(&provider, &account, AccountSource::Store, login)
                })
                .collect();
        }
        Ok(serde_json::json!({
            "provider": provider,
            "accounts": accounts,
            "apiKeys": kinds.api_keys,
            "logins": kinds.logins,
        }))
    }

    pub(super) async fn accounts_save_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        if !kinds.api_keys && param_str(&params, "id").is_none() {
            return Err(ServiceError::message(format!(
                "log in to add a {provider} account"
            )));
        }
        self.list_default_login(&provider, kinds)?;
        let base_url = param_str(&params, "baseUrl");
        validate_provider_base_url(base_url.filter(|url| !url.trim().is_empty()))
            .map_err(ServiceError::message)?;
        let api_key = param_str(&params, "apiKey").map(|key| SecretString::from(key.to_string()));
        let key_changed = api_key
            .as_ref()
            .is_some_and(|key| !key.expose_secret().trim().is_empty());
        let change = AccountChange {
            id: param_str(&params, "id").map(str::to_string),
            label: param_str(&params, "label").map(str::to_string),
            api_key,
            base_url: base_url.map(str::to_string),
        };
        let saved = self
            .key_store
            .save_account(&provider, change)
            .map_err(ServiceError::message)?;
        if key_changed {
            clear_account_limit(&provider, &saved.id);
        }
        set_provider_enabled_in_config(&provider, true)?;
        self.set_provider_enabled_in_memory(&provider, true);
        self.rebuild_after_account_change(&provider, "save").await;
        let account = ProviderAccount::from(&saved);
        let login = self.login_state(&provider, &account, std::slice::from_ref(&saved));
        Ok(serde_json::json!({
            "ok": true,
            "account": view(&provider, &account, AccountSource::Store, login),
        }))
    }

    pub(super) async fn accounts_remove_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        let id = param_str(&params, "id").ok_or_else(|| "missing 'id' parameter".to_string())?;
        let oauth = kinds.logins
            && listed_accounts(&self.key_store, &self.token_store, &provider)
                .iter()
                .any(|account| account.id == id && account.oauth);
        let removed = self
            .key_store
            .remove_account(&provider, id)
            .map_err(ServiceError::message)?;
        if !(removed || oauth) {
            return Err(format!("unknown account: {id}").into());
        }
        if oauth {
            delete_login_tokens(&self.token_store, &provider, id);
        }
        clear_account_limit(&provider, id);
        self.rebuild_after_account_change(&provider, "remove").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn accounts_reorder_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        self.list_default_login(&provider, kinds)?;
        let ids: Vec<String> = params
            .get("ids")
            .and_then(Value::as_array)
            .ok_or_else(|| "missing 'ids' parameter".to_string())?
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect();
        self.key_store
            .reorder_accounts(&provider, &ids)
            .map_err(ServiceError::message)?;
        self.rebuild_after_account_change(&provider, "reorder")
            .await;
        Ok(serde_json::json!({ "ok": true }))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_hint_shows_only_the_tail() {
        let account = |key: &str| ProviderAccount {
            id: "a".into(),
            api_key: Some(SecretString::from(key.to_string())),
            ..Default::default()
        };
        assert_eq!(
            key_hint(&account("sk-1234567890")).as_deref(),
            Some("…7890")
        );
        assert_eq!(key_hint(&account("short")).as_deref(), Some("…"));
        assert!(key_hint(&ProviderAccount::default()).is_none());
    }

    #[test]
    fn account_kinds_follow_the_provider_auth() {
        let kinds = |provider: &str| {
            provider_param(&serde_json::json!({ "provider": provider })).map(|(_, kinds)| kinds)
        };
        assert_eq!(kinds("openai").unwrap(), AccountKinds {
            api_keys: true,
            logins: false
        });
        assert_eq!(kinds("custom-box").unwrap(), AccountKinds {
            api_keys: true,
            logins: false
        });
        assert_eq!(kinds("openai-codex").unwrap(), AccountKinds {
            api_keys: false,
            logins: true
        });
        assert_eq!(kinds("github-copilot").unwrap(), AccountKinds {
            api_keys: false,
            logins: true
        });
        assert_eq!(kinds("kimi-code").unwrap(), AccountKinds {
            api_keys: true,
            logins: true
        });
        assert!(kinds("local-llm").is_err());
        assert!(provider_param(&serde_json::json!({})).is_err());
    }
}
