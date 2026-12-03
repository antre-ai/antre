//! Passthrough mode: the request goes to one of Antre's provider models,
//! behind the same failover chain as chat turns.

use std::sync::Arc;

use {
    antre_agents::{
        model::{AgentToolControls, LlmProvider, StreamEvent},
        provider_chain::ProviderChain,
    },
    antre_config::schema::FailoverConfig,
    antre_gateway::state::GatewayState,
    antre_providers::ProviderRegistry,
    futures::StreamExt,
};

use crate::{
    error::ApiError,
    turn::{FinishReason, Prompt, TurnEvent, TurnStream, TurnSummary, TurnUsage},
};

/// The registry shared with the chat service, when providers are set up.
pub async fn registry(state: &GatewayState) -> Option<Arc<tokio::sync::RwLock<ProviderRegistry>>> {
    state.inner.read().await.llm_providers.clone()
}

/// Provider for `model`, wrapped in the failover chain unless failover is
/// off or pinned to the requested model.
pub async fn resolve_provider(
    state: &GatewayState,
    model: &str,
) -> Result<Arc<dyn LlmProvider>, ApiError> {
    let registry = registry(state)
        .await
        .ok_or_else(|| ApiError::model_not_found(model))?;
    let registry = registry.read().await;
    let failover = state.config().failover.clone();
    provider_with_failover(&registry, model, &failover)
}

fn provider_with_failover(
    registry: &ProviderRegistry,
    model: &str,
    failover: &FailoverConfig,
) -> Result<Arc<dyn LlmProvider>, ApiError> {
    let primary = registry
        .get(model)
        .ok_or_else(|| ApiError::model_not_found(model))?;
    if !failover.enabled || failover.exact_model {
        return Ok(primary);
    }
    let fallbacks = if failover.fallback_models.is_empty() {
        registry.fallback_providers_for(primary.id(), primary.name())
    } else {
        registry.providers_for_models(&failover.fallback_models)
    };
    if fallbacks.is_empty() {
        return Ok(primary);
    }
    let mut chain = vec![primary];
    chain.extend(fallbacks);
    Ok(Arc::new(ProviderChain::new(chain)))
}

/// Stream one completion of `prompt` from `provider`.
pub fn stream_turn(provider: Arc<dyn LlmProvider>, prompt: Prompt) -> Result<TurnStream, ApiError> {
    if !prompt.tools.is_empty() && !provider.supports_tools() {
        return Err(ApiError::invalid_request(format!(
            "model '{}' does not support tool calling",
            provider.id()
        ))
        .with_param("tools"));
    }
    let options = AgentToolControls {
        active_tools: None,
        tool_choice: prompt.tool_choice,
    };
    Ok(Box::pin(async_stream::stream! {
        let mut events =
            provider.stream_with_tools_and_options(prompt.messages, prompt.tools, options);
        let mut saw_tool_call = false;
        let mut finished = false;
        while let Some(event) = events.next().await {
            match event {
                StreamEvent::Delta(text) if !text.is_empty() => yield Ok(TurnEvent::Text(text)),
                StreamEvent::ToolCallStart { id, name, index, .. } => {
                    saw_tool_call = true;
                    yield Ok(TurnEvent::ToolCallStart { index, id, name });
                },
                StreamEvent::ToolCallArgumentsDelta { index, delta } => {
                    yield Ok(TurnEvent::ToolCallArguments { index, delta });
                },
                StreamEvent::Done(usage) => {
                    finished = true;
                    yield Ok(TurnEvent::Finished(TurnSummary {
                        usage: TurnUsage::from(&usage),
                        finish: finish_reason(saw_tool_call),
                    }));
                    break;
                },
                StreamEvent::Error(message) => {
                    finished = true;
                    yield Err(ApiError::upstream(message));
                    break;
                },
                StreamEvent::Failure(failure) => {
                    finished = true;
                    yield Err(ApiError::from(&failure));
                    break;
                },
                StreamEvent::Delta(_)
                | StreamEvent::ProviderRaw(_)
                | StreamEvent::ReasoningDelta(_)
                | StreamEvent::ToolCallComplete { .. } => {},
            }
        }
        if !finished {
            yield Ok(TurnEvent::Finished(TurnSummary {
                usage: TurnUsage::default(),
                finish: finish_reason(saw_tool_call),
            }));
        }
    }))
}

fn finish_reason(saw_tool_call: bool) -> FinishReason {
    if saw_tool_call {
        FinishReason::ToolCalls
    } else {
        FinishReason::Stop
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "passthrough_tests.rs"]
mod tests;
