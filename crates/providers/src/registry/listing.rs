//! Which account lists a provider's models: the first one, then the next when
//! it is refused.

use std::{
    collections::{HashMap, VecDeque},
    sync::mpsc,
};

use {
    antre_agents::{
        model::AccountRef,
        provider_error::{ProviderError, ProviderFailure, Refusal},
    },
    antre_config::schema::ProvidersConfig,
};

use {
    super::{
        ProviderRegistry,
        accounts::{account_config, account_ref, discovery_accounts},
    },
    crate::{discovered_model::DiscoveredModel, redact::redact_error},
};

type Listed = anyhow::Result<Vec<DiscoveredModel>>;

/// Why another account may do better, in words that cannot hold a key.
/// `None` when the account is not the cause: the network, the server.
fn refusal_reason(error: &ProviderError) -> Option<&'static str> {
    match error {
        ProviderError::Auth => Some("credentials refused"),
        ProviderError::Billing => Some("out of credit"),
        ProviderError::QuotaExhausted { .. } => Some("quota used up"),
        ProviderError::RateLimited { .. } => Some("rate limited"),
        _ => None,
    }
}

/// The accounts of one provider during one round of discovery.
pub(super) struct ListingAccounts {
    provider: String,
    asked: Option<AccountRef>,
    waiting: VecDeque<(AccountRef, ProvidersConfig)>,
    refusals: Vec<Refusal>,
}

impl ListingAccounts {
    /// The first account is the one a round on `config` asks with.
    pub(super) fn new(config: &ProvidersConfig, provider: &str) -> Self {
        let mut accounts: VecDeque<(AccountRef, ProvidersConfig)> = config
            .get(provider)
            .map(|entry| {
                discovery_accounts(config, entry)
                    .iter()
                    .map(|account| {
                        (
                            account_ref(provider, account),
                            account_config(config, provider, entry, account),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            provider: provider.to_string(),
            asked: accounts.pop_front().map(|(account, _)| account),
            waiting: accounts,
            refusals: Vec::new(),
        }
    }

    /// What to ask with after `error`: the next account's config when the
    /// account asked was refused, or else the failure of the round.
    pub(super) fn next_after(&mut self, error: anyhow::Error) -> anyhow::Result<ProvidersConfig> {
        let Some((failure, reason)) = ProviderFailure::find(&error)
            .and_then(|failure| Some((failure, refusal_reason(&failure.error)?)))
        else {
            return Err(redact_error(error));
        };
        let Some(account) = self.asked.take() else {
            return Err(redact_error(error));
        };
        tracing::warn!(
            provider = %self.provider,
            account = %account.slug,
            reason,
            "this account was refused the model list"
        );
        self.refusals.push(Refusal {
            provider: self.provider.clone(),
            account: Some(account),
            error: failure.error.clone(),
        });
        if let Some((account, config)) = self.waiting.pop_front() {
            self.asked = Some(account);
            return Ok(config);
        }
        let causes: Vec<String> = self
            .refusals
            .iter()
            .filter_map(|refusal| {
                let label = &refusal.account.as_ref()?.label;
                Some(format!("{label}: {}", refusal_reason(&refusal.error)?))
            })
            .collect();
        let message = format!(
            "no account of {} could list its models ({})",
            self.provider,
            causes.join("; ")
        );
        Err(ProviderFailure::from_refusals(std::mem::take(&mut self.refusals), message).into())
    }

    /// Go on from the first account's answer until one lists the models.
    pub(super) fn settle(
        mut self,
        mut answer: Listed,
        ask: impl Fn(&ProvidersConfig) -> Listed,
    ) -> Listed {
        loop {
            match answer {
                Ok(models) => return Ok(models),
                Err(error) => answer = ask(&self.next_after(error)?),
            }
        }
    }

    /// [`Self::settle`], in the background of a startup round.
    pub(super) fn settle_pending(
        self,
        first: mpsc::Receiver<Listed>,
        env_overrides: &HashMap<String, String>,
    ) -> mpsc::Receiver<Listed> {
        if self.asked.is_none() {
            return first;
        }
        let env_overrides = env_overrides.clone();
        let (sender, receiver) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let Ok(answer) = first.recv() else {
                return;
            };
            let listed = self.settle(answer, |config| {
                let (_, pending) = ProviderRegistry::fire_round(config, &env_overrides)
                    .pop()
                    .ok_or_else(unusable)?;
                pending.recv()?
            });
            let _ = sender.send(listed);
        });
        receiver
    }
}

/// The failure of an account no request could be made with.
pub(super) fn unusable() -> anyhow::Error {
    ProviderFailure::new(ProviderError::Auth, "", "no usable credential").into()
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        antre_config::schema::{ProviderAccount, ProviderEntry},
    };

    fn accounts() -> ListingAccounts {
        let account = |name: &str| ProviderAccount {
            id: name.into(),
            uid: Some(format!("acc_{name}")),
            label: Some(format!("The {name}")),
            oauth: true,
            ..Default::default()
        };
        let config = ProvidersConfig {
            providers: HashMap::from([("openai-codex".to_string(), ProviderEntry {
                accounts: vec![account("a"), account("b")],
                ..Default::default()
            })]),
            accounts_resolved: true,
            ..Default::default()
        };
        ListingAccounts::new(&config, "openai-codex")
    }

    fn refused(error: ProviderError) -> Listed {
        Err(ProviderFailure::new(error, "codex", "refused sk-secret").into())
    }

    fn login(config: &ProvidersConfig) -> Option<&str> {
        super::super::oauth_account(config, "openai-codex")
    }

    #[test]
    fn the_next_login_lists_the_models_of_a_refused_one() {
        for error in [
            ProviderError::Auth,
            ProviderError::Billing,
            ProviderError::QuotaExhausted {
                resets_at: None,
                window: antre_agents::provider_error::QuotaWindow::Weekly,
            },
        ] {
            let listed = accounts().settle(refused(error), |config| {
                assert_eq!(login(config), Some("acc_b"));
                Ok(vec![DiscoveredModel::new("m", "M")])
            });
            assert_eq!(listed.unwrap().len(), 1);
        }
    }

    #[test]
    fn only_a_refusal_moves_to_the_next_account() {
        for error in [
            ProviderError::Network,
            ProviderError::Server { status: 503 },
            ProviderError::Other,
        ] {
            let listed = accounts().settle(refused(error.clone()), |_| panic!("asked again"));
            assert_eq!(
                ProviderFailure::find(&listed.unwrap_err()).unwrap().error,
                error
            );
        }
        // Left to the retry of a later round, whatever the first account said.
        let listed = accounts().settle(refused(ProviderError::Auth), |_| {
            refused(ProviderError::Network)
        });
        assert_eq!(
            ProviderFailure::find(&listed.unwrap_err()).unwrap().error,
            ProviderError::Network
        );
    }

    #[test]
    fn every_refused_account_is_named_once() {
        let listed = accounts().settle(refused(ProviderError::Auth), |_| {
            refused(ProviderError::Billing)
        });
        let error = listed.unwrap_err();
        let failure = ProviderFailure::find(&error).unwrap();
        assert_eq!(
            failure.message,
            "no account of openai-codex could list its models \
             (The a: credentials refused; The b: out of credit)"
        );
        let causes: Vec<_> = failure
            .chain
            .iter()
            .map(|refusal| {
                (
                    refusal.account.as_ref().unwrap().id.as_str(),
                    &refusal.error,
                )
            })
            .collect();
        assert_eq!(causes, [
            ("acc_a", &ProviderError::Auth),
            ("acc_b", &ProviderError::Billing)
        ]);
    }
}
