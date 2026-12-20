//! When to compact a session automatically, from the model's real window,
//! the provider-reported context size and `chat.compaction`.

use std::{borrow::Cow, collections::HashSet};

use {
    antre_agents::runner::sanitize_tool_result, antre_config::CompactionConfig,
    antre_providers::model_id::capability_model_id, serde::Serialize, serde_json::Value,
};

use crate::types::{SessionTokenUsage, estimate_text_tokens};

/// Share of the trigger at which the summary is prepared.
const WARM_UP_PERCENT: u64 = 80;

/// The numbers behind one auto-compaction decision; also shown by `/context`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CompactionTrigger {
    /// The model's context window (catalog, probe or unknown default).
    pub context_window: u64,
    /// Input the window leaves once the reply and a safety margin are reserved.
    pub input_budget: u64,
    /// `chat.compaction.max_context_tokens`, when set.
    pub ceiling: Option<u64>,
    /// Estimated size of the next request at or above which compaction fires.
    pub threshold: u64,
}

impl CompactionTrigger {
    #[must_use]
    pub(crate) fn new(
        context_window: u64,
        max_output: Option<u32>,
        config: &CompactionConfig,
    ) -> Self {
        let input_budget = usable_input_budget(context_window, max_output);
        let by_window = compute_auto_compact_threshold(input_budget, config.threshold_percent);
        let ceiling = (config.max_context_tokens > 0).then_some(config.max_context_tokens);
        Self {
            context_window,
            input_budget,
            ceiling,
            threshold: ceiling.map_or(by_window, |ceiling| by_window.min(ceiling)),
        }
    }

    /// Context size at which the summary is written ahead of the trigger. The
    /// last fifth about equals the recent messages a compaction keeps, so a
    /// prepared switch keeps no more than one made on the spot, and leaves the
    /// model several turns to write it.
    #[must_use]
    pub(crate) fn warm_up_point(&self) -> u64 {
        self.threshold / 100 * WARM_UP_PERCENT
    }

    #[must_use]
    pub(crate) fn should_compact(&self, estimated_next_input: u64) -> bool {
        estimated_next_input >= self.threshold
    }
}

/// What limits how far a conversation grows before it is compacted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum WindowSource {
    /// `/autocompact <size>` for this model.
    Model,
    /// `chat.compaction.max_context_tokens`.
    General,
    /// The model's own window.
    Window,
}

/// The part of a model's window a conversation may fill: what `/context` and
/// `/autocompact` show next to the window itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AutoCompactWindow {
    /// The model, as `max_context_tokens_by_model` names it.
    pub model: String,
    pub tokens: u64,
    pub source: WindowSource,
}

impl AutoCompactWindow {
    #[must_use]
    pub(crate) fn new(model_id: &str, context_window: u64, config: &CompactionConfig) -> Self {
        let model = capability_model_id(model_id);
        let tokens = config.for_model(model).capped_window(context_window);
        let source = if config.max_context_tokens_by_model.contains_key(model) {
            WindowSource::Model
        } else if tokens < context_window {
            WindowSource::General
        } else {
            WindowSource::Window
        };
        Self {
            model: model.to_string(),
            tokens,
            source,
        }
    }
}

/// The settings of a conversation that runs on `model_id`, in any spelling.
#[must_use]
pub(crate) fn config_for_model(config: &CompactionConfig, model_id: &str) -> CompactionConfig {
    config.for_model(capability_model_id(model_id))
}

/// Tokens the last request held, as the provider reported them: fresh input,
/// cache reads, cache writes, plus the reply, which joins the next request.
///
/// `Usage::input_tokens` excludes cached tokens, so fresh input alone is a
/// few thousand tokens on a cached 1M-token conversation.
#[must_use]
pub(crate) fn last_request_context_tokens(usage: &SessionTokenUsage) -> u64 {
    usage
        .current_request_input_tokens
        .saturating_add(usage.current_request_cache_read_tokens)
        .saturating_add(usage.current_request_cache_write_tokens)
        .saturating_add(usage.current_request_output_tokens)
}

/// Estimated size of the next request: the larger of what the provider last
/// reported and an estimate of the stored history (which is what counts right
/// after switching to a model with a smaller window), plus the new message.
#[must_use]
pub(crate) fn estimate_next_input(
    usage: &SessionTokenUsage,
    history: &[Value],
    text: &str,
    max_tool_result_bytes: usize,
) -> u64 {
    last_request_context_tokens(usage)
        .max(estimate_history_tokens(history, max_tool_result_bytes))
        .saturating_add(estimate_text_tokens(text))
}

