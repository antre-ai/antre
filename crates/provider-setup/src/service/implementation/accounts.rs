//! `providers.accounts.*`: the accounts of a provider. API-key accounts are
//! added here; OAuth logins through `providers.oauth.start`.

use std::collections::BTreeMap;

use {
    antre_accounts::{Account, AccountChange, NewAccount, Origin, ProviderChange},
    antre_agents::provider_accounts::clear_account_limits,
    antre_config::schema::AutomaticAccount,
    antre_oauth::load_oauth_config,
    antre_service_traits::{ServiceError, ServiceResult},
    secrecy::{ExposeSecret, SecretString},
    serde::Serialize,
    serde_json::Value,
};

use {
    super::{LiveProviderSetupService, support::account_error},
    crate::{
        account_payload::{AccountChoicePayload, AccountPayload},
        backups,
        custom_providers::is_custom_provider,
        known_providers::{AuthType, known_providers},
        provider_base_url::validate_provider_base_url,
    },
};

/// Below this many, there is nothing to choose for a conversation.
const MIN_CHOICES: usize = 2;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderAccountsPayload {
    provider: String,
    automatic: AutomaticAccount,
    /// Set in `antre.toml`, so not changeable here.
    automatic_read_only: bool,
    api_keys: bool,
    logins: bool,
    accounts: Vec<AccountPayload>,
}

#[derive(Serialize)]
struct ProviderChoices {
    automatic: AutomaticAccount,
    accounts: Vec<AccountChoicePayload>,
}

fn text_param<'a>(params: &'a Value, name: &str) -> Option<&'a str> {
    params.get(name).and_then(Value::as_str)
}

fn required_param<'a>(params: &'a Value, name: &str) -> Result<&'a str, ServiceError> {
    text_param(params, name)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ServiceError::message(format!("missing '{name}' parameter")))
}

/// Which kinds of accounts a provider takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AccountKinds {
    api_keys: bool,
    logins: bool,
}

fn account_kinds(provider: &str) -> AccountKinds {
    let custom = is_custom_provider(provider);
    let auth_type = known_providers()
        .iter()
        .find(|known| known.name == provider)
        .map(|known| known.auth_type);
    AccountKinds {
        api_keys: custom || auth_type == Some(AuthType::ApiKey),
        logins: !custom
            && matches!(auth_type, Some(AuthType::ApiKey | AuthType::Oauth))
            && load_oauth_config(provider).is_some(),
    }
}

fn provider_param(params: &Value) -> Result<(String, AccountKinds), ServiceError> {
    let provider = required_param(params, "provider")?;
    let kinds = account_kinds(provider);
    if !(kinds.api_keys || kinds.logins) {
        return Err(ServiceError::message(format!(
            "provider '{provider}' does not take accounts"
        )));
    }
    Ok((provider.to_string(), kinds))
}

impl LiveProviderSetupService {
    /// Use the accounts as they are now, and tell the clients.
    pub(super) async fn accounts_changed(&self, reason: &'static str) {
        self.accounts.rebuild(reason).await;
        self.accounts.announce_change().await;
    }

    fn account_payload(&self, account: &Account) -> Option<AccountPayload> {
        let view = self.accounts.store().view();
        view.by_id(&account.id)
            .map(|resolved| AccountPayload::new(&view, resolved))
    }

