//! `save_key`, `remove_key`, `save_model` and `save_models`.

use {
    antre_accounts::{Credential, Origin, ProviderChange},
    antre_agents::provider_accounts::clear_account_limits,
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
        custom_providers::is_custom_provider,
        key_store::{normalize_model_list, parse_models_param},
        known_providers::{AuthType, known_providers},
        ollama::normalize_ollama_openai_base_url,
        provider_base_url::validate_provider_base_url,
    },
};

fn provider_param(params: &Value) -> Result<&str, ServiceError> {
    params
        .get("provider")
        .and_then(Value::as_str)
        .ok_or_else(|| ServiceError::message("missing 'provider' parameter"))
}

fn ensure_provider_exists(provider: &str) -> Result<(), ServiceError> {
    if is_custom_provider(provider) || known_providers().iter().any(|p| p.name == provider) {
        return Ok(());
    }
    Err(ServiceError::message(format!(
        "unknown provider: {provider}"
    )))
}

impl LiveProviderSetupService {
    pub(super) async fn save_key_inner(&self, params: Value) -> ServiceResult {
        let _timing = ProviderSetupTiming::start(
            "providers.save_key",
            params.get("provider").and_then(Value::as_str),
        );
        let provider = provider_param(&params)?;
        let base_url = params.get("baseUrl").and_then(Value::as_str);
        let models = parse_models_param(&params);
        let key = key_param(&params);

        let known = known_providers().into_iter().find(|p| p.name == provider);
        let key_optional = match &known {
            Some(known) if known.auth_type == AuthType::ApiKey => known.key_optional,
            Some(known) if known.auth_type == AuthType::Local => true,
            None if is_custom_provider(provider) => false,
            _ => return Err(format!("unknown provider: {provider}").into()),
        };
        if key.is_none() && !key_optional {
            return Err("missing 'apiKey' parameter".into());
        }
        validate_provider_base_url(base_url).map_err(ServiceError::message)?;
        let endpoint = base_url.map(|url| match provider {
            "ollama" => normalize_ollama_openai_base_url(Some(url)),
            _ => url.to_string(),
        });

        info!(
            provider,
            has_api_key = key.is_some(),
            has_base_url = endpoint.as_ref().is_some_and(|url| !url.trim().is_empty()),
            models = models.len(),
            "saving provider"
        );
        let has_key = key.is_some();
        if let Some(key) = key {
            self.save_default_key(provider, key).await?;
        }
        self.accounts
            .store()
            .change_provider(provider, ProviderChange {
                endpoint,
                models: (!models.is_empty()).then_some(models),
                enabled: Some(true),
                ..ProviderChange::default()
            })
            .await
            .map_err(account_error)?;
        if !has_key && let Some(known) = known.filter(|known| known.auth_type == AuthType::ApiKey) {
            let endpoint = self
                .accounts
                .config()
                .get(provider)
                .and_then(|entry| entry.base_url.clone())
                .or_else(|| known.default_base_url.map(str::to_string));
            if let Some(endpoint) = endpoint {
                self.save_keyless_account(provider, &endpoint).await?;
            }
        }
        self.accounts
            .allow_in_file(provider)
            .map_err(ServiceError::message)?;
        self.accounts_changed("provider saved").await;
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn remove_key_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
        ensure_provider_exists(provider)?;
        let store = self.accounts.store();
        for resolved in store.view().of(provider) {
            let account = &resolved.account;
            // The tokens of a login the file declares are still ours.
            if account.origin == Origin::Config && account.credential == Credential::Oauth {
                store.log_out(&account.id).await.map_err(account_error)?;
            }
            clear_account_limits(&account.id);
        }
        // The row stays, turned off, so that a key of the file or the
        // environment does not turn the provider on again.
        store
            .change_provider(provider, ProviderChange {
                enabled: Some(false),
                ..ProviderChange::default()
            })
            .await
            .map_err(account_error)?;
        store
            .remove_provider(provider)
            .await
            .map_err(account_error)?;

        #[cfg(feature = "local-llm")]
        if provider == "local-llm" {
            let path = self.accounts.dirs().own.join("local-llm.json");
            let _ = std::fs::remove_file(path);
        }

        self.accounts_changed("provider removed").await;
        info!(provider, "removed provider credentials");
        Ok(serde_json::json!({ "ok": true }))
    }

