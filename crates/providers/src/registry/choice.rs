//! What a saved model and account choice runs on: old provider ids, pinned
//! accounts, and the failover chain behind them.

use std::sync::Arc;

use {
    antre_agents::{
        model::{AccountRef, LlmProvider},
        provider_accounts::AccountPool,
        provider_chain::ProviderChain,
    },
    antre_config::schema::{FailoverConfig, ModelChoice},
};

use {
    super::{
        ProviderRegistry,
        accounts::{KnownAccount, KnownProvider},
        unavailable_account::{UnavailableAccount, WhyUnavailable},
    },
    crate::model_id::{
        MODEL_ID_NAMESPACE_SEP, REASONING_SUFFIX_SEP, namespaced_model_id, raw_model_id,
        split_reasoning_suffix,
    },
};

/// What a saved choice means now, to store it or show it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedModel {
    /// The current model id; the one asked for when nothing replaces it.
    pub model_id: String,
    /// `None` is Automatic.
    pub account: Option<AccountRef>,
    /// The chosen account was deleted: calls run on Automatic, and the user
    /// is told this name.
    pub removed_label: Option<String>,
}

/// A model id brought up to date, without its reasoning suffix.
struct Located {
    model_id: String,
    registered: bool,
    /// The account an old provider id stands for.
    account: Option<String>,
}

#[derive(Default)]
struct NamedAccount {
    account: Option<KnownAccount>,
    removed_label: Option<String>,
}

fn blank_is_none(reference: Option<&str>) -> Option<&str> {
    reference.map(str::trim).filter(|text| !text.is_empty())
}

fn provider_of(model_id: &str) -> Option<&str> {
    model_id
        .split_once(MODEL_ID_NAMESPACE_SEP)
        .map(|(provider, _)| provider)
}

impl ProviderRegistry {
    fn is_live_provider(&self, provider: &str) -> bool {
        self.accounts.provider(provider).is_some()
            || self.models.iter().any(|info| info.provider == provider)
    }

    fn locate(&self, model_id: &str) -> Located {
        let alias = provider_of(model_id)
            .filter(|provider| !self.is_live_provider(provider))
            .and_then(|provider| self.accounts.aliases.get(provider));
        if let Some(alias) = alias {
            let raw = raw_model_id(model_id);
            let raw = alias.models.get(raw).map_or(raw, String::as_str);
            let renamed = namespaced_model_id(&alias.provider, raw);
            let current = self
                .resolve_registry_model_id(&renamed, Some(&alias.provider))
                .or_else(|| self.replacement_model_id(&renamed));
            return Located {
                registered: current.is_some(),
                model_id: current.unwrap_or(renamed),
                account: alias.account.clone(),
            };
        }
        if self.unserved_provider(model_id).is_some() {
            return Located {
                model_id: model_id.to_string(),
                registered: false,
                account: None,
            };
        }
        let current = self
            .resolve_registry_model_id(model_id, None)
            .or_else(|| self.replacement_model_id(model_id));
        Located {
            registered: current.is_some(),
            model_id: current.unwrap_or_else(|| model_id.to_string()),
            account: None,
        }
    }

    /// The provider `model_id` names, when it is off or none of its accounts
    /// can be called: the same model at another provider must not answer
    /// without the user knowing.
    fn unserved_provider(&self, model_id: &str) -> Option<&KnownProvider> {
        let named = provider_of(model_id)?;
        if self.models.iter().any(|info| info.provider == named) {
            return None;
        }
        self.accounts.provider(named).filter(|provider| {
            let uncallable = |known: &KnownAccount| known.unavailable.is_some();
            !provider.enabled
                || (!provider.accounts.is_empty() && provider.accounts.iter().all(uncallable))
        })
    }

    /// The name a located model's provider is registered under.
    fn registered_provider<'a>(&'a self, model_id: &'a str) -> Option<&'a str> {
        self.models
            .iter()
            .find(|info| info.id == model_id)
            .map(|info| info.provider.as_str())
            .or_else(|| provider_of(model_id))
    }

