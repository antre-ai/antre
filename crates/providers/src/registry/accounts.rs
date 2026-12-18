//! The accounts of each provider: every model of a provider with accounts is
//! served by an [`AccountPool`] over one provider instance per account.
//!
//! An account's instances come from the normal registration code run on a
//! copy of the config where the provider's credential is the account's, so
//! every provider family gets accounts without its own support for them.
//! With `accounts_resolved` that credential is the only one the copy can
//! use; otherwise the environment and files still complete it.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use {
    antre_agents::{
        model::{AccountRef, LlmProvider},
        provider_accounts::{AccountPool, PoolAccount},
        provider_chain::forget_automatic_block,
    },
    antre_config::schema::{
        AccountUnavailable, AutomaticAccount, ProviderAccount, ProviderAlias, ProviderEntry,
        ProvidersConfig, RemovedProviderAccount,
    },
    secrecy::ExposeSecret,
};

use {super::ProviderRegistry, crate::discovered_model::DiscoveredModel};

/// Without resolved accounts, the id of the implicit account made from the
/// provider's own `api_key` / `setup_token` when it differs from every listed
/// account. With them it is a name like any other.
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

/// How calls and errors name an account of `provider`. Without a database id
/// the provider goes in, because limits are kept by id alone.
pub(crate) fn account_ref(provider: &str, account: &ProviderAccount) -> AccountRef {
    AccountRef {
        id: account
            .uid
            .clone()
            .unwrap_or_else(|| format!("{provider}/{}", account.id)),
        slug: account.id.clone(),
        label: account.display_label().to_string(),
    }
}

/// The accounts Automatic goes through, in order. A standby account serves
/// only a provider without a usable regular one; limits are not looked at,
/// so a limit never wakes it.
#[must_use]
pub fn automatic_accounts(entry: &ProviderEntry) -> Vec<&ProviderAccount> {
    let mut accounts = usable_accounts(entry);
    if entry.automatic == Some(AutomaticAccount::First) {
        accounts.truncate(1);
    }
    accounts
}

/// The regular accounts that can be called, or the standby ones when there
/// is none.
fn usable_accounts(entry: &ProviderEntry) -> Vec<&ProviderAccount> {
    let usable = |standby: bool| {
        entry
            .accounts
            .iter()
            .filter(|account| account.unavailable.is_none() && account.standby == standby)
            .collect::<Vec<_>>()
    };
    let mut accounts = usable(false);
    if accounts.is_empty() {
        accounts = usable(true);
    }
    accounts
}

/// The accounts a provider's model list can be asked with, in order.
/// `automatic = "first"` is about which account answers, so it is ignored.
#[must_use]
pub fn discovery_accounts(config: &ProvidersConfig, entry: &ProviderEntry) -> Vec<ProviderAccount> {
    if config.accounts_resolved {
        usable_accounts(entry).into_iter().cloned().collect()
    } else {
        effective_accounts(entry)
    }
}

/// The account whose credential `provider`'s entry holds in a resolved
/// config that went through [`lead_config`].
pub(crate) fn lead_account<'a>(
    config: &'a ProvidersConfig,
    provider: &str,
) -> Option<&'a ProviderAccount> {
    if !config.accounts_resolved {
        return None;
    }
    automatic_accounts(config.get(provider)?).first().copied()
}

/// Give `entry` the credential and endpoint of `account`, and no other.
fn use_account(entry: &mut ProviderEntry, account: &ProviderAccount) {
    entry.api_key = None;
    entry.setup_token = None;
    entry.oauth_account = None;
    if account.oauth {
        entry.oauth_account = Some(account.uid.clone().unwrap_or_else(|| account.id.clone()));
    } else {
        entry.api_key.clone_from(&account.api_key);
        entry.setup_token.clone_from(&account.setup_token);
    }
    if account.base_url.is_some() {
        entry.base_url.clone_from(&account.base_url);
    }
}

