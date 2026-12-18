//! The provider configuration with every credential filled in.

use {
    antre_config::schema::{
        AutomaticAccount, ProviderAccount, ProvidersConfig, RemovedProviderAccount, WireApi,
    },
    std::collections::HashMap,
};

use crate::{
    model::Credential,
    view::{AccountView, ResolvedAccount, Secret},
};

impl From<&ResolvedAccount> for ProviderAccount {
    fn from(resolved: &ResolvedAccount) -> Self {
        let account = &resolved.account;
        let key = resolved.key().cloned();
        let (api_key, setup_token) = match account.credential {
            Credential::SetupToken => (None, key),
            _ => (key, None),
        };
        Self {
            id: account.slug.clone(),
            enabled: account.enabled,
            label: account.label.clone(),
            api_key,
            setup_token,
            base_url: account.endpoint.clone(),
            oauth: account.credential == Credential::Oauth,
            replaces: None,
            replaces_models: HashMap::new(),
            uid: Some(account.id.clone()),
            standby: account.standby,
            unavailable: resolved.unavailable,
        }
    }
}

impl AccountView {
    /// `base` with the settings made in the UI and every account, so that
    /// nothing else looks a credential up. A value in `base` wins over the
    /// UI's, except preferred models, where the UI's come first.
    #[must_use]
    pub fn providers_config(&self, base: &ProvidersConfig) -> ProvidersConfig {
        let mut config = base.clone();
        for settings in self.providers.values() {
            let accounts = self.of(&settings.id);
            let known = config.providers.contains_key(&settings.id);
            if !known && accounts.is_empty() && !settings.added_in_ui && settings.enabled {
                continue;
            }
            let entry = config.providers.entry(settings.id.clone()).or_default();
            entry.enabled &= settings.enabled;
            if entry.base_url.is_none() {
                entry.base_url.clone_from(&settings.endpoint);
            }
            if let Some(wire_api) = settings.wire_api
                && entry.wire_api == WireApi::default()
            {
                entry.wire_api = wire_api;
            }
            if entry.automatic.is_none() && settings.automatic != AutomaticAccount::default() {
                entry.automatic = Some(settings.automatic);
            }
            // The file's entry stays when both name a model: it may describe it.
            let mut from_file = std::mem::take(&mut entry.models);
            for model in &settings.models {
                let position = from_file.iter().position(|known| known.id() == model);
                entry.models.push(match position {
                    Some(index) => from_file.remove(index),
                    None => model.clone().into(),
                });
            }
            entry.models.append(&mut from_file);
        }
        for (name, entry) in &mut config.providers {
            entry.api_key = None;
            entry.setup_token = None;
            entry.accounts = self.of(name).iter().map(ProviderAccount::from).collect();
        }
        config.aliases.clone_from(&self.aliases);
        config.removed_accounts = self
            .removed
            .values()
            .map(|removed| {
                (removed.id.clone(), RemovedProviderAccount {
                    provider: removed.provider.clone(),
                    label: removed.label.clone(),
                })
            })
            .collect();
        config.accounts_resolved = true;
        config
    }

    /// The tokens of a login that can be used now, with their revision.
    #[must_use]
    pub fn login_tokens(&self, account_id: &str) -> Option<(antre_oauth::OAuthTokens, i64)> {
        match &self.by_id(account_id)?.secret {
            Some(Secret::Login { tokens, revision }) => Some((tokens.clone(), *revision)),
            _ => None,
        }
    }
}