/// Estimated tokens of a stored history: text content, multimodal and tool
/// result content, tool-call arguments and reasoning.
///
/// A stored tool result counts as `values_to_chat_messages` sends it: cut to
/// `max_tool_result_bytes`, without binary data, and not at all when no tool
/// call of the model asked for it (`/sh`).
#[must_use]
pub(crate) fn estimate_history_tokens(history: &[Value], max_tool_result_bytes: usize) -> u64 {
    let mut asked = HashSet::new();
    let mut tokens = 0;
    for message in history {
        let calls = message.get("tool_calls").and_then(Value::as_array);
        asked.extend(
            calls
                .into_iter()
                .flatten()
                .filter_map(|call| call["id"].as_str()),
        );
        tokens += estimate_message_tokens(message);
        let id = message["tool_call_id"].as_str().unwrap_or_default();
        if message["role"] == "tool_result" && asked.remove(id) {
            tokens += estimate_stored_result(message, max_tool_result_bytes);
        }
    }
    tokens
}

fn estimate_stored_result(message: &Value, max_bytes: usize) -> u64 {
    let text = match (message["error"].as_str(), &message["result"]) {
        (Some(error), _) => Cow::Borrowed(error),
        (None, Value::Null) => return 0,
        (None, Value::String(text)) => Cow::Borrowed(text.as_str()),
        (None, result) => Cow::Owned(result.to_string()),
    };
    estimate_text_tokens(&sanitize_tool_result(&text, max_bytes))
}

fn estimate_message_tokens(message: &Value) -> u64 {
    let content = match message.get("content") {
        Some(Value::String(text)) => estimate_text_tokens(text),
        Some(Value::Null) | None => 0,
        Some(other) => estimate_text_tokens(&other.to_string()),
    };
    let tool_calls = message
        .get("tool_calls")
        .filter(|calls| !calls.is_null())
        .map_or(0, |calls| estimate_text_tokens(&calls.to_string()));
    let reasoning = message
        .get("reasoning")
        .and_then(Value::as_str)
        .map_or(0, estimate_text_tokens);
    content + tool_calls + reasoning
}

/// Input tokens a request may use: the window minus room for the reply
/// (the model's max output, capped at a quarter of the window) and a 2 %
/// safety margin for tokenizer drift. Unknown max output reserves an eighth.
#[must_use]
pub(crate) fn usable_input_budget(context_window_tokens: u64, max_output: Option<u32>) -> u64 {
    let reply = max_output
        .map_or(context_window_tokens / 8, u64::from)
        .min(context_window_tokens / 4);
    let margin = context_window_tokens / 50;
    context_window_tokens
        .saturating_sub(reply)
        .saturating_sub(margin)
        .max(1)
}

/// `threshold_percent` of `input_budget`, clamped to `[0.1, 0.95]` so a
/// typo'd config can neither disable auto-compaction nor fire it on every
/// message, and floored at `1`.
#[must_use]
pub(crate) fn compute_auto_compact_threshold(input_budget: u64, threshold_percent: f32) -> u64 {
    let fraction = f64::from(threshold_percent.clamp(0.1, 0.95));
    ((input_budget as f64) * fraction).round().max(1.0) as u64
}

