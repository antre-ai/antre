//! OAuth logins as provider accounts (Codex, Copilot, Kimi Code).
//!
//! The account list lives in `provider_keys.json` like API-key accounts;
//! each login's tokens live in the OAuth token store under the account's
//! [`TokenKey`]. A login made before accounts existed is the `default`
//! account: it is shown alone while nothing is listed and is written into
//! the list on the first account change, never rewritten on read.

use antre_oauth::{DEFAULT_ACCOUNT_ID, TokenKey, TokenStore, login_hint};

use crate::{
    accounts::{StoredAccount, slug, unique_id_among},
    error::{Error, Result},
    key_store::KeyStore,
};

/// Namespace of the API token Copilot caches per login.
const COPILOT_API_NAMESPACE: &str = "github-copilot-api";

/// A finished login to record as an account.
#[derive(Debug, Clone, Default)]
pub struct OAuthLogin {
    pub id: String,
    pub label: Option<String>,
    /// Email or user name, when the provider told us.
    pub login: Option<String>,
}

/// The default login as an account, when it has tokens.
fn default_login(token_store: &TokenStore, provider: &str) -> Option<StoredAccount> {
    let tokens = token_store.load(provider)?;
    Some(StoredAccount {
        id: DEFAULT_ACCOUNT_ID.into(),
        oauth: true,
        login: login_hint(&tokens),
        ..StoredAccount::default()
    })
}

/// A provider's accounts as listed: the stored ones, or the default login
/// alone when none are stored.
#[must_use]
pub fn listed_accounts(
    key_store: &KeyStore,
    token_store: &TokenStore,
    provider: &str,
) -> Vec<StoredAccount> {
    let stored = key_store.accounts(provider);
    if !stored.is_empty() {
        return stored;
    }
    default_login(token_store, provider).into_iter().collect()
}

/// An id for a new login: from its label, unused by any listed account,
/// stored token or flow in progress, and never the default login's.
#[must_use]
pub fn new_login_id(
    key_store: &KeyStore,
    token_store: &TokenStore,
    provider: &str,
    label: Option<&str>,
    in_progress: &[String],
) -> String {
    let listed: Vec<String> = key_store
        .accounts(provider)
        .into_iter()
        .map(|account| account.id)
        .collect();
    let stored = token_store.accounts(provider);
    let taken: Vec<&str> = listed
        .iter()
        .chain(&stored)
        .chain(in_progress)
        .map(String::as_str)
        .chain([DEFAULT_ACCOUNT_ID])
        .collect();
    unique_id_among(&slug(label.unwrap_or("account")), &taken)
}

/// Delete one login's tokens, and what the provider cached for it.
pub fn delete_login_tokens(token_store: &TokenStore, provider: &str, account_id: &str) {
    let key = TokenKey::new(provider, Some(account_id));
    let _ = token_store.delete(&key.storage_key());
    if provider == "github-copilot" {
        let _ = token_store.delete(&key.sibling(COPILOT_API_NAMESPACE).storage_key());
    }
}

impl KeyStore {
    /// Record a finished login as an account. When the provider listed no
    /// account yet, its default login goes first so it stays in use.
    pub fn record_oauth_login(
        &self,
        provider: &str,
        token_store: &TokenStore,
        login: OAuthLogin,
    ) -> Result<StoredAccount> {
        let default = default_login(token_store, provider);
        self.mutate_accounts(provider, |accounts| {
            if accounts.is_empty()
                && login.id != DEFAULT_ACCOUNT_ID
                && let Some(default) = default
            {
                accounts.push(default);
            }
            let index = match accounts.iter().position(|a| a.id == login.id) {
                Some(index) => index,
                None => {
                    accounts.push(StoredAccount {
                        id: login.id.clone(),
                        oauth: true,
                        ..StoredAccount::default()
                    });
                    accounts.len() - 1
                },
            };
            let account = &mut accounts[index];
            if !account.oauth {
                return Err(Error::message(format!(
                    "account {} holds an API key, not a login",
                    account.id
                )));
            }
            if let Some(label) = login.label.filter(|l| !l.trim().is_empty()) {
                account.label = Some(label.trim().to_string());
            }
            if login.login.is_some() {
                account.login = login.login;
            }
            Ok(account.clone())
        })
    }

    /// Write the default login into the list before the list changes, so a
    /// rename or reorder applies to it too. No-op once anything is listed.
    pub fn list_default_login(&self, provider: &str, token_store: &TokenStore) -> Result<()> {
        if !self.accounts(provider).is_empty() {
            return Ok(());
        }
        let Some(default) = default_login(token_store, provider) else {
            return Ok(());
        };
        self.mutate_accounts(provider, |accounts| {
            if accounts.is_empty() {
                accounts.push(default);
            }
            Ok(())
        })
    }

    /// Forget every account of a provider.
    pub fn clear_accounts(&self, provider: &str) -> Result<()> {
        if self
            .load_config(provider)
            .is_none_or(|config| config.accounts.is_empty())
        {
            return Ok(());
        }
        self.mutate_accounts(provider, |accounts| {
            accounts.clear();
            Ok(())
        })
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