    fn known_provider(&self, model_id: &str) -> Option<&KnownProvider> {
        self.accounts.provider(self.registered_provider(model_id)?)
    }

    /// What `reference` (id or slug) names for a call to `model_id`, as
    /// `AccountView::choice` does: an account of another provider is ignored.
    fn named_account(&self, model_id: &str, reference: &str) -> NamedAccount {
        let known = self.known_provider(model_id);
        let account = known.and_then(|provider| {
            provider
                .accounts
                .iter()
                .find(|known| known.account.id == reference || known.account.slug == reference)
        });
        if let Some(account) = account {
            return NamedAccount {
                account: Some(account.clone()),
                removed_label: None,
            };
        }
        if self.account_by_id(reference).is_some() {
            return NamedAccount::default();
        }
        let provider = known
            .map(|provider| provider.name.as_str())
            .or_else(|| self.registered_provider(model_id));
        let removed_label = match self.accounts.removed.get(reference) {
            Some(removed) if Some(removed.provider.as_str()) != provider => None,
            Some(removed) => Some(removed.label.clone()),
            None => Some(reference.to_string()),
        };
        NamedAccount {
            account: None,
            removed_label,
        }
    }

    /// The account a call uses: the caller's, else the one the old provider
    /// id stood for.
    fn choose_account(&self, located: &Located, reference: Option<&str>) -> NamedAccount {
        let named = blank_is_none(reference)
            .map(|reference| self.named_account(&located.model_id, reference))
            .filter(|named| named.account.is_some() || named.removed_label.is_some());
        named
            .or_else(|| {
                let reference = located.account.as_deref()?;
                Some(self.named_account(&located.model_id, reference))
            })
            .unwrap_or_default()
    }

    /// The provider of a model, on the accounts Automatic uses. When none can
    /// be called, a provider whose calls fail and say why.
    #[must_use]
    pub fn get(&self, model_id: &str) -> Option<Arc<dyn LlmProvider>> {
        self.get_with_account(model_id, None)
    }

    /// The provider of a model, on `account` (id or slug) alone when it names
    /// one. An account that cannot be called gives a provider whose calls
    /// fail and say why; a deleted or unknown one gives Automatic, see
    /// [`Self::resolve_choice`].
    #[must_use]
    pub fn get_with_account(
        &self,
        model_id: &str,
        account: Option<&str>,
    ) -> Option<Arc<dyn LlmProvider>> {
        let (base_id, reasoning) = split_reasoning_suffix(model_id);
        let located = self.locate(base_id);
        let automatic = self
            .providers
            .get(&located.model_id)
            .filter(|_| located.registered);
        let provider = match self.choose_account(&located, account).account {
            Some(named) => self.pinned(&located, named, automatic)?,
            None => match automatic {
                Some(automatic) => Arc::clone(automatic),
                None => self.without_usable_account(&located)?,
            },
        };
        let Some(effort) = reasoning else {
            return Some(provider);
        };
        let with_effort = Arc::clone(&provider).with_reasoning_effort(effort);
        if with_effort.is_none() {
            tracing::warn!(
                model_id,
                ?effort,
                "provider does not support reasoning effort; ignoring suffix"
            );
        }
        Some(with_effort.unwrap_or(provider))
    }

    /// Automatic on an enabled provider none of whose accounts can be called.
    /// Its models could not be registered, so any id of it is accepted.
    fn without_usable_account(&self, located: &Located) -> Option<Arc<dyn LlmProvider>> {
        let provider = self
            .unserved_provider(&located.model_id)
            .filter(|provider| provider.enabled)?;
        let accounts: Option<Vec<_>> = provider
            .accounts
            .iter()
            .map(|known| Some((known.account.label.clone(), known.unavailable?)))
            .collect();
        let accounts = accounts.filter(|accounts| !accounts.is_empty())?;
        Some(Arc::new(UnavailableAccount::new(
            provider.name.clone(),
            located.model_id.clone(),
            None,
            WhyUnavailable::NoneUsable(accounts),
            None,
        )))
    }

