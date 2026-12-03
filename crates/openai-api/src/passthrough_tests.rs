use std::pin::Pin;

use {
    antre_agents::{
        model::{ChatMessage, CompletionResponse, Usage},
        provider_error::{ProviderError, ProviderFailure},
    },
    antre_providers::{ModelCapabilities, ModelInfo},
    async_trait::async_trait,
    futures::Stream,
};

use {super::*, crate::turn::collect};

struct Scripted {
    name: &'static str,
    events: Vec<StreamEvent>,
    tools: bool,
}

#[async_trait]
impl LlmProvider for Scripted {
    fn name(&self) -> &str {
        self.name
    }

    fn id(&self) -> &str {
        "echo"
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("not used")
    }

    fn supports_tools(&self) -> bool {
        self.tools
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(futures::stream::iter(self.events.clone()))
    }
}

fn provider(events: Vec<StreamEvent>, tools: bool) -> Arc<dyn LlmProvider> {
    Arc::new(Scripted {
        name: "mock",
        events,
        tools,
    })
}

fn prompt() -> Prompt {
    Prompt {
        messages: vec![ChatMessage::user("hi")],
        ..Prompt::default()
    }
}

#[tokio::test]
async fn maps_text_tool_calls_and_usage() {
    let events = vec![
        StreamEvent::ReasoningDelta("thinking".into()),
        StreamEvent::Delta("Hi".into()),
        StreamEvent::ToolCallStart {
            id: "c1".into(),
            name: "f".into(),
            index: 0,
            metadata: None,
        },
        StreamEvent::ToolCallArgumentsDelta {
            index: 0,
            delta: "{}".into(),
        },
        StreamEvent::ToolCallComplete { index: 0 },
        StreamEvent::Done(Usage {
            input_tokens: 4,
            output_tokens: 2,
            ..Usage::default()
        }),
    ];
    let output = collect(stream_turn(provider(events, true), prompt()).unwrap())
        .await
        .unwrap();
    assert_eq!(output.text, "Hi");
    assert_eq!(output.tool_calls.len(), 1);
    assert_eq!(output.summary.finish, FinishReason::ToolCalls);
    assert_eq!(output.summary.usage.total(), 6);
}

#[tokio::test]
async fn maps_failures_to_api_errors() {
    let events = vec![StreamEvent::Failure(ProviderFailure::new(
        ProviderError::Billing,
        "mock",
        "no credit",
    ))];
    let error = collect(stream_turn(provider(events, false), prompt()).unwrap())
        .await
        .unwrap_err();
    assert_eq!(error.kind, crate::error::ErrorKind::InsufficientQuota);

    let events = vec![StreamEvent::Error("boom".into())];
    let error = collect(stream_turn(provider(events, false), prompt()).unwrap())
        .await
        .unwrap_err();
    assert_eq!(error.kind, crate::error::ErrorKind::Upstream);
}

#[tokio::test]
async fn stream_without_done_still_finishes() {
    let events = vec![StreamEvent::Delta("x".into())];
    let output = collect(stream_turn(provider(events, false), prompt()).unwrap())
        .await
        .unwrap();
    assert_eq!(output.summary.finish, FinishReason::Stop);
}

#[test]
fn rejects_tools_for_models_without_tool_support() {
    let with_tools = Prompt {
        tools: vec![serde_json::json!({"name": "f"})],
        ..prompt()
    };
    let Err(error) = stream_turn(provider(Vec::new(), false), with_tools) else {
        panic!("expected an error");
    };
    assert_eq!(error.param, Some("tools"));
}

fn registry_with(models: &[&str]) -> ProviderRegistry {
    let mut registry = ProviderRegistry::empty();
    for model in models {
        registry.register(
            ModelInfo {
                id: (*model).to_string(),
                provider: "mock".into(),
                display_name: (*model).to_string(),
                created_at: None,
                recommended: false,
                capabilities: ModelCapabilities::default(),
            },
            provider(vec![StreamEvent::Done(Usage::default())], false),
        );
    }
    registry
}

#[test]
fn failover_wraps_primary_unless_disabled() {
    let registry = registry_with(&["alpha", "beta"]);
    let chained =
        provider_with_failover(&registry, "mock::alpha", &FailoverConfig::default()).unwrap();
    assert_eq!(chained.name(), "mock");

    let exact = FailoverConfig {
        exact_model: true,
        ..FailoverConfig::default()
    };
    let pinned = provider_with_failover(&registry, "mock::alpha", &exact).unwrap();
    assert_eq!(pinned.id(), "mock::alpha");

    let Err(error) = provider_with_failover(&registry, "mock::missing", &exact) else {
        panic!("expected model_not_found");
    };
    assert_eq!(error.kind, crate::error::ErrorKind::ModelNotFound);
}
