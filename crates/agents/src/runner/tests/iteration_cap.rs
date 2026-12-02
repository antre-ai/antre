//! Runs have no iteration cap unless one is configured.

use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use {
    super::helpers::*,
    crate::model::{ChatMessage, CompletionResponse, LlmProvider, StreamEvent, ToolCall, Usage},
    anyhow::Result,
    async_trait::async_trait,
    std::pin::Pin,
    tokio_stream::Stream,
};

/// Calls `echo_tool` with fresh arguments for `tool_turns` turns, then answers.
struct LongTaskProvider {
    tool_turns: usize,
    calls: AtomicUsize,
}

#[async_trait]
impl LlmProvider for LongTaskProvider {
    fn name(&self) -> &str {
        "mock"
    }

    fn id(&self) -> &str {
        "mock-model"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> Result<CompletionResponse> {
        let turn = self.calls.fetch_add(1, Ordering::SeqCst);
        let (text, tool_calls) = if turn < self.tool_turns {
            (None, vec![ToolCall {
                id: format!("call_{turn}"),
                name: "echo_tool".into(),
                arguments: serde_json::json!({ "text": format!("step {turn}") }),
                argument_diagnostic: None,
                metadata: None,
            }])
        } else {
            (Some("All steps done.".to_string()), vec![])
        };
        Ok(CompletionResponse {
            reasoning: None,
            text,
            tool_calls,
            usage: Usage::default(),
        })
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::empty())
    }
}

fn tools_config(
    cap: Option<usize>,
    mode: antre_config::ToolRegistryMode,
) -> antre_config::schema::ToolsConfig {
    antre_config::schema::ToolsConfig {
        agent_max_iterations: cap,
        registry_mode: mode,
        ..Default::default()
    }
}

#[test]
fn no_cap_unless_one_is_set() {
    let full = antre_config::ToolRegistryMode::Full;
    assert_eq!(
        resolve_agent_max_iterations(None, &tools_config(None, full)),
        None
    );
    assert_eq!(
        resolve_agent_max_iterations(None, &tools_config(Some(0), full)),
        None
    );
    assert_eq!(
        resolve_agent_max_iterations(Some(0), &tools_config(None, full)),
        None
    );
    assert_eq!(
        resolve_agent_max_iterations(None, &tools_config(Some(40), full)),
        Some(40)
    );
    assert_eq!(
        resolve_agent_max_iterations(Some(7), &tools_config(Some(40), full)),
        Some(7)
    );
}

#[test]
fn lazy_registries_get_room_for_discovery() {
    let lazy = antre_config::ToolRegistryMode::Lazy;
    assert_eq!(
        resolve_agent_max_iterations(None, &tools_config(None, lazy)),
        None
    );
    assert_eq!(
        resolve_agent_max_iterations(None, &tools_config(Some(10), lazy)),
        Some(30)
    );
    assert_eq!(
        resolve_agent_max_iterations(Some(usize::MAX), &tools_config(None, lazy)),
        Some(usize::MAX)
    );
}

#[tokio::test]
async fn a_long_task_runs_past_the_old_cap_of_25() {
    let provider = Arc::new(LongTaskProvider {
        tool_turns: 60,
        calls: AtomicUsize::new(0),
    });
    let mut tools = ToolRegistry::new();
    tools.register(Box::new(EchoTool));

    let result = run_agent_loop_with_context_and_limits(
        provider,
        &tools,
        "You are a test bot.",
        &UserContent::text("Do the 60 steps"),
        None,
        None,
        None,
        None,
        None,
        AgentLoopLimits::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.text, "All steps done.");
    assert_eq!(result.tool_calls_made, 60);
    // 60 tool turns and the answer, plus any auto-continue nudges after it.
    assert!(result.iterations > 60, "{}", result.iterations);
}

#[tokio::test]
async fn a_set_cap_still_stops_the_run() {
    let provider = Arc::new(LongTaskProvider {
        tool_turns: 60,
        calls: AtomicUsize::new(0),
    });
    let mut tools = ToolRegistry::new();
    tools.register(Box::new(EchoTool));

    let error = run_agent_loop_with_context_and_limits(
        provider,
        &tools,
        "You are a test bot.",
        &UserContent::text("Do the 60 steps"),
        None,
        None,
        None,
        None,
        None,
        AgentLoopLimits {
            max_iterations: Some(5),
            ..Default::default()
        },
    )
    .await
    .unwrap_err()
    .to_string();

    assert!(
        error.contains("agent loop exceeded max iterations"),
        "unexpected error: {error}"
    );
}
