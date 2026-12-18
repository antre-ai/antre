//! `CompactionMode::Structured` — first messages, a model-written summary,
//! and the recent messages.
//!
//! The summary covers the conversation up to a snapshot, so it can be written
//! before it is needed: [`write`] makes the [`Summary`], [`switch`] puts it in
//! place later and keeps everything after the snapshot as it is.

use {
    antre_config::{CompactionConfig, CompactionMode},
    serde_json::Value,
    tracing::info,
};

#[cfg(feature = "llm-compaction")]
use antre_agents::model::LlmProvider;

use super::{
    CompactionOutcome, CompactionRunError,
    shared::{
        HeadTailBounds, build_summary_message, compute_boundaries, is_compaction_message,
        message_tokens, prune_tool_results_before, sanitize_settled, tail_budget,
    },
};

/// A summary of the first `covered` messages of a session's context.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Summary {
    pub text: String,
    pub covered: usize,
    pub input_tokens: u32,
    pub output_tokens: u32,
    /// The model that wrote it.
    pub model: String,
}

/// Summarise all of `messages` for a session whose model has `context_window`.
#[cfg(feature = "llm-compaction")]
pub(super) async fn write(
    messages: &[Value],
    config: &CompactionConfig,
    provider: &dyn LlmProvider,
    context_window: u32,
    max_tool_result_bytes: usize,
) -> Result<Summary, CompactionRunError> {
    let budget = crate::types::SummaryBudget::for_context_window(Some(context_window));
    let written =
        super::summarize::summarize(messages, config, provider, budget, max_tool_result_bytes)
            .await?;
    Ok(Summary {
        text: written.text,
        covered: messages.len(),
        input_tokens: written.input_tokens,
        output_tokens: written.output_tokens,
        model: written.model,
    })
}

/// Replace what `summary` covers, except the first messages and the recent
/// ones. Messages after the snapshot stay word for word.
pub(super) fn switch(
    history: &[Value],
    config: &CompactionConfig,
    context_window: u32,
    summary: &Summary,
) -> Result<CompactionOutcome, CompactionRunError> {
    let total = history.len();
    let covered = summary.covered.min(total);
    let HeadTailBounds {
        head_end,
        tail_start,
        protect_tail_min,
        ..
    } = compute_boundaries(history, config, context_window);
    let budget = tail_budget(config, context_window);
    let (head_end, tail_start) = if head_end < tail_start {
        (head_end, tail_start)
    } else {
        (0, last_exchange(history, budget).unwrap_or(total))
    };
    let tail_start = tail_start.min(covered);

    let mut head_tokens = 0;
    let mut kept: Vec<Value> = history[..head_end.min(tail_start)]
        .iter()
        .take_while(|message| {
            head_tokens += message_tokens(message);
            head_tokens <= budget
        })
        .filter(|message| !is_compaction_message(message))
        .cloned()
        .collect();
    kept.push(build_summary_message(&summary.text));
    kept.extend(
        history[tail_start..covered]
            .iter()
            .filter(|message| !is_compaction_message(message))
            .cloned(),
    );
    let settled = kept.len();
    kept.extend_from_slice(&history[covered..]);
    let prunable = kept.len().saturating_sub(protect_tail_min * 3).min(settled);
    prune_tool_results_before(&mut kept, prunable, config.tool_prune_char_threshold);
    let kept = sanitize_settled(kept)?;

    info!(
        input_messages = total,
        output_messages = kept.len(),
        covered,
        tail = total - tail_start,
        summary_chars = summary.text.len(),
        input_tokens = summary.input_tokens,
        output_tokens = summary.output_tokens,
        model = %summary.model,
        "chat.compact: structured"
    );
    Ok(CompactionOutcome {
        history: kept,
        effective_mode: CompactionMode::Structured,
        input_tokens: summary.input_tokens,
        output_tokens: summary.output_tokens,
        summary_model: Some(summary.model.clone()),
        fallback_reason: None,
    })
}

