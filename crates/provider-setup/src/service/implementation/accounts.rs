//! `providers.accounts.*`: list, add, change, reorder and remove the
//! accounts of a provider.

use {
    secrecy::{ExposeSecret, SecretString},
    serde::Serialize,
    serde_json::Value,
    tracing::info,
};

use {
    antre_agents::provider_accounts::{AccountLimitReason, account_limit, clear_account_limit},
    antre_config::schema::ProviderAccount,
    antre_providers::registry::accounts::effective_accounts,
    antre_service_traits::{ServiceError, ServiceResult},
};

use {
    super::LiveProviderSetupService,
    crate::{
        accounts::AccountChange,
        config_helpers::set_provider_enabled_in_config,
        custom_providers::is_custom_provider,
        known_providers::{AuthType, known_providers},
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

fn view(provider: &str, account: &ProviderAccount, source: AccountSource) -> AccountView {
    AccountView {
        id: account.id.clone(),
        label: account.display_label().to_string(),
        key_hint: key_hint(account),
        base_url: account.base_url.clone(),
        source,
        limit: account_limit(provider, &account.id).map(|limit| AccountLimitView {
            reason: limit.reason,
            until: (limit.until.unix_timestamp_nanos() / 1_000_000) as i64,
            message: limit.message,
        }),
    }
}

fn param_str<'a>(params: &'a Value, name: &str) -> Option<&'a str> {
    params.get(name).and_then(Value::as_str)
}

fn provider_param(params: &Value) -> Result<String, ServiceError> {
    let provider = param_str(params, "provider")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .ok_or_else(|| ServiceError::message("missing 'provider' parameter"))?;
    let allowed = is_custom_provider(provider)
        || known_providers()
            .iter()
            .any(|known| known.name == provider && known.auth_type == AuthType::ApiKey);
    if !allowed {
        return Err(ServiceError::message(format!(
            "provider '{provider}' does not take API-key accounts"
        )));
    }
    Ok(provider.to_string())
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

    pub(super) async fn accounts_list_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
        let stored = self.key_store.accounts(&provider);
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
                view(&provider, account, source)
            })
            .collect();
        if accounts.is_empty() {
            accounts = stored
                .iter()
                .map(|account| view(&provider, &account.into(), AccountSource::Store))
                .collect();
        }
        Ok(serde_json::json!({ "provider": provider, "accounts": accounts }))
    }

    pub(super) async fn accounts_save_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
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
        Ok(serde_json::json!({
            "ok": true,
            "account": view(&provider, &(&saved).into(), AccountSource::Store),
        }))
    }

    pub(super) async fn accounts_remove_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
        let id = param_str(&params, "id").ok_or_else(|| "missing 'id' parameter".to_string())?;
        let removed = self
            .key_store
            .remove_account(&provider, id)
            .map_err(ServiceError::message)?;
        if !removed {
            return Err(format!("unknown account: {id}").into());
        }
        clear_account_limit(&provider, id);
        self.rebuild_after_account_change(&provider, "remove").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn accounts_reorder_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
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
    fn provider_param_accepts_api_key_and_custom_providers_only() {
        assert!(provider_param(&serde_json::json!({ "provider": "openai" })).is_ok());
        assert!(provider_param(&serde_json::json!({ "provider": "custom-box" })).is_ok());
        assert!(provider_param(&serde_json::json!({ "provider": "openai-codex" })).is_err());
        assert!(provider_param(&serde_json::json!({})).is_err());
    }
}
