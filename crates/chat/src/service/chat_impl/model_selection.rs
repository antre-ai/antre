use std::sync::Arc;

use {
    antre_agents::model::{LlmProvider, ReasoningEffort},
    antre_providers::ProviderRegistry,
};

use {
    antre_service_traits::ServiceError,
    serde_json::Value,
    tracing::{debug, warn},
};

use crate::{
    account::{self, Choice},
    params::SETTLED_ACCOUNT,
    service::LiveChatService,
};

impl LiveChatService {
    /// The session's fast mode applied to `provider` where the provider has
    /// a priority tier.
    pub(super) async fn apply_fast_mode(
        &self,
        session_key: &str,
        provider: Arc<dyn LlmProvider>,
    ) -> Arc<dyn LlmProvider> {
        if !self.state.is_fast_mode(session_key).await {
            return provider;
        }
        debug!(session = %session_key, provider = provider.name(), "fast mode on");
        Arc::clone(&provider).with_fast_mode().unwrap_or(provider)
    }

    /// Model and account for a chat turn: what the request says, else the
    /// session's, else its agent's.
    pub(super) async fn choose_for_send(
        &self,
        session_key: &str,
        explicit_model: Option<&str>,
        params: &Value,
    ) -> Choice {
        let session_entry = self.session_metadata.get(session_key).await;
        let preset = crate::prompt::resolve_preset_model_for_session(session_entry.as_ref());
        Choice::resolve(
            explicit_model,
            account::from_params(params, SETTLED_ACCOUNT),
            session_entry.as_ref(),
            preset,
        )
    }

    /// Check the account a request names, before it is queued or run.
    pub(super) async fn settle_requested_account(
        &self,
        session_key: &str,
        explicit_model: Option<&str>,
        params: &mut Value,
    ) -> Result<(), ServiceError> {
        if params.get(account::REQUESTED).is_none() {
            return Ok(());
        }
        let choice = self
            .choose_for_send(session_key, explicit_model, params)
            .await;
        let registry = self.providers.read().await;
        account::settle(params, &registry, choice.model.as_deref()).map_err(ServiceError::message)
    }

    /// The provider for `choice`, wrapped in a failover chain unless failover
    /// is off or pinned to the model the user selected.
    pub(super) fn build_send_provider(
        &self,
        registry: &ProviderRegistry,
        choice: &Choice,
        stream_only: bool,
    ) -> Result<SendProvider, String> {
        let primary = resolve_primary(
            registry,
            choice,
            stream_only,
            self.config.chat.reasoning_default,
        )?;
        let model = primary.id().to_string();
        let resolved = registry.resolve_choice(&model, choice.account.as_deref());
        let account_id = resolved.account.map(|account| account.id);
        let user_selected = choice.model.is_some();
        let provider = if self.failover_config.exact_model && user_selected {
            primary
        } else {
            registry.failover_chain(
                primary,
                &model,
                account_id.as_deref(),
                &self.failover_config,
            )
        };
        Ok(SendProvider {
            provider,
            account_id,
            removed_account: resolved.removed_label.zip(choice.account.clone()),
        })
    }

    /// Save what the turn runs on as the session's choice. The session keeps
    /// its own deleted account, so it can still say which one it lost.
    pub(super) async fn save_choice(
        &self,
        session_key: &str,
        model: &str,
        account_id: Option<&str>,
        removed_account: Option<&(String, String)>,
    ) {
        let entry = self.session_metadata.get(session_key).await;
        let (saved_model, saved_account) =
            entry.map_or((None, None), |entry| (entry.model, entry.account_id));
        let lost = removed_account
            .map(|(_, reference)| reference.as_str())
            .filter(|reference| saved_account.as_deref() == Some(*reference));
        let account = account_id.or(lost);
        if saved_model.as_deref() == Some(model) && saved_account.as_deref() == account {
            return;
        }
        if let Err(error) = self
            .session_metadata
            .set_model_and_account(
                session_key,
                Some(model.to_string()),
                account.map(str::to_string),
            )
            .await
        {
            warn!(session = %session_key, %error, "could not save the session's model");
        }
    }

    /// The label to announce when the chosen account was deleted and this
    /// session was not told yet.
    pub(super) async fn unannounced_loss(
        &self,
        session_key: &str,
        removed_account: Option<(String, String)>,
    ) -> Option<String> {
        let (label, reference) = removed_account?;
        account::first_loss(self.session_state_store.as_deref(), session_key, &reference)
            .await
            .then_some(label)
    }
}

/// What a turn runs on.
pub(super) struct SendProvider {
    pub(super) provider: Arc<dyn LlmProvider>,
    /// The account it is pinned to; `None` is Automatic.
    pub(super) account_id: Option<String>,
    /// Name and reference of the chosen account, when it was deleted.
    pub(super) removed_account: Option<(String, String)>,
}