    fn pinned(
        &self,
        located: &Located,
        named: KnownAccount,
        automatic: Option<&Arc<dyn LlmProvider>>,
    ) -> Option<Arc<dyn LlmProvider>> {
        let provider = self
            .known_provider(&located.model_id)
            .filter(|provider| provider.enabled)?;
        let why = match named.unavailable {
            Some(reason) => WhyUnavailable::Account(reason),
            None => {
                let member = self
                    .accounts
                    .members
                    .get(&located.model_id)
                    .and_then(|members| {
                        members
                            .iter()
                            .find(|member| member.account.id == named.account.id)
                    });
                if let Some(member) = member {
                    return AccountPool::new(&provider.name, vec![member.clone()])
                        .map(|pool| Arc::new(pool) as Arc<dyn LlmProvider>);
                }
                // The model itself is unknown, whatever the account.
                automatic?;
                WhyUnavailable::ModelNotOffered
            },
        };
        Some(Arc::new(UnavailableAccount::new(
            provider.name.clone(),
            located.model_id.clone(),
            Some(named.account),
            why,
            automatic.cloned(),
        )))
    }

    /// What a saved model and account mean now.
    #[must_use]
    pub fn resolve_choice(&self, model_id: &str, account: Option<&str>) -> ResolvedModel {
        let (base_id, _) = split_reasoning_suffix(model_id);
        let located = self.locate(base_id);
        let chosen = self.choose_account(&located, account);
        let suffix = model_id
            .get(base_id.len()..)
            .filter(|suffix| suffix.starts_with(REASONING_SUFFIX_SEP))
            .unwrap_or_default();
        ResolvedModel {
            model_id: format!("{}{suffix}", located.model_id),
            account: chosen.account.map(|known| known.account),
            removed_label: chosen.removed_label,
        }
    }

    /// `primary` followed by what `failover` allows: the models it lists, or
    /// the registry's by affinity. `account` is the one the caller named for
    /// `primary`: other models of the same provider stay on it, instead of
    /// quietly using one the user did not choose.
    ///
    /// `exact_model` is the caller's business: only it knows whether the user
    /// chose the model.
    #[must_use]
    pub fn failover_chain(
        &self,
        primary: Arc<dyn LlmProvider>,
        primary_model: &str,
        account: Option<&str>,
        failover: &FailoverConfig,
    ) -> Arc<dyn LlmProvider> {
        if !failover.enabled {
            return primary;
        }
        let located = self.locate(split_reasoning_suffix(primary_model).0);
        let named = self
            .choose_account(&located, account)
            .account
            .map(|known| known.account.id);
        let provider = self
            .registered_provider(&located.model_id)
            .unwrap_or_else(|| primary.name());
        let account_for = |model_id: &str| {
            named
                .as_deref()
                .filter(|_| self.registered_provider(model_id) == Some(provider))
        };

        let fallbacks: Vec<Arc<dyn LlmProvider>> = if failover.fallback_models.is_empty() {
            self.fallback_models_for(&located.model_id, provider)
                .into_iter()
                .filter_map(|model_id| self.get_with_account(model_id, account_for(model_id)))
                .collect()
        } else {
            failover
                .fallback_models
                .iter()
                .filter_map(|ModelChoice { model, account }| {
                    let target = self.locate(split_reasoning_suffix(model).0);
                    let reference = blank_is_none(account.as_deref())
                        .or(target.account.as_deref())
                        .or_else(|| account_for(&target.model_id));
                    self.get_with_account(model, reference)
                })
                .collect()
        };
        let mut chain = vec![primary];
        for provider in fallbacks {
            let repeated = chain
                .iter()
                .any(|known| known.id() == provider.id() && known.account() == provider.account());
            if !repeated {
                chain.push(provider);
            }
        }
        if chain.len() == 1 {
            return chain.remove(0);
        }
        Arc::new(ProviderChain::new(chain))
    }
}