/// The config where each provider has the credential of the account Automatic
/// starts with: what discovery, the main registration and the tools that
/// call a provider directly use. A provider none of whose accounts can be
/// called is off.
#[must_use]
pub fn lead_config(config: &ProvidersConfig) -> ProvidersConfig {
    if !config.accounts_resolved {
        return config
            .with_account_credentials()
            .unwrap_or_else(|| config.clone());
    }
    let mut lead = config.clone();
    for entry in lead.providers.values_mut() {
        if entry.accounts.is_empty() {
            continue;
        }
        let Some(account) = automatic_accounts(entry).first().copied().cloned() else {
            entry.enabled = false;
            continue;
        };
        use_account(entry, &account);
        entry.accounts = vec![account];
    }
    lead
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
    use_account(&mut overlay_entry, account);
    overlay_entry.accounts = if config.accounts_resolved {
        vec![account.clone()]
    } else {
        Vec::new()
    };
    overlay_entry.account_scoped = true;
    ProvidersConfig {
        offered: vec![provider.to_string()],
        show_legacy_models: config.show_legacy_models,
        allow_claude_subscription_tokens: config.allow_claude_subscription_tokens,
        external_credentials: Vec::new(),
        providers: HashMap::from([(provider.to_string(), overlay_entry)]),
        local_models: Vec::new(),
        accounts_resolved: config.accounts_resolved,
        aliases: HashMap::new(),
        removed_accounts: HashMap::new(),
    }
}

/// `entry` with its accounts in the order retry `round` asks them for models:
/// each round starts with the next one, and the others follow when it is
/// refused.
#[must_use]
pub fn discovery_round(
    config: &ProvidersConfig,
    entry: &ProviderEntry,
    round: usize,
) -> ProviderEntry {
    let mut accounts = discovery_accounts(config, entry);
    let mut turned = entry.clone();
    if accounts.is_empty() {
        return turned;
    }
    let start = round % accounts.len();
    accounts.rotate_left(start);
    use_account(&mut turned, &accounts[0]);
    turned.accounts = accounts;
    turned.account_scoped = true;
    turned
}

/// An account a call can name, usable or not.
#[derive(Debug, Clone)]
pub(super) struct KnownAccount {
    pub(super) account: AccountRef,
    pub(super) unavailable: Option<AccountUnavailable>,
}

/// A configured provider and its accounts.
#[derive(Debug, Clone)]
pub(super) struct KnownProvider {
    /// Its key in the config.
    pub(super) name: String,
    /// What its models are registered under.
    pub(super) label: String,
    pub(super) enabled: bool,
    pub(super) accounts: Vec<KnownAccount>,
}

impl KnownProvider {
    fn new(config: &ProvidersConfig, name: &str, entry: &ProviderEntry) -> Self {
        let accounts = if config.accounts_resolved {
            entry.accounts.clone()
        } else {
            effective_accounts(entry)
        };
        Self {
            name: name.to_string(),
            label: entry.alias.clone().unwrap_or_else(|| name.to_string()),
            enabled: config.is_enabled(name),
            accounts: accounts
                .iter()
                .map(|account| KnownAccount {
                    account: account_ref(name, account),
                    unavailable: account.unavailable,
                })
                .collect(),
        }
    }

    /// Whether a model registered under `registered` is one of this
    /// provider's: backup clients have their own names.
    fn serves(&self, registered: &str) -> bool {
        registered == self.name
            || registered == self.label
            || registered.strip_prefix("genai/") == Some(self.name.as_str())
            || (registered == "async-openai" && self.name == "openai")
    }
}

/// What the registry knows about accounts beside the pools themselves.
#[derive(Default)]
pub(crate) struct AccountBook {
    pub(super) providers: Vec<KnownProvider>,
    pub(super) removed: HashMap<String, RemovedProviderAccount>,
    pub(super) aliases: HashMap<String, ProviderAlias>,
    /// Every account that can be called for a model, by model id.
    pub(super) members: HashMap<String, Vec<PoolAccount>>,
}

impl AccountBook {
    /// The provider whose models are registered under `registered`.
    pub(super) fn provider(&self, registered: &str) -> Option<&KnownProvider> {
        self.providers
            .iter()
            .find(|provider| provider.name == registered)
            .or_else(|| self.providers.iter().find(|known| known.serves(registered)))
    }
}

impl ProviderRegistry {
    /// The live accounts of a provider in the config's order, those that
    /// cannot be called included.
    #[must_use]
    pub fn accounts_of(&self, provider: &str) -> Vec<AccountRef> {
        self.accounts
            .provider(provider)
            .into_iter()
            .flat_map(|known| &known.accounts)
            .map(|known| known.account.clone())
            .collect()
    }

