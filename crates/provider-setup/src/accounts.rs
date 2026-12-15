//! Several accounts per provider in `provider_keys.json`.
//!
//! A provider saved before accounts existed has a single `apiKey`; it reads
//! as one account with id [`LEGACY_ACCOUNT_ID`] and is written as an
//! `accounts` list on the first account change. `apiKey` then mirrors the
//! first account's key for readers that only know one key.

use {
    antre_config::schema::ProviderAccount,
    antre_oauth::types::{deserialize_option_secret, serialize_option_secret},
    secrecy::{ExposeSecret, SecretString},
};

use crate::{
    error::{Error, Result},
    key_store::{KeyStore, ProviderConfig},
};

/// Id given to the key a provider had before it had accounts.
pub const LEGACY_ACCOUNT_ID: &str = "default";

/// One saved account of a provider.
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAccount {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(
        default,
        serialize_with = "serialize_option_secret",
        deserialize_with = "deserialize_option_secret",
        skip_serializing_if = "Option::is_none"
    )]
    pub api_key: Option<SecretString>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// An OAuth login: its tokens are in the OAuth token store under this
    /// account's id (see [`antre_oauth::TokenKey`]).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub oauth: bool,
    /// Who the OAuth login belongs to (email or user name), when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub login: Option<String>,
}

impl std::fmt::Debug for StoredAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredAccount")
            .field("id", &self.id)
            .field("label", &self.label)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field("base_url", &self.base_url)
            .field("oauth", &self.oauth)
            .field("login", &self.login)
            .finish()
    }
}

impl From<&StoredAccount> for ProviderAccount {
    fn from(account: &StoredAccount) -> Self {
        Self {
            id: account.id.clone(),
            label: account.label.clone(),
            api_key: account.api_key.clone(),
            setup_token: None,
            base_url: account.base_url.clone(),
            oauth: account.oauth,
        }
    }
}

/// Fields of an account to create or change; `None` keeps the current value.
#[derive(Default)]
pub struct AccountChange {
    /// Existing account to change; a new account when `None`.
    pub id: Option<String>,
    pub label: Option<String>,
    pub api_key: Option<SecretString>,
    /// Empty clears the account's own endpoint.
    pub base_url: Option<String>,
}

impl ProviderConfig {
    /// The provider's accounts, the legacy single key included.
    #[must_use]
    pub fn account_list(&self) -> Vec<StoredAccount> {
        if !self.accounts.is_empty() {
            return self.accounts.clone();
        }
        self.api_key
            .as_ref()
            .filter(|key| !key.trim().is_empty())
            .map(|key| StoredAccount {
                id: LEGACY_ACCOUNT_ID.into(),
                label: None,
                api_key: Some(SecretString::from(key.clone())),
                ..StoredAccount::default()
            })
            .into_iter()
            .collect()
    }

    pub(crate) fn set_accounts(&mut self, accounts: Vec<StoredAccount>) {
        self.api_key = accounts
            .first()
            .and_then(|account| account.api_key.as_ref())
            .map(|key| key.expose_secret().to_string());
        self.accounts = accounts;
    }
}

pub(crate) fn slug(label: &str) -> String {
    let mut out = String::new();
    for ch in label.trim().chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let trimmed = out.trim_end_matches('-');
    if trimmed.is_empty() {
        "account".into()
    } else {
        trimmed.chars().take(32).collect()
    }
}

fn unique_id(base: &str, accounts: &[StoredAccount]) -> String {
    let taken: Vec<&str> = accounts.iter().map(|account| account.id.as_str()).collect();
    unique_id_among(base, &taken)
}

/// `base`, or `base-2`, `base-3`... the first one not in `taken`.
pub(crate) fn unique_id_among(base: &str, taken: &[&str]) -> String {
    let taken = |id: &str| taken.contains(&id);
    if !taken(base) {
        return base.to_string();
    }
    (2..)
        .map(|n| format!("{base}-{n}"))
        .find(|id| !taken(id))
        .unwrap_or_else(|| base.to_string())
}

fn non_empty(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl KeyStore {
    /// A provider's accounts, in the order calls try them.
    #[must_use]
    pub fn accounts(&self, provider: &str) -> Vec<StoredAccount> {
        self.load_config(provider)
            .map(|config| config.account_list())
            .unwrap_or_default()
    }

    pub(crate) fn mutate_accounts<T>(
        &self,
        provider: &str,
        change: impl FnOnce(&mut Vec<StoredAccount>) -> Result<T>,
    ) -> Result<T> {
        let guard = self.lock();
        let mut configs = Self::load_all_configs_from_path(&guard.path);
        let entry = configs.entry(provider.to_string()).or_default();
        let mut accounts = entry.account_list();
        let out = change(&mut accounts)?;
        entry.set_accounts(accounts);
        Self::save_all_configs_to_path(&guard.path, &configs)?;
        Ok(out)
    }

    /// Create an account, or change the one `change.id` names.
    pub fn save_account(&self, provider: &str, change: AccountChange) -> Result<StoredAccount> {
        self.mutate_accounts(provider, |accounts| {
            let label = non_empty(change.label);
            let api_key = change
                .api_key
                .filter(|key| !key.expose_secret().trim().is_empty());
            let index = match change.id.as_deref() {
                Some(id) => accounts
                    .iter()
                    .position(|account| account.id == id)
                    .ok_or_else(|| Error::message(format!("unknown account: {id}")))?,
                None => {
                    if api_key.is_none() {
                        return Err(Error::message("a new account needs an API key"));
                    }
                    let id = unique_id(&slug(label.as_deref().unwrap_or("account")), accounts);
                    accounts.push(StoredAccount {
                        id,
                        ..StoredAccount::default()
                    });
                    accounts.len() - 1
                },
            };
            let account = &mut accounts[index];
            if account.oauth && api_key.is_some() {
                return Err(Error::message(
                    "an OAuth login takes no API key: log in again instead",
                ));
            }
            if label.is_some() {
                account.label = label;
            }
            if api_key.is_some() {
                account.api_key = api_key;
            }
            if let Some(url) = change.base_url {
                account.base_url = non_empty(Some(url));
            }
            Ok(account.clone())
        })
    }

    /// Remove an account; `false` when the provider has no such account.
    pub fn remove_account(&self, provider: &str, id: &str) -> Result<bool> {
        self.mutate_accounts(provider, |accounts| {
            let before = accounts.len();
            accounts.retain(|account| account.id != id);
            Ok(accounts.len() != before)
        })
    }

    /// Put the accounts in the order of `ids`, which must name each once.
    pub fn reorder_accounts(&self, provider: &str, ids: &[String]) -> Result<()> {
        self.mutate_accounts(provider, |accounts| {
            let mut ordered = Vec::with_capacity(accounts.len());
            for id in ids {
                let index = accounts
                    .iter()
                    .position(|account| &account.id == id)
                    .ok_or_else(|| Error::message(format!("unknown account: {id}")))?;
                ordered.push(accounts.remove(index));
            }
            if !accounts.is_empty() {
                return Err(Error::message("the new order must list every account"));
            }
            *accounts = ordered;
            Ok(())
        })
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
