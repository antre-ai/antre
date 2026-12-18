//! `add_custom`: an OpenAI-compatible server of the user's.

use {
    antre_accounts::ProviderChange,
    antre_service_traits::{ServiceError, ServiceResult},
    serde_json::Value,
    tracing::info,
};

use {
    super::{
        LiveProviderSetupService,
        accounts::key_param,
        support::{ProviderSetupTiming, account_error},
    },
    crate::{
        custom_providers::{
            Endpoints, base_url_to_display_name, derive_provider_name_from_url,
            existing_custom_provider_for_base_url, is_custom_provider, make_unique_provider_name,
        },
        provider_base_url::validate_provider_base_url,
    },
};

impl LiveProviderSetupService {
    fn custom_endpoints(&self) -> Endpoints {
        self.accounts
            .config()
            .providers
            .into_iter()
            .filter(|(name, _)| is_custom_provider(name))
            .map(|(name, entry)| (name, entry.base_url))
            .collect()
    }

    pub(super) async fn add_custom_inner(&self, params: Value) -> ServiceResult {
        let _timing = ProviderSetupTiming::start("providers.add_custom", None);
        let filled = |name: &str| {
            params
                .get(name)
                .and_then(Value::as_str)
                .filter(|text| !text.trim().is_empty())
        };
        let base_url = filled("baseUrl")
            .ok_or_else(|| ServiceError::message("missing 'baseUrl' parameter"))?;
        let key = key_param(&params)
            .ok_or_else(|| ServiceError::message("missing 'apiKey' parameter"))?;
        let base_name = derive_provider_name_from_url(base_url)
            .ok_or_else(|| ServiceError::message("could not parse endpoint URL"))?;
        validate_provider_base_url(Some(base_url)).map_err(ServiceError::message)?;

        let existing = self.custom_endpoints();
        let reused = existing_custom_provider_for_base_url(base_url, &existing);
        let display_name = base_url_to_display_name(base_url);
        let store = self.accounts.store();
        let provider = match reused {
            Some(provider) => provider,
            None => {
                let provider = make_unique_provider_name(&base_name, &existing);
                store
                    .add_custom_provider(&provider, &display_name, base_url, None)
                    .await
                    .map_err(account_error)?;
                provider
            },
        };
        self.save_default_key(&provider, key).await?;
        store
            .change_provider(&provider, ProviderChange {
                models: filled("model").map(|model| vec![model.to_string()]),
                ..ProviderChange::default()
            })
            .await
            .map_err(account_error)?;
        self.accounts
            .set_enabled(&provider, true)
            .await
            .map_err(ServiceError::message)?;

        // Awaited: the UI probes the new models right after.
        self.accounts_changed("custom provider added").await;
        info!(provider = %provider, display_name = %display_name, "custom provider saved");
        Ok(serde_json::json!({
            "ok": true,
            "providerName": provider,
            "displayName": display_name,
        }))
    }
}
