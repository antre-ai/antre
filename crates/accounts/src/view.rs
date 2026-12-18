//! The accounts as the rest of Antre reads them: in memory, no lock held
//! and no query, so synchronous code can use it.

use std::collections::{BTreeMap, HashMap};

use {
    antre_config::schema::{AccountUnavailable, ProviderAlias},
    antre_oauth::OAuthTokens,
    secrecy::SecretString,
};

use crate::model::{Account, ProviderSettings};

/// A credential in memory.
#[derive(Clone)]
pub(crate) enum Secret {
    Key(SecretString),
    Login { tokens: OAuthTokens, revision: i64 },
}

/// An account and whether it can be called.
#[derive(Clone)]
pub struct ResolvedAccount {
    pub account: Account,
    /// Why it cannot be called; limits are not looked at here.
    pub unavailable: Option<AccountUnavailable>,
    pub(crate) secret: Option<Secret>,
}

impl std::fmt::Debug for ResolvedAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ResolvedAccount")
            .field("account", &self.account)
            .field("unavailable", &self.unavailable)
            .field("secret", &self.secret.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

impl ResolvedAccount {
    /// The API key or setup token, when the account can be called with one.
    #[must_use]
    pub fn key(&self) -> Option<&SecretString> {
        match (&self.unavailable, &self.secret) {
            (None, Some(Secret::Key(key))) => Some(key),
            _ => None,
        }
    }
}

/// What is left of an account that was deleted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemovedAccount {
    pub id: String,
    pub provider: String,
    pub label: String,
}

/// What a saved account choice means now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountChoice {
    /// Follow the provider's setting.
    Automatic,
    Account(Account),
    /// Runs on Automatic, and the user is told which account went away.
    Removed {
        label: String,
    },
}

/// Every account, as of the last change.
#[derive(Debug, Clone, Default)]
pub struct AccountView {
    /// Live accounts by provider, in the order Automatic tries them.
    pub(crate) accounts: BTreeMap<String, Vec<ResolvedAccount>>,
    pub(crate) removed: HashMap<String, RemovedAccount>,
    pub(crate) providers: BTreeMap<String, ProviderSettings>,
    pub(crate) aliases: HashMap<String, ProviderAlias>,
}

impl AccountView {
    /// A provider's accounts, the ones that cannot be called included.
    #[must_use]
    pub fn of(&self, provider: &str) -> &[ResolvedAccount] {
        self.accounts.get(provider).map_or(&[], Vec::as_slice)
    }

    pub fn all(&self) -> impl Iterator<Item = &ResolvedAccount> {
        self.accounts.values().flatten()
    }

    #[must_use]
    pub fn by_id(&self, id: &str) -> Option<&ResolvedAccount> {
        self.all().find(|resolved| resolved.account.id == id)
    }

    /// The account `reference` (id or slug) names on `provider`.
    #[must_use]
    pub fn find(&self, provider: &str, reference: &str) -> Option<&ResolvedAccount> {
        self.of(provider)
            .iter()
            .find(|resolved| resolved.account.id == reference || resolved.account.slug == reference)
    }

    /// What a saved choice means for a call to `provider`. An account of
    /// another provider is ignored.
    #[must_use]
    pub fn choice(&self, provider: &str, reference: Option<&str>) -> AccountChoice {
        let Some(reference) = reference.map(str::trim).filter(|text| !text.is_empty()) else {
            return AccountChoice::Automatic;
        };
        if let Some(found) = self.find(provider, reference) {
            return AccountChoice::Account(found.account.clone());
        }
        if self.by_id(reference).is_some() {
            return AccountChoice::Automatic;
        }
        match self.removed.get(reference) {
            Some(removed) if removed.provider != provider => AccountChoice::Automatic,
            Some(removed) => AccountChoice::Removed {
                label: removed.label.clone(),
            },
            None => AccountChoice::Removed {
                label: reference.to_string(),
            },
        }
    }

    /// The accounts Automatic uses, in order: the regular ones that can be
    /// called, or the standby ones when there is none.
    #[must_use]
    pub fn automatic(&self, provider: &str) -> Vec<&ResolvedAccount> {
        let usable = |standby: bool| {
            self.of(provider)
                .iter()
                .filter(|resolved| {
                    resolved.unavailable.is_none() && resolved.account.standby == standby
                })
                .collect::<Vec<_>>()
        };
        let regular = usable(false);
        if regular.is_empty() {
            usable(true)
        } else {
            regular
        }
    }

    #[must_use]
    pub fn provider(&self, id: &str) -> Option<&ProviderSettings> {
        self.providers.get(id)
    }

    pub fn providers(&self) -> impl Iterator<Item = &ProviderSettings> {
        self.providers.values()
    }

    #[must_use]
    pub fn alias(&self, old_provider: &str) -> Option<&ProviderAlias> {
        self.aliases.get(old_provider)
    }
}
