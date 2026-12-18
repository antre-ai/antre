//! Kimi Code registration and model discovery. The list goes through the
//! shared chain in [`super::model_list`]; this module only knows how to
//! reach the plan (API key or one OAuth login, and its endpoint).

use std::{collections::HashMap, sync::Arc};

use {
    antre_agents::model::LlmProvider, antre_config::schema::ProvidersConfig, secrecy::SecretString,
};

use {
    super::{ProviderRegistry, model_list::builtin_model_list, oauth_account},
    crate::{
        config_helpers::{env_value, resolve_api_key},
        discovered_model::DiscoveredModel,
        kimi_code::KimiCodeProvider,
        model_capabilities::{ModelCapabilities, ModelInfo},
    },
};

const PROVIDER: &str = "kimi-code";
const DEFAULT_BASE_URL: &str = "https://api.kimi.com/coding/v1";

/// How Antre reaches the Kimi Code plan for one config.
pub(crate) struct KimiCodeEndpoint {
    api_key: Option<SecretString>,
    oauth_account: Option<String>,
    base_url: String,
}

impl KimiCodeEndpoint {
    /// `None` when the provider is disabled or has neither an API key nor
    /// an OAuth login. An OAuth account uses its own login, never a key from
    /// the environment.
    pub(crate) fn from_config(
        config: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
    ) -> Option<Self> {
        if !config.is_enabled(PROVIDER) {
            return None;
        }
        let account = oauth_account(config, PROVIDER);
        let api_key = if account.is_some() {
            None
        } else {
            resolve_api_key(config, PROVIDER, "KIMI_API_KEY", env_overrides)
        };
        let may_use_login = account.is_some() || !config.accounts_resolved;
        if api_key.is_none() && !(may_use_login && crate::kimi_code::has_stored_tokens_for(account))
        {
            return None;
        }
        let base_url = config
            .get(PROVIDER)
            .and_then(|entry| entry.base_url.clone())
            .filter(|url| !url.trim().is_empty())
            .or_else(|| env_value(env_overrides, "KIMI_BASE_URL"))
            .unwrap_or_else(|| DEFAULT_BASE_URL.into());
        Some(Self {
            api_key,
            oauth_account: account.map(str::to_string),
            base_url,
        })
    }

    pub(crate) fn build(&self, model_id: &str) -> KimiCodeProvider {
        match &self.api_key {
            Some(api_key) => KimiCodeProvider::new_with_api_key(
                api_key.clone(),
                model_id.into(),
                self.base_url.clone(),
            ),
            None => KimiCodeProvider::new(model_id.into())
                .with_oauth_account(self.oauth_account.as_deref())
                .with_base_url(self.base_url.clone()),
        }
    }

    pub(crate) async fn fetch_models(self) -> anyhow::Result<Vec<DiscoveredModel>> {
        self.build("").fetch_models().await
    }

    /// Fetch `/models` on a worker thread, like the other providers'
    /// startup discovery.
    pub(crate) fn start_discovery(
        self,
    ) -> std::sync::mpsc::Receiver<anyhow::Result<Vec<DiscoveredModel>>> {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let result = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(anyhow::Error::from)
                .and_then(|runtime| runtime.block_on(self.fetch_models()));
            let _ = tx.send(result);
        });
        rx
    }
}

