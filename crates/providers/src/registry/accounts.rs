//! Several accounts per provider: each model of a provider with accounts is
//! served by an [`AccountPool`] holding one provider instance per account.
//!
//! An account's instances come from the normal registration code run on a
//! copy of the config where the provider's credential is the account's, so
//! every provider family gets accounts without its own support for them.

use std::{collections::HashMap, sync::Arc};

use {
    antre_agents::{
        model::LlmProvider,
        provider_accounts::{AccountPool, PoolAccount},
    },
    antre_config::schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    secrecy::ExposeSecret,
};

use {super::ProviderRegistry, crate::discovered_model::DiscoveredModel};

/// Id of the implicit account made from the provider's own `api_key` /
/// `setup_token` when it differs from every listed account.
pub const PRIMARY_ACCOUNT_ID: &str = "primary";

fn same_secret(
    left: &Option<secrecy::SecretString>,
    right: &Option<secrecy::SecretString>,
) -> bool {
    let expose = |secret: &Option<secrecy::SecretString>| {
        secret
            .as_ref()
            .map(|value| value.expose_secret().trim().to_string())
            .filter(|value| !value.is_empty())
    };
    expose(left) == expose(right)
}

/// The accounts a provider's calls go through, in order: the provider's own
/// credential first when no account repeats it (a key in `antre.toml` next
/// to accounts added in the UI), then each account that has a credential.
#[must_use]
pub fn effective_accounts(entry: &ProviderEntry) -> Vec<ProviderAccount> {
    let mut accounts: Vec<ProviderAccount> = entry
        .accounts
        .iter()
        .filter(|account| account.has_credential() && !account.id.trim().is_empty())
        .cloned()
        .collect();
    if accounts.is_empty() {
        return accounts;
    }
    let primary = ProviderAccount {
        id: PRIMARY_ACCOUNT_ID.into(),
        api_key: entry.api_key.clone(),
        setup_token: entry.setup_token.clone(),
        ..Default::default()
    };
    let repeated = accounts.iter().any(|account| {
        !account.oauth
            && same_secret(&account.api_key, &primary.api_key)
            && same_secret(&account.setup_token, &primary.setup_token)
    });
    if primary.has_credential() && !repeated {
        accounts.insert(0, primary);
    }
    accounts
}

/// The config one account's instances are registered from: only `provider`,
/// with the account's credential and endpoint.
pub(super) fn account_config(
    config: &ProvidersConfig,
    provider: &str,
    entry: &ProviderEntry,
    account: &ProviderAccount,
) -> ProvidersConfig {
    let mut overlay_entry = entry.clone();
    if account.oauth {
        overlay_entry.api_key = None;
        overlay_entry.setup_token = None;
        overlay_entry.oauth_account = Some(account.id.clone());
    } else {
        overlay_entry.api_key = account.api_key.clone();
        overlay_entry.setup_token = account.setup_token.clone();
        overlay_entry.oauth_account = None;
    }
    if account.base_url.is_some() {
        overlay_entry.base_url = account.base_url.clone();
    }
    overlay_entry.accounts = Vec::new();
    overlay_entry.account_scoped = true;
    ProvidersConfig {
        offered: vec![provider.to_string()],
        show_legacy_models: config.show_legacy_models,
        allow_claude_subscription_tokens: config.allow_claude_subscription_tokens,
        external_credentials: Vec::new(),
        providers: HashMap::from([(provider.to_string(), overlay_entry)]),
        local_models: Vec::new(),
    }
}

impl ProviderRegistry {
    /// Replace each model of a provider with accounts by a pool over them.
    /// Safe to run again after models were added: pools are rebuilt from
    /// the config, never from the providers already registered.
    pub(crate) fn apply_accounts(
        &mut self,
        config: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
        prefetched: &HashMap<String, Vec<DiscoveredModel>>,
    ) {
        for (name, entry) in &config.providers {
            if entry.accounts.is_empty() || !config.is_enabled(name) {
                continue;
            }
            let mut members: HashMap<String, Vec<PoolAccount>> = HashMap::new();
            for account in effective_accounts(entry) {
                let overlay = account_config(config, name, entry, &account);
                let mut instances = Self::empty();
                instances.global_cw_overrides = self.global_cw_overrides.clone();
                instances.register_all_providers(&overlay, env_overrides, prefetched);
                for (model_id, provider) in instances.providers {
                    if !self.providers.contains_key(&model_id) {
                        continue;
                    }
                    members.entry(model_id).or_default().push(PoolAccount {
                        id: account.id.clone(),
                        label: account.display_label().to_string(),
                        provider,
                    });
                }
            }
            let mut pooled = 0usize;
            for (model_id, accounts) in members {
                if let Some(pool) = AccountPool::new(name.clone(), accounts) {
                    self.providers
                        .insert(model_id, Arc::new(pool) as Arc<dyn LlmProvider>);
                    pooled += 1;
                }
            }
            tracing::debug!(provider = %name, models = pooled, "provider accounts pooled");
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