    /// The provider and the account behind an account id.
    #[must_use]
    pub fn account_by_id(&self, id: &str) -> Option<(String, AccountRef)> {
        self.accounts.providers.iter().find_map(|provider| {
            let known = provider
                .accounts
                .iter()
                .find(|known| known.account.id == id)?;
            Some((provider.name.clone(), known.account.clone()))
        })
    }

    /// Replace each model of a provider with accounts by a pool over them.
    /// Safe to run again after models were added or replaced: those already
    /// pooled are left alone. `only` limits it to some providers.
    pub(crate) fn apply_accounts(
        &mut self,
        config: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
        prefetched: &HashMap<String, Vec<DiscoveredModel>>,
        only: Option<&HashSet<&str>>,
    ) {
        self.accounts.removed.clone_from(&config.removed_accounts);
        self.accounts.aliases.clone_from(&config.aliases);
        self.accounts.providers = config
            .providers
            .iter()
            .map(|(name, entry)| KnownProvider::new(config, name, entry))
            .collect();
        let registered = &self.providers;
        self.accounts
            .members
            .retain(|model_id, _| registered.contains_key(model_id));

        for (name, entry) in &config.providers {
            if entry.accounts.is_empty()
                || !config.is_enabled(name)
                || only.is_some_and(|only| !only.contains(name.as_str()))
            {
                continue;
            }
            let known = KnownProvider::new(config, name, entry);
            let targets: Vec<String> = self
                .models
                .iter()
                .filter(|info| known.serves(&info.provider))
                .filter(|info| !self.accounts.members.contains_key(&info.id))
                .map(|info| info.id.clone())
                .collect();
            if targets.is_empty() {
                continue;
            }
            self.pool_models(config, name, entry, &targets, |overlay, context_windows| {
                let mut instances = Self::empty();
                instances.global_cw_overrides.clone_from(context_windows);
                instances.register_all_providers(overlay, env_overrides, prefetched);
                instances
            });
            tracing::debug!(provider = %name, models = targets.len(), "provider accounts pooled");
        }
    }

    fn pool_models(
        &mut self,
        config: &ProvidersConfig,
        name: &str,
        entry: &ProviderEntry,
        targets: &[String],
        register: impl Fn(&ProvidersConfig, &HashMap<String, u32>) -> Self,
    ) {
        let (usable, automatic): (Vec<ProviderAccount>, Vec<AccountRef>) =
            if config.accounts_resolved {
                let usable = entry
                    .accounts
                    .iter()
                    .filter(|account| account.unavailable.is_none());
                let automatic = automatic_accounts(entry)
                    .into_iter()
                    .map(|account| account_ref(name, account));
                (usable.cloned().collect(), automatic.collect())
            } else {
                let accounts = effective_accounts(entry);
                let automatic = accounts
                    .iter()
                    .map(|account| account_ref(name, account))
                    .collect();
                (accounts, automatic)
            };
        // The main registration already made the lead account's instances.
        let lead = automatic.first().filter(|_| config.accounts_resolved);
        let global_cw_overrides = self.global_cw_overrides.clone();
        let mut members: HashMap<&str, Vec<PoolAccount>> = HashMap::new();
        for account in &usable {
            let account_ref = account_ref(name, account);
            let instances = (lead != Some(&account_ref)).then(|| {
                register(
                    &account_config(config, name, entry, account),
                    &global_cw_overrides,
                )
                .providers
            });
            let providers = instances.as_ref().unwrap_or(&self.providers);
            for model_id in targets {
                if let Some(provider) = providers.get(model_id) {
                    members.entry(model_id).or_default().push(PoolAccount {
                        account: account_ref.clone(),
                        provider: Arc::clone(provider),
                    });
                }
            }
        }
        for (model_id, accounts) in members {
            let pooled = accounts
                .iter()
                .filter(|member| automatic.contains(&member.account))
                .cloned()
                .collect();
            if let Some(pool) = AccountPool::new(name, pooled) {
                self.providers
                    .insert(model_id.to_string(), Arc::new(pool) as Arc<dyn LlmProvider>);
                forget_automatic_block(model_id);
            }
            self.accounts.members.insert(model_id.to_string(), accounts);
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