/// Where the last user message starts, when it and its reply fit `budget`.
fn last_exchange(history: &[Value], budget: u64) -> Option<usize> {
    let start = history.iter().rposition(|message| {
        message.get("role").and_then(Value::as_str) == Some("user")
            && !is_compaction_message(message)
    })?;
    let tokens: u64 = history[start..].iter().map(message_tokens).sum();
    (tokens <= budget).then_some(start)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    const WINDOW: u32 = 150;

    fn user(text: &str) -> Value {
        json!({"role": "user", "content": text})
    }

    fn assistant(text: &str) -> Value {
        json!({"role": "assistant", "content": text})
    }

    fn call(id: &str) -> Value {
        json!({"role": "assistant", "content": "", "tool_calls": [{
            "id": id, "type": "function", "function": {"name": "exec", "arguments": "{}"}
        }]})
    }

    fn result(id: &str, content: &str) -> Value {
        json!({"role": "tool", "tool_call_id": id, "content": content})
    }

    fn turns(count: usize) -> Vec<Value> {
        (0..count)
            .flat_map(|turn| {
                [
                    user(&format!("user {turn}")),
                    assistant(&format!("assistant {turn}")),
                ]
            })
            .collect()
    }

    fn config() -> CompactionConfig {
        CompactionConfig {
            protect_head: 2,
            protect_tail_min: 2,
            ..Default::default()
        }
    }

    fn summary(covered: usize) -> Summary {
        Summary {
            text: "notes".into(),
            covered,
            input_tokens: 10,
            output_tokens: 5,
            model: "test::writer".into(),
        }
    }

    fn texts(history: &[Value]) -> Vec<&str> {
        history
            .iter()
            .map(|message| message["content"].as_str().unwrap_or_default())
            .collect()
    }

    #[test]
    fn the_summary_sits_between_the_first_and_the_recent_messages() {
        let outcome = switch(&turns(5), &config(), WINDOW, &summary(10)).unwrap();
        assert_eq!(outcome.effective_mode, CompactionMode::Structured);
        assert_eq!(outcome.total_tokens(), 15);
        assert_eq!(outcome.summary_model.as_deref(), Some("test::writer"));
        assert_eq!(texts(&outcome.history), [
            "user 0",
            "assistant 0",
            "[Conversation Summary]\n\nnotes",
            "user 4",
            "assistant 4",
        ]);
    }

    #[test]
    fn messages_after_the_snapshot_stay_word_for_word() {
        let mut history = turns(5);
        let long = "x".repeat(2_000);
        history.extend([
            user("later"),
            call("c"),
            result("c", &long),
            assistant("done"),
        ]);
        let outcome = switch(&history, &config(), WINDOW, &summary(10)).unwrap();
        assert!(outcome.history.ends_with(&history[10..]));
    }

    #[test]
    fn a_call_still_waiting_for_its_result_gets_no_stub() {
        let mut history = turns(5);
        history.push(call("running"));
        let outcome = switch(&history, &config(), WINDOW, &summary(10)).unwrap();
        assert_eq!(outcome.history.last(), Some(&call("running")));
    }

    #[test]
    fn a_result_whose_call_is_summarised_goes_with_it() {
        let mut history = turns(4);
        history.extend([call("c"), result("c", "out"), assistant("end"), user("u")]);
        let outcome = switch(&history, &config(), WINDOW, &summary(history.len())).unwrap();
        let calls = outcome
            .history
            .iter()
            .filter(|m| m["tool_calls"].is_array());
        let results = outcome.history.iter().filter(|m| m["role"] == "tool");
        assert_eq!(calls.count(), results.count());
    }

    #[test]
    fn a_new_summary_replaces_the_old_one_and_the_old_state() {
        let mut history = vec![
            user("first"),
            user("[Conversation Summary]\n\nold"),
            user("[Session state]\n\nplan"),
        ];
        history.extend(turns(4));
        let outcome = switch(&history, &config(), WINDOW, &summary(history.len())).unwrap();
        let summaries: Vec<&str> = texts(&outcome.history)
            .into_iter()
            .filter(|text| text.starts_with('['))
            .collect();
        assert_eq!(summaries, ["[Conversation Summary]\n\nnotes"]);
        assert_eq!(outcome.history[0], user("first"));
    }

    #[test]
    fn a_short_session_keeps_only_its_last_exchange() {
        let history = turns(3);
        let defaults = CompactionConfig::default();
        let outcome = switch(&history, &defaults, 200_000, &summary(6)).unwrap();
        assert_eq!(texts(&outcome.history), [
            "[Conversation Summary]\n\nnotes",
            "user 2",
            "assistant 2",
        ]);
    }

    #[test]
    fn huge_messages_under_the_message_floor_still_shrink() {
        let history: Vec<Value> = (0..22)
            .map(|index| user(&format!("{index} {}", "x".repeat(40_000))))
            .collect();
        let before: u64 = history.iter().map(message_tokens).sum();
        let outcome = switch(
            &history,
            &CompactionConfig::default(),
            200_000,
            &summary(history.len()),
        )
        .unwrap();
        let after: u64 = outcome.history.iter().map(message_tokens).sum();
        assert!(after < before * 3 / 5, "{after} of {before}");
    }
}