impl ProviderRegistry {
    /// Register Kimi Code's models; returns how many were added.
    pub(crate) fn register_kimi_code_providers(
        &mut self,
        config: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
        prefetched: &HashMap<String, Vec<DiscoveredModel>>,
    ) -> usize {
        let Some(endpoint) = KimiCodeEndpoint::from_config(config, env_overrides) else {
            return 0;
        };
        let Some(list) = builtin_model_list(PROVIDER) else {
            return 0;
        };
        let models = list
            .resolve(config, Some(&endpoint.base_url), prefetched.get(PROVIDER))
            .models;
        let mut added = 0usize;
        for model in models {
            if self.has_provider_model(PROVIDER, &model.id) {
                continue;
            }
            let capabilities = model
                .capabilities
                .unwrap_or_else(|| ModelCapabilities::infer(&model.id));
            let provider: Arc<dyn LlmProvider> = Arc::new(endpoint.build(&model.id));
            self.register(
                ModelInfo {
                    id: model.id,
                    provider: PROVIDER.into(),
                    display_name: model.display_name,
                    created_at: model.created_at,
                    recommended: model.recommended,
                    capabilities,
                },
                provider,
            );
            added += 1;
        }
        added
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use antre_config::schema::ProviderEntry;

    use super::*;

    fn api_key_endpoint(base_url: String) -> KimiCodeEndpoint {
        KimiCodeEndpoint {
            api_key: Some(SecretString::from("sk-kimi")),
            oauth_account: None,
            base_url,
        }
    }

    fn config(entry: ProviderEntry) -> ProvidersConfig {
        let mut config = ProvidersConfig {
            offered: vec![PROVIDER.into()],
            ..ProvidersConfig::default()
        };
        config.providers.insert(PROVIDER.into(), entry);
        config
    }

    #[tokio::test]
    async fn discovery_lists_what_the_plan_serves() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("GET", "/coding/v1/models")
            .match_header("authorization", "Bearer sk-kimi")
            .with_header("content-type", "application/json")
            .with_body(r#"{"data":[{"id":"k3.1-pro"},{"id":"k4-preview"}]}"#)
            .create_async()
            .await;
        let models = api_key_endpoint(format!("{}/coding/v1", server.url()))
            .fetch_models()
            .await
            .unwrap();
        mock.assert_async().await;
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["k3.1-pro", "k4-preview"]);
    }

    #[tokio::test]
    async fn rejected_or_empty_discovery_is_an_error() {
        let mut server = mockito::Server::new_async().await;
        for (status, body) in [(401, "{}"), (403, "{}"), (200, r#"{"data":[]}"#)] {
            let mock = server
                .mock("GET", "/v1/models")
                .with_status(status)
                .with_body(body)
                .create_async()
                .await;
            let result = api_key_endpoint(format!("{}/v1", server.url()))
                .fetch_models()
                .await;
            assert!(result.is_err(), "HTTP {status} {body}");
            mock.remove_async().await;
        }
    }

    #[test]
    fn endpoint_needs_a_credential_and_honours_the_base_url() {
        let logged_out = config(ProviderEntry {
            oauth_account: Some("no-such-login-for-tests".into()),
            api_key: Some(SecretString::from("ignored-for-oauth-copies")),
            ..ProviderEntry::default()
        });
        assert!(KimiCodeEndpoint::from_config(&logged_out, &HashMap::new()).is_none());

        let china = config(ProviderEntry {
            api_key: Some(SecretString::from("sk")),
            base_url: Some("https://api.kimi.com/coding/v1".into()),
            ..ProviderEntry::default()
        });
        let endpoint = KimiCodeEndpoint::from_config(&china, &HashMap::new()).unwrap();
        assert_eq!(endpoint.base_url, "https://api.kimi.com/coding/v1");

        let disabled = config(ProviderEntry {
            enabled: false,
            api_key: Some(SecretString::from("sk")),
            ..ProviderEntry::default()
        });
        assert!(KimiCodeEndpoint::from_config(&disabled, &HashMap::new()).is_none());
    }

    #[test]
    fn prefetched_live_list_is_registered() {
        let config = config(ProviderEntry {
            api_key: Some(SecretString::from("sk")),
            ..ProviderEntry::default()
        });
        let prefetched = HashMap::from([(PROVIDER.to_string(), vec![
            DiscoveredModel::new("k3.1-pro", "Kimi K3.1 Pro"),
            DiscoveredModel::new("k4-preview", "Kimi K4 Preview"),
        ])]);
        let mut registry = ProviderRegistry::empty();
        assert_eq!(
            registry.register_kimi_code_providers(&config, &HashMap::new(), &prefetched),
            2
        );
        let ids: Vec<&str> = registry
            .list_models()
            .iter()
            .map(|model| model.id.as_str())
            .collect();
        assert_eq!(ids, ["kimi-code::k3.1-pro", "kimi-code::k4-preview"]);
    }
}
