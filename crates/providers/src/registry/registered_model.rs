//! A provider as the registry hands it out: under its registered id, with the
//! limits the model catalog knows and without credentials in its errors.

use std::{pin::Pin, sync::Arc, time::Duration};

use {
    antre_agents::model::{
        AccountRef, AgentToolControls, ChatMessage, CompletionResponse, ContextLimits, LlmProvider,
        ModelMetadata, ProviderAttemptEvent, ProviderIdentity, ReasoningEffort, StreamEvent,
        TrackedStreamEvent,
    },
    futures::StreamExt,
    tokio_stream::Stream,
};

use crate::{
    model_id::split_reasoning_suffix,
    redact::{redact_attempt, redact_error, redact_event},
};

pub(super) struct RegistryModelProvider {
    pub(super) model_id: String,
    /// Provider name and raw model id, to read the catalog at call time so a
    /// background catalog refresh is picked up without re-registering.
    pub(super) catalog_provider: String,
    pub(super) catalog_model: String,
    pub(super) inner: Arc<dyn LlmProvider>,
}

impl RegistryModelProvider {
    fn catalog_limits(&self) -> ContextLimits {
        let resolved =
            super::catalog_bridge::resolve(&self.catalog_provider, &self.catalog_model, None);
        ContextLimits {
            window: resolved.known_context_window(),
            max_output: resolved.spec.max_output,
        }
    }

    /// A cap above the model's own maximum is refused by some APIs.
    fn clamp_output_cap(&self, mut options: AgentToolControls) -> AgentToolControls {
        if let (Some(cap), Some(max)) =
            (options.max_output_tokens, self.catalog_limits().max_output)
        {
            options.max_output_tokens = Some(cap.min(max));
        }
        options
    }

    /// `inner` in place of the current one, under `model_id`.
    fn around(&self, inner: Arc<dyn LlmProvider>, model_id: String) -> Arc<dyn LlmProvider> {
        Arc::new(Self {
            catalog_provider: self.catalog_provider.clone(),
            catalog_model: self.catalog_model.clone(),
            model_id,
            inner,
        })
    }

    /// `attempt` under the id the model is registered as.
    fn rename(&self, attempt: ProviderAttemptEvent) -> ProviderAttemptEvent {
        let named = |identity: ProviderIdentity| ProviderIdentity {
            model: self.model_id.clone(),
            ..identity
        };
        match redact_attempt(attempt) {
            ProviderAttemptEvent::Started(identity) => {
                ProviderAttemptEvent::Started(named(identity))
            },
            ProviderAttemptEvent::Failed { identity, error } => ProviderAttemptEvent::Failed {
                identity: named(identity),
                error,
            },
            notice @ ProviderAttemptEvent::FailedOver(_) => notice,
        }
    }
}

#[async_trait::async_trait]
impl LlmProvider for RegistryModelProvider {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn id(&self) -> &str {
        &self.model_id
    }

    fn account(&self) -> Option<AccountRef> {
        self.inner.account()
    }

    async fn complete_with_options_tracked(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        options: &AgentToolControls,
        on_attempt: &mut (dyn FnMut(ProviderAttemptEvent) + Send),
    ) -> anyhow::Result<CompletionResponse> {
        let options = self.clamp_output_cap(options.clone());
        let mut on_inner_attempt = |attempt| on_attempt(self.rename(attempt));
        self.inner
            .complete_with_options_tracked(messages, tools, &options, &mut on_inner_attempt)
            .await
            .map_err(redact_error)
    }

    fn stream_with_tools_and_options_tracked(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = TrackedStreamEvent> + Send + '_>> {
        let events = self.inner.stream_with_tools_and_options_tracked(
            messages,
            tools,
            self.clamp_output_cap(options),
        );
        Box::pin(events.map(|event| match event {
            TrackedStreamEvent::Attempt(attempt) => {
                TrackedStreamEvent::Attempt(self.rename(attempt))
            },
            TrackedStreamEvent::Event(event) => TrackedStreamEvent::Event(redact_event(event)),
        }))
    }

    fn supports_fast_mode(&self) -> bool {
        self.inner.supports_fast_mode()
    }

    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        let inner = Arc::clone(&self.inner).with_fast_mode()?;
        Some(self.around(inner, self.model_id.clone()))
    }

    fn with_limit_retest(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        let inner = Arc::clone(&self.inner).with_limit_retest()?;
        Some(self.around(inner, self.model_id.clone()))
    }

    async fn probe(&self) -> anyhow::Result<()> {
        self.inner.probe().await.map_err(redact_error)
    }

    fn probe_timeout(&self) -> Duration {
        self.inner.probe_timeout()
    }

    async fn check_availability(&self) -> anyhow::Result<()> {
        self.inner.check_availability().await.map_err(redact_error)
    }

    async fn model_metadata(&self) -> anyhow::Result<ModelMetadata> {
        Ok(ModelMetadata {
            id: self.model_id.clone(),
            ..self.inner.model_metadata().await.map_err(redact_error)?
        })
    }

    async fn complete(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        self.inner
            .complete(messages, tools)
            .await
            .map_err(redact_error)
    }

    async fn complete_with_options(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        options: &AgentToolControls,
    ) -> anyhow::Result<CompletionResponse> {
        self.inner
            .complete_with_options(messages, tools, &self.clamp_output_cap(options.clone()))
            .await
            .map_err(redact_error)
    }

    fn supports_tools(&self) -> bool {
        self.inner.supports_tools()
    }

    fn tool_mode(&self) -> Option<antre_config::ToolMode> {
        self.inner.tool_mode()
    }

    fn context_window(&self) -> u32 {
        self.catalog_limits()
            .window
            .unwrap_or_else(|| self.inner.context_window())
    }

    fn context_limits(&self) -> ContextLimits {
        self.catalog_limits()
    }

    fn supports_vision(&self) -> bool {
        self.inner.supports_vision()
    }

    fn stream(
        &self,
        messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(self.inner.stream(messages).map(redact_event))
    }

    fn stream_with_tools(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(
            self.inner
                .stream_with_tools(messages, tools)
                .map(redact_event),
        )
    }

    fn stream_with_tools_and_options(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let events = self.inner.stream_with_tools_and_options(
            messages,
            tools,
            self.clamp_output_cap(options),
        );
        Box::pin(events.map(redact_event))
    }

    fn reasoning_effort(&self) -> Option<ReasoningEffort> {
        self.inner.reasoning_effort()
    }

    fn with_reasoning_effort(
        self: Arc<Self>,
        effort: ReasoningEffort,
    ) -> Option<Arc<dyn LlmProvider>> {
        let new_inner = Arc::clone(&self.inner).with_reasoning_effort(effort)?;
        let model_id = format!(
            "{}@reasoning-{}",
            split_reasoning_suffix(&self.model_id).0,
            effort.as_str()
        );
        Some(self.around(new_inner, model_id))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