#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn config(max_context_tokens: u64) -> CompactionConfig {
        CompactionConfig {
            max_context_tokens,
            ..CompactionConfig::default()
        }
    }

    #[test]
    fn usable_input_budget_reserves_reply_and_margin() {
        // 200K window, 64K max output capped at a quarter (50K), 2 % margin.
        assert_eq!(usable_input_budget(200_000, Some(64_000)), 146_000);
        assert_eq!(usable_input_budget(1_000_000, Some(128_000)), 852_000);
        // Unknown max output reserves an eighth.
        assert_eq!(usable_input_budget(128_000, None), 109_440);
        assert_eq!(usable_input_budget(0, None), 1);
    }

    #[test]
    fn a_1m_window_compacts_at_the_ceiling_not_near_1m() {
        let trigger = CompactionTrigger::new(1_000_000, Some(128_000), &config(400_000));
        assert_eq!(trigger.ceiling, Some(400_000));
        assert_eq!(trigger.threshold, 400_000);
        assert!(!trigger.should_compact(399_999));
        assert!(trigger.should_compact(400_000));

        let uncapped = CompactionTrigger::new(1_000_000, Some(128_000), &config(0));
        assert_eq!(uncapped.ceiling, None);
        assert_eq!(uncapped.threshold, 809_400);
    }

    #[test]
    fn a_model_preference_wins_over_the_general_ceiling() {
        let mut config = config(400_000);
        let window = |config: &CompactionConfig, size| {
            let window = AutoCompactWindow::new("zai::glm-5.1@reasoning-high", size, config);
            assert_eq!(window.model, "glm-5.1");
            (window.tokens, window.source)
        };
        assert_eq!(window(&config, 1_000_000), (400_000, WindowSource::General));
        assert_eq!(window(&config, 200_000), (200_000, WindowSource::Window));

        config
            .max_context_tokens_by_model
            .insert("glm-5.1".into(), 300_000);
        assert_eq!(window(&config, 1_000_000), (300_000, WindowSource::Model));
        assert_eq!(window(&config, 200_000), (200_000, WindowSource::Model));

        let own = config_for_model(&config, "zai::glm-5.1");
        let trigger = CompactionTrigger::new(1_000_000, None, &own);
        assert_eq!(trigger.threshold, 300_000);
        let other = config_for_model(&config, "openai::gpt-5.6");
        assert_eq!(other.max_context_tokens, 400_000);
    }

    #[test]
    fn the_summary_is_prepared_at_four_fifths_of_the_trigger() {
        let trigger = CompactionTrigger::new(1_000_000, Some(128_000), &config(400_000));
        assert_eq!(trigger.warm_up_point(), 320_000);
        let small = CompactionTrigger::new(200_000, Some(64_000), &config(400_000));
        assert_eq!(small.warm_up_point(), 110_960);
    }

    #[test]
    fn small_windows_compact_at_their_percentage_below_the_ceiling() {
        let trigger = CompactionTrigger::new(200_000, Some(64_000), &config(400_000));
        assert_eq!(trigger.threshold, 138_700);
    }

    #[test]
    fn cached_tokens_count_toward_the_context() {
        // A cached 1.1M-token conversation reports a few thousand fresh tokens.
        let usage = SessionTokenUsage {
            current_request_input_tokens: 3_000,
            current_request_cache_read_tokens: 1_090_000,
            current_request_cache_write_tokens: 5_000,
            current_request_output_tokens: 2_000,
            ..SessionTokenUsage::default()
        };
        assert_eq!(last_request_context_tokens(&usage), 1_100_000);
        let next = estimate_next_input(&usage, &[], "hello there", 50_000);
        assert_eq!(next, 1_100_003);
        let trigger = CompactionTrigger::new(1_000_000, Some(128_000), &config(400_000));
        assert!(trigger.should_compact(next));
    }

    #[test]
    fn history_estimate_counts_tool_results_blocks_and_arguments() {
        let big = "x".repeat(4_000);
        let history = vec![
            json!({"role": "user", "content": [{"type": "text", "text": big}]}),
            json!({"role": "assistant", "content": "", "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": "write", "arguments": big}}
            ]}),
            json!({"role": "tool", "tool_call_id": "c1", "content": big}),
            json!({"role": "assistant", "content": null, "reasoning": big}),
        ];
        let tokens = estimate_history_tokens(&history, 50_000);
        assert!(tokens >= 4_000, "estimated {tokens}");
    }

    #[test]
    fn stored_tool_results_count_as_the_model_gets_them() {
        let estimate = |result: Value| {
            let history = [
                json!({"role": "assistant", "content": "", "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "exec", "arguments": "{}"}}
                ]}),
                result,
            ];
            estimate_history_tokens(&history, 8_000) - estimate_history_tokens(&history[..1], 8_000)
        };
        let stored = |result: Value| json!({"role": "tool_result", "tool_call_id": "c1", "tool_name": "exec", "result": result});
        let output = estimate(stored(json!({"stdout": "line ".repeat(800)})));
        assert!((1_000..1_020).contains(&output), "{output}");
        let cut = estimate(stored(json!("line ".repeat(20_000))));
        assert!((2_000..2_020).contains(&cut), "{cut}");
        let image = format!("data:image/png;base64,{}", "A".repeat(6_000));
        let image = estimate(stored(json!({ "screenshot": image })));
        assert!(image < 50, "{image}");

        let failed = json!({
            "role": "tool_result", "tool_call_id": "c1", "error": "x".repeat(400), "result": "y".repeat(4_000),
        });
        assert_eq!(estimate(failed), 100);
        // The output of `/sh`, which no model asked for, is not sent.
        let typed = json!({
            "role": "tool_result", "tool_call_id": "sh", "result": "y".repeat(4_000),
        });
        assert_eq!(estimate(typed), 0);
    }

    #[test]
    fn smaller_model_lowers_the_trigger_below_the_stored_history() {
        let history: Vec<Value> = (0..40)
            .map(|_| json!({"role": "user", "content": "x".repeat(4_000)}))
            .collect();
        let history_tokens = estimate_history_tokens(&history, 50_000);
        assert_eq!(history_tokens, 40_000);
        let usage = SessionTokenUsage::default();
        let next = estimate_next_input(&usage, &history, "", 50_000);
        assert!(!CompactionTrigger::new(1_000_000, None, &config(400_000)).should_compact(next));
        assert!(CompactionTrigger::new(32_768, None, &config(400_000)).should_compact(next));
    }

    #[test]
    fn threshold_percent_is_clamped() {
        assert_eq!(compute_auto_compact_threshold(100_000, 2.0), 95_000);
        assert_eq!(compute_auto_compact_threshold(100_000, 0.0), 10_000);
        assert_eq!(compute_auto_compact_threshold(0, 0.5), 1);
    }
}