pub(super) fn resolve_primary(
    registry: &ProviderRegistry,
    choice: &Choice,
    stream_only: bool,
    reasoning_default: Option<ReasoningEffort>,
) -> Result<Arc<dyn LlmProvider>, String> {
    // A bare explicit or saved model is an intentional Off selection.
    let account = choice.account.as_deref();
    if let Some(id) = &choice.model {
        return registry.get_with_account(id, account).ok_or_else(|| {
            let available: Vec<_> = registry
                .list_models()
                .iter()
                .map(|m| m.id.clone())
                .collect();
            format!("model '{}' not found. available: {:?}", id, available)
        });
    }
    let provider = if stream_only {
        registry.first()
    } else {
        registry.first_with_tools()
    }
    .ok_or_else(|| {
        "no provider is configured: add one in Settings › Models and providers".to_string()
    })?;
    let provider = match account {
        Some(_) => registry
            .get_with_account(provider.id(), account)
            .unwrap_or(provider),
        None => provider,
    };
    Ok(reasoning_default
        .and_then(|effort| Arc::clone(&provider).with_reasoning_effort(effort))
        .unwrap_or(provider))
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        antre_agents::model::{ChatMessage, CompletionResponse, StreamEvent},
        antre_providers::{ModelCapabilities, ModelInfo},
        std::pin::Pin,
        tokio_stream::Stream,
    };

    #[derive(Clone)]
    struct TestProvider {
        tools: bool,
        reasoning: bool,
        effort: Option<ReasoningEffort>,
    }

    #[async_trait::async_trait]
    impl LlmProvider for TestProvider {
        fn name(&self) -> &str {
            "test"
        }

        fn id(&self) -> &str {
            "model"
        }

        fn supports_tools(&self) -> bool {
            self.tools
        }

        fn reasoning_effort(&self) -> Option<ReasoningEffort> {
            self.effort
        }

        fn with_reasoning_effort(
            self: Arc<Self>,
            effort: ReasoningEffort,
        ) -> Option<Arc<dyn LlmProvider>> {
            self.reasoning.then(|| {
                Arc::new(Self {
                    effort: Some(effort),
                    ..(*self).clone()
                }) as Arc<dyn LlmProvider>
            })
        }

        async fn complete(
            &self,
            _: &[ChatMessage],
            _: &[Value],
        ) -> anyhow::Result<CompletionResponse> {
            anyhow::bail!("selection tests must not call the provider")
        }

        fn stream(
            &self,
            _: Vec<ChatMessage>,
        ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
            panic!("selection tests must not stream")
        }
    }

    fn model(id: &str) -> Choice {
        Choice {
            model: Some(id.into()),
            account: None,
        }
    }

    fn registry(reasoning: bool) -> ProviderRegistry {
        let mut registry = ProviderRegistry::empty();
        for (id, tools) in [("plain", false), ("tools", true)] {
            registry.register(
                ModelInfo {
                    id: id.into(),
                    provider: "test".into(),
                    display_name: id.into(),
                    created_at: None,
                    recommended: false,
                    capabilities: ModelCapabilities::infer(id),
                },
                Arc::new(TestProvider {
                    tools,
                    reasoning,
                    effort: None,
                }),
            );
        }
        registry
    }

    #[test]
    fn reasoning_default_only_applies_to_unselected_fallback() -> Result<(), String> {
        for stream_only in [false, true] {
            for supported in [false, true] {
                let registry = registry(supported);
                for default in [None, Some(ReasoningEffort::High)] {
                    let provider =
                        resolve_primary(&registry, &Choice::default(), stream_only, default)?;
                    assert_eq!(provider.supports_tools(), !stream_only);
                    assert_eq!(provider.reasoning_effort(), default.filter(|_| supported));
                    let restored = registry
                        .get(provider.id())
                        .ok_or("persisted model missing")?;
                    assert_eq!(restored.id(), provider.id());
                    assert_eq!(restored.reasoning_effort(), provider.reasoning_effort());
                    // Explicit and session selections share this path, including bare Off IDs.
                    for selected in ["test::plain", "test::plain@reasoning-low"] {
                        let provider =
                            resolve_primary(&registry, &model(selected), stream_only, default)?;
                        let expected =
                            (supported && selected.contains('@')).then_some(ReasoningEffort::Low);
                        assert_eq!(provider.reasoning_effort(), expected);
                        assert!(!provider.supports_tools());
                    }
                }
                assert!(
                    resolve_primary(
                        &registry,
                        &model("missing"),
                        stream_only,
                        Some(ReasoningEffort::High)
                    )
                    .is_err()
                );
            }
        }
        assert!(
            resolve_primary(
                &ProviderRegistry::empty(),
                &Choice::default(),
                false,
                Some(ReasoningEffort::High)
            )
            .is_err()
        );
        Ok(())
    }
}
