//! `CompactionMode::LlmReplace` — pre-PR-#653 streaming-summary replace-all.
//!
//! Streams a plain-text summary from the session provider, then replaces
//! the entire history with a single user message containing that summary.
//! Preserved as the minimal-code LLM option for users who explicitly want
//! the pre-PR behaviour or need maximum token reduction.

use {
    antre_agents::model::{
        ChatMessage, LlmProvider, values_to_chat_messages_with_tool_result_limit,
    },
    antre_config::{CompactionConfig, CompactionMode},
    serde_json::Value,
    tracing::info,
};

use crate::types::SummaryBudget;

use super::{
    CompactionOutcome, CompactionRunError,
    shared::{build_summary_message, message_tokens},
    summarize::{Written, input_tokens, stream_text, summarize},
};

/// Run the streaming-summary replace-all strategy against `history`.
///
/// Builds a system / history / directive prompt using structured
/// `ChatMessage` objects so role boundaries stay intact (prevents
/// prompt injection via role prefixes in user content), streams the
/// summary, and wraps it in a single user message. The returned
/// outcome surfaces the provider's Usage report so the compaction
/// broadcast can show how many tokens were spent.
///
/// A conversation over the model's window is summarised in pieces instead,
/// within the budget of a session whose model has `context_window`.
pub(super) async fn run(
    history: &[Value],
    config: &CompactionConfig,
    provider: &dyn LlmProvider,
    context_window: u32,
    max_tool_result_bytes: usize,
) -> Result<CompactionOutcome, CompactionRunError> {
    let tokens: u64 = history.iter().map(message_tokens).sum();
    let whole = if tokens <= u64::from(input_tokens(provider, config)) {
        summarize_whole(history, config, provider, max_tool_result_bytes).await
    } else {
        Err(CompactionRunError::InputTooLong(format!(
            "about {tokens} tokens for a smaller window"
        )))
    };
    let written = match whole {
        Err(CompactionRunError::InputTooLong(reason)) => {
            info!(%reason, "chat.compact: llm_replace reads the conversation in pieces");
            let budget = SummaryBudget::for_context_window(Some(context_window));
            summarize(history, config, provider, budget, max_tool_result_bytes).await?
        },
        whole => whole?,
    };
    if written.text.is_empty() {
        return Err(CompactionRunError::EmptySummary);
    }

    info!(
        messages = history.len(),
        chars = written.text.len(),
        input_tokens = written.input_tokens,
        output_tokens = written.output_tokens,
        model = %written.model,
        "chat.compact: llm_replace summary"
    );

    Ok(CompactionOutcome {
        history: vec![build_summary_message(&written.text)],
        effective_mode: CompactionMode::LlmReplace,
        input_tokens: written.input_tokens,
        output_tokens: written.output_tokens,
        summary_model: Some(written.model),
        fallback_reason: None,
    })
}