    pub(super) async fn accounts_list_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        let view = self.accounts.store().view();
        let in_file = self.automatic_in_file(&provider);
        let automatic = in_file
            .or_else(|| view.provider(&provider).map(|settings| settings.automatic))
            .unwrap_or_default();
        Ok(serde_json::to_value(ProviderAccountsPayload {
            automatic,
            automatic_read_only: in_file.is_some(),
            api_keys: kinds.api_keys,
            logins: kinds.logins,
            accounts: view
                .of(&provider)
                .iter()
                .map(|resolved| AccountPayload::new(&view, resolved))
                .collect(),
            provider,
        })?)
    }

    fn automatic_in_file(&self, provider: &str) -> Option<AutomaticAccount> {
        self.accounts.file_config().get(provider)?.automatic
    }

    pub(super) async fn accounts_save_inner(&self, params: Value) -> ServiceResult {
        let (provider, kinds) = provider_param(&params)?;
        let flag = |name: &str| params.get(name).and_then(Value::as_bool);
        let reference = text_param(&params, "id").filter(|id| !id.trim().is_empty());
        if !kinds.api_keys && reference.is_none() {
            return Err(ServiceError::message(format!(
                "log in to add a {provider} account"
            )));
        }
        let endpoint = text_param(&params, "baseUrl").map(str::to_string);
        validate_provider_base_url(endpoint.as_deref().filter(|url| !url.trim().is_empty()))
            .map_err(ServiceError::message)?;
        let label = text_param(&params, "label").map(str::to_string);
        let key = text_param(&params, "apiKey")
            .filter(|key| !key.trim().is_empty())
            .map(|key| SecretString::from(key.to_string()));
        let has_new_key = key.is_some();
        let store = self.accounts.store();
        let account = match reference {
            Some(reference) => {
                store
                    .change_account(&provider, reference, AccountChange {
                        label,
                        key,
                        endpoint,
                        enabled: flag("enabled"),
                        standby: flag("standby"),
                    })
                    .await
            },
            None => {
                store
                    .add_account(&provider, NewAccount {
                        label,
                        slug: None,
                        key,
                        endpoint,
                        standby: flag("standby").unwrap_or(false),
                    })
                    .await
            },
        }
        .map_err(account_error)?;
        if has_new_key {
            clear_account_limits(&account.id);
        }
        // Renaming an account of a provider turned off does not turn it on.
        if has_new_key || reference.is_none() {
            self.accounts
                .set_enabled(&provider, true)
                .await
                .map_err(ServiceError::message)?;
        }
        self.accounts_changed("account saved").await;
        Ok(serde_json::json!({
            "ok": true,
            "account": self.account_payload(&account),
        }))
    }

    pub(super) async fn accounts_remove_inner(&self, params: Value) -> ServiceResult {
        let (provider, _) = provider_param(&params)?;
        let reference = required_param(&params, "id")?;
        let removed = self
            .accounts
            .store()
            .remove_account(&provider, reference)
            .await
            .map_err(account_error)?;
        clear_account_limits(&removed.id);
        self.accounts_changed("account removed").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn accounts_clear_limits_inner(&self, params: Value) -> ServiceResult {
        let (provider, _) = provider_param(&params)?;
        let reference = required_param(&params, "id")?;
        let account_id = self
            .accounts
            .store()
            .view()
            .find(&provider, reference)
            .map(|resolved| resolved.account.id.clone())
            .ok_or_else(|| ServiceError::message(format!("unknown account '{reference}'")))?;
        clear_account_limits(&account_id);
        self.accounts.announce_change().await;
        Ok(serde_json::json!({ "ok": true, "account": account_id }))
    }

    pub(super) async fn accounts_reorder_inner(&self, params: Value) -> ServiceResult {
        let (provider, _) = provider_param(&params)?;
        let references: Vec<String> = params
            .get("ids")
            .and_then(Value::as_array)
            .ok_or_else(|| ServiceError::message("missing 'ids' parameter"))?
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect();
        self.accounts
            .store()
            .reorder_accounts(&provider, &references)
            .await
            .map_err(account_error)?;
        self.accounts_changed("accounts reordered").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn accounts_automatic_inner(&self, params: Value) -> ServiceResult {
        let (provider, _) = provider_param(&params)?;
        let automatic: AutomaticAccount = params
            .get("automatic")
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok())
            .ok_or_else(|| ServiceError::message("'automatic' must be \"rotate\" or \"first\""))?;
        if self.automatic_in_file(&provider).is_some() {
            return Err(ServiceError::message(format!(
                "automatic is set by providers.{provider}.automatic in antre.toml; change it there"
            )));
        }
        self.accounts
            .store()
            .change_provider(&provider, ProviderChange {
                automatic: Some(automatic),
                ..ProviderChange::default()
            })
            .await
            .map_err(account_error)?;
        self.accounts_changed("automatic changed").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn accounts_choices_inner(&self) -> ServiceResult {
        let view = self.accounts.store().view();
        let providers: BTreeMap<String, ProviderChoices> = self
            .accounts
            .config()
            .providers
            .into_iter()
            .filter(|(provider, entry)| entry.enabled && view.of(provider).len() >= MIN_CHOICES)
            .map(|(provider, entry)| {
                let accounts = view
                    .of(&provider)
                    .iter()
                    .map(|resolved| AccountChoicePayload::new(&view, resolved))
                    .collect();
                (provider, ProviderChoices {
                    automatic: entry.automatic.unwrap_or_default(),
                    accounts,
                })
            })
            .collect();
        Ok(serde_json::json!({ "providers": providers }))
    }

    pub(super) async fn accounts_backups_inner(&self) -> ServiceResult {
        let paths: Vec<String> = backups::credential_backups(&self.accounts.dirs().own)
            .map_err(ServiceError::message)?
            .into_iter()
            .map(|path| path.display().to_string())
            .collect();
        Ok(serde_json::json!({
            "paths": paths,
            "pendingImport": self.accounts.pending_import(),
        }))
    }

    pub(super) async fn accounts_delete_backups_inner(&self) -> ServiceResult {
        let deleted = backups::delete(&self.accounts.dirs().own).map_err(ServiceError::message)?;
        self.accounts.announce_change().await;
        Ok(serde_json::json!({ "ok": true, "deleted": deleted }))
    }

    /// Give the provider's key a new value: the first key added in the UI,
    /// or a new account when there is none.
    pub(super) async fn save_default_key(
        &self,
        provider: &str,
        key: SecretString,
    ) -> Result<Account, ServiceError> {
        let store = self.accounts.store();
        let view = store.view();
        let known = view.of(provider).iter().find(|resolved| {
            let account = &resolved.account;
            account.origin == Origin::Ui && account.credential != antre_accounts::Credential::Oauth
        });
        let account = match known {
            Some(known) => {
                store
                    .change_account(provider, &known.account.id, AccountChange {
                        key: Some(key),
                        ..AccountChange::default()
                    })
                    .await
            },
            None => {
                store
                    .add_account(provider, NewAccount {
                        key: Some(key),
                        ..NewAccount::default()
                    })
                    .await
            },
        }
        .map_err(account_error)?;
        clear_account_limits(&account.id);
        Ok(account)
    }

    /// A server that asks for no key still needs an account to be called
    /// with: the one the UI made, at `endpoint`.
    pub(super) async fn save_keyless_account(
        &self,
        provider: &str,
        endpoint: &str,
    ) -> Result<(), ServiceError> {
        let store = self.accounts.store();
        let view = store.view();
        let usable = |origin_is_ui: bool| {
            view.of(provider)
                .iter()
                .find(|resolved| (resolved.account.origin == Origin::Ui) == origin_is_ui)
        };
        match usable(true) {
            Some(known) if known.account.credential == antre_accounts::Credential::None => {
                store
                    .change_account(provider, &known.account.id, AccountChange {
                        endpoint: Some(endpoint.to_string()),
                        ..AccountChange::default()
                    })
                    .await
                    .map_err(account_error)?;
            },
            Some(_) => {},
            None if usable(false).is_some() => {},
            None => {
                store
                    .add_account(provider, NewAccount {
                        endpoint: Some(endpoint.to_string()),
                        ..NewAccount::default()
                    })
                    .await
                    .map_err(account_error)?;
            },
        }
        Ok(())
    }
}

/// An empty key is the same as none.
pub(super) fn key_param(params: &Value) -> Option<SecretString> {
    text_param(params, "apiKey")
        .map(|key| SecretString::from(key.to_string()))
        .filter(|key| !key.expose_secret().trim().is_empty())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_kinds_follow_the_provider_auth() {
        let kinds = |provider: &str| {
            provider_param(&serde_json::json!({ "provider": provider }))
                .map(|(_, kinds)| (kinds.api_keys, kinds.logins))
        };
        assert_eq!(kinds("openai").unwrap(), (true, false));
        assert_eq!(kinds("custom-box").unwrap(), (true, false));
        assert_eq!(kinds("openai-codex").unwrap(), (false, true));
        assert_eq!(kinds("github-copilot").unwrap(), (false, true));
        assert_eq!(kinds("kimi-code").unwrap(), (true, true));
        assert!(kinds("local-llm").is_err());
        assert!(provider_param(&serde_json::json!({})).is_err());
    }
}
