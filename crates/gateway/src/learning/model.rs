//! The review model: `learning.model`, else the catalog's utility model for
//! the session's provider, else the session's own model.

use std::sync::Arc;

use {
    antre_agents::model::{ChatMessage, LlmProvider},
    antre_learning::{ReviewModel, ReviewRequest},
    antre_providers::{
        ModelInfo, ProviderRegistry,
        model_id::{namespaced_model_id, raw_model_id},
    },
    async_trait::async_trait,
};

use crate::state::GatewayState;

/// A registry provider used as the review model.
pub(crate) struct ProviderModel {
    pub(crate) provider: Arc<dyn LlmProvider>,
    id: String,
}

impl ProviderModel {
    /// Context window of the model, in tokens.
    pub(crate) fn context_window(&self) -> u32 {
        self.provider.context_window()
    }

    /// One plain completion, without tools.
    pub(crate) async fn complete_text(&self, system: &str, user: &str) -> Result<String, String> {
        let messages = [ChatMessage::system(system), ChatMessage::user(user)];
        self.provider
            .complete(&messages, &[])
            .await
            .map(|response| response.text.unwrap_or_default())
            .map_err(|error| error.to_string())
    }
}

#[async_trait]
impl ReviewModel for ProviderModel {
    fn id(&self) -> &str {
        &self.id
    }

    async fn complete(&self, request: &ReviewRequest) -> Result<String, String> {
        self.complete_text(request.system, &request.user).await
    }
}

/// Registry id of the utility model for the session model's provider, when
/// the catalog curates one and the registry has it.
pub(crate) fn utility_model_id(models: &[ModelInfo], session_model: &str) -> Option<String> {
    let raw = raw_model_id(session_model);
    let provider = models
        .iter()
        .find(|model| model.id == session_model || raw_model_id(&model.id) == raw)?
        .provider
        .clone();
    let pick = antre_model_catalog::global::pick_utility_chat(&provider)?;
    let id = namespaced_model_id(&provider, &pick.spec.id);
    models.iter().any(|model| model.id == id).then_some(id)
}

/// The utility model of the session's provider, else the session's own model,
/// on the session's account.
pub(crate) fn utility_or_own(
    registry: &ProviderRegistry,
    session_model: &str,
    session_account: Option<&str>,
) -> Option<ProviderModel> {
    utility_model_id(registry.list_models(), session_model)
        .into_iter()
        .chain([session_model.to_string()])
        .find_map(|id| {
            let provider = registry.get_with_account(&id, session_account)?;
            Some(ProviderModel { provider, id })
        })
}

/// Pick the review model for a session.
pub(crate) async fn resolve_model(
    state: &Arc<GatewayState>,
    session_model: Option<&str>,
    session_account: Option<&str>,
) -> Option<ProviderModel> {
    let configured = state.config().learning.model.clone();
    resolve_side_model(state, configured.as_deref(), session_model, session_account).await
}

/// Pick a model for a side task: `configured` when set and available, else
/// the catalog's utility model for the session's provider, else the session's
/// own model, else the first registered one. A model of the session's
/// provider is called with the session's account.
pub(crate) async fn resolve_side_model(
    state: &Arc<GatewayState>,
    configured: Option<&str>,
    session_model: Option<&str>,
    session_account: Option<&str>,
) -> Option<ProviderModel> {
    let registry = state.llm_providers().read().await;
    let configured = configured.filter(|id| !id.trim().is_empty());
    if let Some(id) = configured {
        if let Some(provider) = registry.get_with_account(id, session_account) {
            return Some(ProviderModel {
                provider,
                id: id.to_string(),
            });
        }
        tracing::warn!(
            model = id,
            "configured side-task model is not available; falling back"
        );
    }
    if let Some(model) =
        session_model.and_then(|model| utility_or_own(&registry, model, session_account))
    {
        return Some(model);
    }
    let provider = registry.first()?;
    let id = provider.id().to_string();
    Some(ProviderModel { provider, id })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, antre_providers::ModelCapabilities};

    fn info(provider: &str, model: &str) -> ModelInfo {
        ModelInfo {
            id: namespaced_model_id(provider, model),
            provider: provider.into(),
            display_name: model.into(),
            created_at: None,
            recommended: false,
            capabilities: ModelCapabilities::default(),
        }
    }

    #[test]
    fn picks_the_providers_utility_model_when_registered() {
        let models = [
            info("anthropic", "claude-opus-5-5"),
            info("anthropic", "claude-haiku-5-5"),
            info("moonshot", "kimi-k3"),
        ];
        assert_eq!(
            utility_model_id(&models, "anthropic::claude-opus-5-5").as_deref(),
            Some("anthropic::claude-haiku-5-5")
        );
        assert_eq!(
            utility_model_id(&models, "claude-opus-5-5@reasoning-high").as_deref(),
            Some("anthropic::claude-haiku-5-5")
        );
        // No curated utility model for this provider.
        assert_eq!(utility_model_id(&models, "moonshot::kimi-k3"), None);
        // Curated but not registered.
        assert_eq!(
            utility_model_id(&models[..1], "anthropic::claude-opus-5-5"),
            None
        );
        assert_eq!(utility_model_id(&models, "unknown::model"), None);
    }

    #[tokio::test]
    async fn side_tasks_run_on_the_account_of_the_session() {
        use crate::account_choice::test_support::{MODEL, registry};

        let registry = registry();
        let registry = registry.read().await;
        for (account, slug) in [(Some("acc_home"), Some("home")), (None, None)] {
            let model = utility_or_own(&registry, MODEL, account).unwrap();
            assert_eq!(model.id, MODEL);
            let answering = model.provider.account();
            assert_eq!(answering.map(|account| account.slug).as_deref(), slug);
        }
    }
}
