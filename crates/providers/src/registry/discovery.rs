//! Startup model discovery: which providers answered, and what to ask again.

use std::collections::{HashMap, HashSet};

use {
    antre_agents::provider_error::{ProviderError, ProviderFailure},
    antre_config::schema::ProvidersConfig,
};

use {
    super::{PendingDiscoveries, ProviderRegistry, accounts::discovery_round},
    crate::discovered_model::DiscoveredModel,
};

/// What one round of discovery answered.
#[derive(Debug, Default)]
pub struct DiscoveryReport {
    pub models: HashMap<String, Vec<DiscoveredModel>>,
    /// Providers the network did not let us ask. A provider that answered
    /// with a refusal (a bad key, a server error) is not one of them.
    pub unreachable: Vec<String>,
}

/// Whether the request got no complete answer: no DNS, no route, a closed
/// connection or a timeout.
fn is_network_error(error: &anyhow::Error) -> bool {
    if ProviderFailure::find(error).is_some_and(|failure| failure.error == ProviderError::Network) {
        return true;
    }
    error
        .chain()
        .filter_map(|cause| cause.downcast_ref::<reqwest::Error>())
        .any(|error| {
            error.is_connect() || error.is_timeout() || error.is_request() || error.is_body()
        })
}

impl DiscoveryReport {
    /// Wait for every pending discovery (blocking).
    #[must_use]
    pub fn collect(pending: PendingDiscoveries) -> Self {
        let mut report = Self::default();
        for (provider, receiver) in pending {
            match receiver.recv() {
                Ok(Ok(models)) => {
                    tracing::debug!(
                        provider = %provider,
                        model_count = models.len(),
                        "parallel model discovery succeeded"
                    );
                    report.models.insert(provider, models);
                },
                Ok(Err(error)) => {
                    let message = error.to_string();
                    if ["not logged in", "tokens not found", "not configured"]
                        .iter()
                        .any(|reason| message.contains(reason))
                    {
                        tracing::debug!(
                            provider = %provider,
                            error = %error,
                            "provider not configured, skipping model discovery"
                        );
                        continue;
                    }
                    tracing::warn!(
                        provider = %provider,
                        error = %error,
                        "parallel model discovery failed"
                    );
                    if is_network_error(&error) {
                        report.unreachable.push(provider);
                    }
                },
                Err(error) => {
                    tracing::warn!(
                        provider = %provider,
                        error = %error,
                        "parallel model discovery worker crashed"
                    );
                },
            }
        }
        report
    }

    /// Add a later round: its models win, and only what it could not reach is left.
    pub fn absorb(&mut self, later: Self) {
        self.models.extend(later.models);
        self.unreachable = later.unreachable;
    }
}

/// `config` narrowed to `providers`. Each retry asks with the provider's next
/// account, since the first one may be the one that cannot list models.
fn retry_config(config: &ProvidersConfig, providers: &[String], round: usize) -> ProvidersConfig {
    let wanted: HashSet<&str> = providers.iter().map(String::as_str).collect();
    let mut narrowed = config.clone();
    narrowed.offered = providers.to_vec();
    narrowed
        .providers
        .retain(|name, _| wanted.contains(name.as_str()));
    for entry in narrowed.providers.values_mut() {
        *entry = discovery_round(config, entry, round);
    }
    narrowed
}

impl ProviderRegistry {
    /// Ask again only the `providers` that could not be reached. `round` is 1
    /// for the first retry.
    #[must_use]
    pub fn retry_discoveries(
        config: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
        providers: &[String],
        round: usize,
    ) -> PendingDiscoveries {
        // An empty `offered` list would mean every provider.
        if providers.is_empty() {
            return Vec::new();
        }
        Self::fire_discoveries(&retry_config(config, providers, round), env_overrides)
    }

    /// Identifies this build of the registry: a rebuild gets another id.
    #[must_use]
    pub fn build_id(&self) -> u64 {
        self.build_id
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        antre_config::schema::{ProviderAccount, ProviderEntry},
        secrecy::{ExposeSecret, SecretString},
        std::sync::mpsc,
    };

    fn pending(
        provider: &str,
        answer: Option<anyhow::Result<Vec<DiscoveredModel>>>,
    ) -> (String, mpsc::Receiver<anyhow::Result<Vec<DiscoveredModel>>>) {
        let (sender, receiver) = mpsc::sync_channel(1);
        if let Some(answer) = answer {
            sender.send(answer).unwrap();
        }
        (provider.to_string(), receiver)
    }

    /// What discovery returns when nothing listens on the provider's port.
    fn refused_connection() -> anyhow::Error {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/models", listener.local_addr().unwrap());
        drop(listener);
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime
            .block_on(reqwest::Client::new().get(url).send())
            .unwrap_err()
            .into()
    }

    #[test]
    fn only_network_failures_are_left_to_retry() {
        let report = DiscoveryReport::collect(vec![
            pending("up", Some(Ok(vec![DiscoveredModel::new("m", "M")]))),
            pending("down", Some(Err(refused_connection().context("models")))),
            pending(
                "refused",
                Some(Err(anyhow::anyhow!("models API error HTTP 401"))),
            ),
            pending(
                "cut",
                Some(Err(ProviderFailure::new(
                    ProviderError::Network,
                    "p",
                    "connection reset",
                )
                .into())),
            ),
            pending("absent", Some(Err(anyhow::anyhow!("not logged in")))),
            pending("crashed", None),
        ]);
        assert!(report.models.contains_key("up"));
        assert_eq!(report.unreachable, ["down", "cut"]);
    }

    #[test]
    fn absorbing_a_retry_keeps_earlier_models() {
        let mut report = DiscoveryReport {
            models: HashMap::from([("up".to_string(), Vec::new())]),
            unreachable: vec!["a".into(), "b".into()],
        };
        report.absorb(DiscoveryReport {
            models: HashMap::from([("a".to_string(), Vec::new())]),
            unreachable: vec!["b".into()],
        });
        assert!(report.models.contains_key("up") && report.models.contains_key("a"));
        assert_eq!(report.unreachable, ["b"]);
    }

    #[test]
    fn retry_asks_only_the_failed_providers_with_their_next_account() {
        let account = |id: &str| ProviderAccount {
            id: id.into(),
            setup_token: Some(SecretString::from(format!("sk-ant-oat01-{id}"))),
            ..Default::default()
        };
        let keyed = || ProviderEntry {
            api_key: Some(SecretString::from("sk-box".to_string())),
            base_url: Some("https://box.test/v1".into()),
            ..Default::default()
        };
        let config = ProvidersConfig {
            providers: HashMap::from([
                ("anthropic".to_string(), ProviderEntry {
                    accounts: vec![account("perso"), account("work")],
                    ..Default::default()
                }),
                ("openai".to_string(), keyed()),
                ("custom-box".to_string(), keyed()),
            ]),
            ..Default::default()
        };
        let failed = vec!["anthropic".to_string(), "custom-box".to_string()];
        let token = |round| {
            retry_config(&config, &failed, round).providers["anthropic"]
                .setup_token
                .as_ref()
                .unwrap()
                .expose_secret()
                .to_string()
        };
        assert_eq!(token(1), "sk-ant-oat01-work");
        assert_eq!(token(2), "sk-ant-oat01-perso");
        let narrowed = retry_config(&config, &failed, 1);
        assert!(!narrowed.is_enabled("openai"));
        assert!(!narrowed.providers.contains_key("openai"));
        assert!(narrowed.providers.contains_key("custom-box"));
        assert!(ProviderRegistry::retry_discoveries(&config, &HashMap::new(), &[], 1).is_empty());
    }
}