    fn saved_models(&self, provider: &str) -> Vec<String> {
        self.accounts
            .store()
            .view()
            .provider(provider)
            .map(|settings| settings.models.clone())
            .unwrap_or_default()
    }

    async fn put_models(&self, provider: &str, models: Vec<String>) -> Result<(), ServiceError> {
        self.accounts
            .store()
            .change_provider(provider, ProviderChange {
                models: Some(models),
                ..ProviderChange::default()
            })
            .await
            .map_err(account_error)
    }

    pub(super) async fn save_model_inner(&self, params: Value) -> ServiceResult {
        let provider = provider_param(&params)?;
        let model = params
            .get("model")
            .and_then(Value::as_str)
            .ok_or_else(|| ServiceError::message("missing 'model' parameter"))?;
        ensure_provider_exists(provider)?;

        // The chosen model goes before the ones chosen earlier.
        let models = std::iter::once(model.to_string()).chain(self.saved_models(provider));
        self.put_models(provider, normalize_model_list(models))
            .await?;
        if let Some(priority) = &self.priority_models {
            let mut list = priority.write().await;
            list.retain(|known| known != model);
            list.insert(0, model.to_string());
        }
        info!(provider, model, "saved model preference");
        self.accounts.queue_rebuild("model saved");
        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn save_models_inner(&self, params: Value) -> ServiceResult {
        let _timing = ProviderSetupTiming::start(
            "providers.save_models",
            params.get("provider").and_then(Value::as_str),
        );
        let provider = provider_param(&params)?;
        if !params.get("models").is_some_and(Value::is_array) {
            return Err("missing 'models' array parameter".into());
        }
        let models = parse_models_param(&params);
        ensure_provider_exists(provider)?;

        let previous_models = self.saved_models(provider);
        self.put_models(provider, models.clone()).await?;
        if let Some(priority) = &self.priority_models {
            let mut list = priority.write().await;
            list.retain(|known| !previous_models.contains(known) && !models.contains(known));
            list.splice(0..0, models.iter().cloned());
        }
        info!(provider, models = ?models, "saved model preferences");
        self.accounts.queue_rebuild("models saved");
        Ok(serde_json::json!({ "ok": true }))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use tokio::sync::RwLock;

    use super::{super::tests::service, *};

    async fn priorities_after(selected: Value) -> (Vec<String>, Vec<String>) {
        let mut svc = service().await;
        svc.save_key_inner(serde_json::json!({
            "provider": "openai", "apiKey": "sk-test", "models": ["old-a", "old-b"],
        }))
        .await
        .unwrap();
        let priority = Arc::new(RwLock::new(
            ["old-a", "other-provider-model", "old-b"]
                .map(str::to_string)
                .to_vec(),
        ));
        svc.set_priority_models(Arc::clone(&priority));
        svc.save_models_inner(serde_json::json!({ "provider": "openai", "models": selected }))
            .await
            .unwrap();
        let list = priority.read().await.clone();
        (svc.saved_models("openai"), list)
    }

    #[tokio::test]
    async fn saved_models_replace_the_providers_priorities() {
        let (saved, priority) = priorities_after(serde_json::json!(["openai::new-a"])).await;
        assert_eq!(saved, ["new-a"]);
        assert_eq!(priority, ["new-a", "other-provider-model"]);
    }

    #[tokio::test]
    async fn an_empty_selection_clears_the_providers_priorities() {
        let (saved, priority) = priorities_after(serde_json::json!([])).await;
        assert!(saved.is_empty());
        assert_eq!(priority, ["other-provider-model"]);
    }

    #[tokio::test]
    async fn a_chosen_model_goes_first() {
        let svc = service().await;
        for model in ["first", "second", "first"] {
            svc.save_model_inner(serde_json::json!({ "provider": "openai", "model": model }))
                .await
                .unwrap();
        }
        assert_eq!(svc.saved_models("openai"), ["first", "second"]);
    }
}