async fn summarize_whole(
    history: &[Value],
    config: &CompactionConfig,
    provider: &dyn LlmProvider,
    max_tool_result_bytes: usize,
) -> Result<Written, CompactionRunError> {
    let mut summary_messages = vec![ChatMessage::system(
        "You are a conversation summarizer. The messages that follow are a \
         conversation you must summarize. Preserve all key facts, decisions, \
         and context. After the conversation, you will receive a final \
         instruction.",
    )];
    summary_messages.extend(values_to_chat_messages_with_tool_result_limit(
        history,
        max_tool_result_bytes,
    ));
    summary_messages.push(ChatMessage::user(format!(
        "Summarize the conversation above into a concise form. Output only \
         the summary, no preamble.{}",
        crate::compaction_request::instructions_directive(config.instructions.as_deref())
    )));

    stream_text(provider, summary_messages, config.max_summary_tokens).await
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::{super::test_support::StubProvider, *},
        antre_config::CompactionMode,
        serde_json::json,
    };

    fn sample_history() -> Vec<Value> {
        vec![
            json!({"role": "user", "content": "hello"}),
            json!({"role": "assistant", "content": "hi there"}),
            json!({"role": "user", "content": "what is 2+2"}),
            json!({"role": "assistant", "content": "4"}),
        ]
    }

    #[tokio::test]
    async fn llm_replace_uses_provider_cap_for_summary_input_tool_results() {
        const NEEDLE: &str = "summary-input-needle-after-prune-threshold";
        let history = vec![
            json!({"role": "user", "content": "inspect tool output"}),
            json!({
                "role": "assistant",
                "content": null,
                "tool_calls": [{
                    "id": "call_1",
                    "function": {"name": "exec", "arguments": "{}"}
                }]
            }),
            json!({
                "role": "tool_result",
                "tool_call_id": "call_1",
                "tool_name": "exec",
                "success": true,
                "result": format!("{}{}", "x".repeat(240), NEEDLE)
            }),
            json!({"role": "user", "content": "summarize that"}),
        ];
        let config = CompactionConfig {
            mode: CompactionMode::LlmReplace,
            tool_prune_char_threshold: 20,
            ..Default::default()
        };
        let mut provider = StubProvider::new_ok("stubbed summary body").with_needle(NEEDLE);
        provider.context_window = 20_000;

        let outcome = super::super::run_compaction(&history, &config, Some(&provider), 150, 1024)
            .await
            .expect("llm_replace succeeds with stub provider");

        assert_eq!(outcome.effective_mode, CompactionMode::LlmReplace);
        assert!(
            provider.saw_needle(),
            "llm_replace summary prompt should use provider cap, not the stored-history prune threshold"
        );
    }

    #[tokio::test]
    async fn llm_replace_mode_without_provider_falls_back_to_deterministic() {
        let history = sample_history();
        let config = CompactionConfig {
            mode: CompactionMode::LlmReplace,
            ..Default::default()
        };
        let outcome = super::super::run_compaction(&history, &config, None, 150, 50_000)
            .await
            .unwrap();
        assert_eq!(outcome.effective_mode, CompactionMode::Deterministic);
        let reason = outcome.fallback_reason.unwrap();
        assert!(reason.contains("requires an LLM provider"), "{reason}");
    }

    #[tokio::test]
    async fn llm_replace_mode_with_stub_provider_returns_single_message() {
        let history = sample_history();
        let config = CompactionConfig {
            mode: CompactionMode::LlmReplace,
            ..Default::default()
        };
        let provider = StubProvider::new_ok("stubbed summary body");
        let outcome = super::super::run_compaction(&history, &config, Some(&provider), 150, 50_000)
            .await
            .expect("llm_replace succeeds with stub provider");
        assert_eq!(outcome.effective_mode, CompactionMode::LlmReplace);
        assert_eq!(outcome.history.len(), 1);
        let text = outcome.history[0]
            .get("content")
            .and_then(Value::as_str)
            .expect("summary content");
        assert!(text.contains("stubbed summary body"), "got: {text}");
    }

    #[tokio::test]
    async fn a_conversation_over_the_window_is_summarised_in_pieces() {
        let history: Vec<Value> = (0..20)
            .map(|index| json!({"role": "user", "content": format!("message-{index}. {}", "x".repeat(1_900))}))
            .collect();
        let config = CompactionConfig {
            mode: CompactionMode::LlmReplace,
            ..Default::default()
        };
        let mut small = StubProvider::new_ok("notes");
        small.context_window = 8_000;
        let mut overstated = StubProvider::new_ok("notes");
        overstated.context_window = 200_000;
        overstated.max_input_chars = Some(25_000);
        for provider in [small, overstated] {
            let outcome =
                super::super::run_compaction(&history, &config, Some(&provider), 128_000, 50_000)
                    .await
                    .unwrap();
            assert_eq!(outcome.effective_mode, CompactionMode::LlmReplace);
            assert_eq!(outcome.summary_model.as_deref(), Some("stub::compaction"));
            assert_eq!(outcome.fallback_reason, None);
        }
    }
}
