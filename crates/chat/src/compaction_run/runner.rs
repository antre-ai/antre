//! Compaction dispatcher and shared types.
//!
//! Contains [`CompactionRunError`], [`CompactionOutcome`],
//! [`run_compaction`], and related helpers.

use {
    antre_agents::model::LlmProvider,
    antre_config::{CompactionConfig, CompactionMode},
    serde_json::Value,
    thiserror::Error,
};

#[cfg(feature = "llm-compaction")]
use super::llm_replace;
use super::{
    deterministic, recency_preserving,
    shared::half_trigger,
    structured::{self, Summary},
};

/// Errors surfaced by [`run_compaction`].
///
/// Several variants are gated on the `llm-compaction` cargo feature;
/// when the feature is off the LLM-backed strategies aren't compiled in,
/// so their dedicated error variants become dead code.
#[derive(Debug, Error)]
pub(crate) enum CompactionRunError {
    /// History was empty — nothing to compact.
    #[error("nothing to compact")]
    EmptyHistory,
    /// The strategy produced no summary text.
    #[error("compact produced empty summary")]
    EmptySummary,
    /// A mode that requires a provider was selected but none was passed.
    #[cfg(feature = "llm-compaction")]
    #[error("compaction mode '{mode}' requires a provider to be available for the session")]
    ProviderRequired { mode: &'static str },
    /// The user selected a mode that requires a cargo feature that isn't enabled.
    #[cfg(not(feature = "llm-compaction"))]
    #[error("compaction mode '{mode}' requires the 'llm-compaction' cargo feature to be enabled")]
    FeatureDisabled { mode: &'static str },
    /// The LLM streaming summary call failed.
    #[cfg(feature = "llm-compaction")]
    #[error("compact summarization failed: {0}")]
    LlmFailed(String),
    /// The model refused its input as over its context window.
    #[cfg(feature = "llm-compaction")]
    #[error("compact summarization failed: {0}")]
    InputTooLong(String),
    /// `recency_preserving` couldn't make meaningful progress: the history
    /// is already smaller than `protect_head + protect_tail_min + 1`, and
    /// there was no bulky tool-result content to prune. The caller should
    /// fall back to a different mode (e.g. `deterministic`) rather than
    /// loop.
    #[error(
        "history has {messages} messages — too small for recency_preserving with \
         protect_head={head} and protect_tail_min={tail}; no tool-result pruning \
         was possible either. Try chat.compaction.mode = \"deterministic\" for \
         tiny sessions."
    )]
    TooSmallToCompact {
        messages: usize,
        head: usize,
        tail: usize,
    },
}

/// Outcome of a successful compaction run.
///
/// Surfaces the effective mode and any token usage so callers can
/// broadcast human-readable metadata to the chat UI ("Compacted via
/// Structured mode, used 1,234 tokens"). `effective_mode` may differ
/// from the user-selected `config.mode` when the `Structured` strategy
/// falls back to `RecencyPreserving` on LLM failure.
#[derive(Debug, Clone)]
pub(crate) struct CompactionOutcome {
    /// Replacement history to write back to the session store.
    pub history: Vec<Value>,
    /// The strategy that actually ran (post-fallback).
    pub effective_mode: CompactionMode,
    /// Input tokens consumed by the summary LLM call, if any. Zero for
    /// the no-LLM strategies and for LLM strategies that fell back.
    pub input_tokens: u32,
    /// Output tokens produced by the summary LLM call, if any. Zero for
    /// the no-LLM strategies and for LLM strategies that fell back.
    pub output_tokens: u32,
    /// The model that wrote the summary, for the strategies that call one.
    pub summary_model: Option<String>,
    /// Why the requested LLM strategy fell back to a local one, shown to the
    /// user so a failing summary model is not silent.
    pub fallback_reason: Option<String>,
}

impl CompactionOutcome {
    #[must_use]
    pub(crate) fn with_fallback_reason(mut self, reason: impl Into<String>) -> Self {
        self.fallback_reason = Some(reason.into());
        self
    }

    /// Total tokens consumed by the compaction call (sum of input + output).
    #[must_use]
    pub(crate) fn total_tokens(&self) -> u32 {
        self.input_tokens.saturating_add(self.output_tokens)
    }

    /// Build a JSON metadata fragment suitable for splicing into a
    /// broadcast event payload alongside `state` / `phase`.
    ///
    /// When `include_settings_hint` is true, the [`SETTINGS_HINT`]
    /// text is added under `settingsHint` so UI consumers don't have to
    /// know the wording themselves. Callers pass
    /// `config.show_settings_hint` here to honour the user's preference
    /// for hiding the repetitive footer.
    #[must_use]
    pub(crate) fn broadcast_metadata(&self, include_settings_hint: bool) -> Value {
        let mut fragment = serde_json::json!({
            "mode": compaction_mode_key(self.effective_mode),
            "compactionInputTokens": self.input_tokens,
            "compactionOutputTokens": self.output_tokens,
            "compactionTotalTokens": self.total_tokens(),
        });
        if let (Some(model), Some(obj)) = (&self.summary_model, fragment.as_object_mut()) {
            obj.insert("summaryModel".to_string(), Value::String(model.clone()));
        }
        if let (Some(reason), Some(obj)) = (&self.fallback_reason, fragment.as_object_mut()) {
            obj.insert("fallbackReason".to_string(), Value::String(reason.clone()));
        }
        if include_settings_hint && let Some(obj) = fragment.as_object_mut() {
            obj.insert(
                "settingsHint".to_string(),
                Value::String(SETTINGS_HINT.to_string()),
            );
        }
        fragment
    }
}

/// Short, UI-friendly snake_case name for a compaction mode. Matches the
/// config-file serialisation so consumers can display the exact value a
/// user would paste into `chat.compaction.mode`.
#[must_use]
pub(crate) fn compaction_mode_key(mode: CompactionMode) -> &'static str {
    match mode {
        CompactionMode::Deterministic => "deterministic",
        CompactionMode::RecencyPreserving => "recency_preserving",
        CompactionMode::Structured => "structured",
        CompactionMode::LlmReplace => "llm_replace",
    }
}

/// Human-readable hint pointing users at the configuration surface so
/// they can change the compaction strategy.
///
/// Kept as a single constant so UI, broadcast events, and any future
/// doc links share the same wording. The reference to
/// `chat.compaction.mode` matches the TOML key so users can paste it
/// straight into `antre.toml`.
pub(crate) const SETTINGS_HINT: &str = "For another strategy, go to Settings › Memory, \
     or change chat.compaction.mode in antre.toml. The four modes are compared at \
     https://antre-ai.github.io/docs/compaction";

/// The provider window capped at `chat.compaction.max_context_tokens`, so the
/// kept tail fits under the ceiling that triggered compaction.
fn capped_window(config: &CompactionConfig, context_window: u32) -> u32 {
    u32::try_from(config.capped_window(u64::from(context_window))).unwrap_or(u32::MAX)
}

/// Tokens that may follow a prepared summary word for word.
#[must_use]
pub(crate) fn verbatim_limit(config: &CompactionConfig, context_window: u32) -> u64 {
    half_trigger(config, capped_window(config, context_window))
}

/// Write the summary `structured` switches to, covering all of `messages`.
/// `context_window` is the session model's, which the result must fit; the
/// summary model may be another one.
pub(crate) async fn write_summary(
    messages: &[Value],
    config: &CompactionConfig,
    provider: Option<&dyn LlmProvider>,
    context_window: u32,
    max_tool_result_bytes: usize,
) -> Result<Summary, CompactionRunError> {
    if messages.is_empty() {
        return Err(CompactionRunError::EmptyHistory);
    }
    #[cfg(feature = "llm-compaction")]
    {
        let provider =
            provider.ok_or(CompactionRunError::ProviderRequired { mode: "structured" })?;
        let window = capped_window(config, context_window);
        structured::write(messages, config, provider, window, max_tool_result_bytes).await
    }
    #[cfg(not(feature = "llm-compaction"))]
    {
        let _ = (config, provider, context_window, max_tool_result_bytes);
        Err(CompactionRunError::FeatureDisabled { mode: "structured" })
    }
}

/// Switch `history` to `summary`. Without one, compact without a model and
/// keep the error as the reason, so a session over its trigger always shrinks.
pub(crate) fn switch_to_summary(
    history: &[Value],
    config: &CompactionConfig,
    context_window: u32,
    summary: Result<&Summary, String>,
) -> Result<CompactionOutcome, CompactionRunError> {
    if history.is_empty() {
        return Err(CompactionRunError::EmptyHistory);
    }
    let window = capped_window(config, context_window);
    let reason = match summary {
        Ok(summary) => return structured::switch(history, config, window, summary),
        Err(reason) => reason,
    };
    tracing::warn!(%reason, "chat.compact: no model summary, compacting without a model");
    match recency_preserving::run(history, config, window) {
        Err(CompactionRunError::TooSmallToCompact { .. }) => deterministic::run(history),
        result => result,
    }
    .map(|outcome| outcome.with_fallback_reason(reason))
}

/// Ways to keep less of `history` when the mode left too much, gentlest first.
/// None of them calls a model.
pub(crate) fn harder(
    history: &[Value],
    config: &CompactionConfig,
    context_window: u32,
    summary: Option<&Summary>,
) -> Vec<CompactionOutcome> {
    let tight = CompactionConfig {
        protect_head: 0,
        protect_tail_min: 0,
        tail_budget_ratio: 0.05,
        tool_prune_char_threshold: config.tool_prune_char_threshold.min(200),
        ..config.clone()
    };
    let window = capped_window(config, context_window);
    let same_summary =
        summary.and_then(|summary| structured::switch(history, &tight, window, summary).ok());
    same_summary
        .into_iter()
        .chain(deterministic::run(history).ok())
        .collect()
}

/// Run the strategy `config` selects. `llm_replace` falls back to
/// `deterministic` when its call fails; `structured` falls back as
/// [`switch_to_summary`] does. Both say why in `fallback_reason`.
///
/// `provider` only matters to the modes that call a model, and to size the
/// tail of `recency_preserving`.
pub(crate) async fn run_compaction(
    history: &[Value],
    config: &CompactionConfig,
    provider: Option<&dyn LlmProvider>,
    context_window: u32,
    max_tool_result_bytes: usize,
) -> Result<CompactionOutcome, CompactionRunError> {
    if history.is_empty() {
        return Err(CompactionRunError::EmptyHistory);
    }
    match config.mode {
        CompactionMode::Deterministic => deterministic::run(history),
        CompactionMode::RecencyPreserving => {
            recency_preserving::run(history, config, capped_window(config, context_window))
        },
        CompactionMode::Structured => {
            let summary = write_summary(
                history,
                config,
                provider,
                context_window,
                max_tool_result_bytes,
            )
            .await;
            switch_to_summary(
                history,
                config,
                context_window,
                summary.as_ref().map_err(ToString::to_string),
            )
        },
        CompactionMode::LlmReplace => {
            let window = capped_window(config, context_window);
            match replace_with_summary(history, config, provider, window, max_tool_result_bytes)
                .await
            {
                Ok(outcome) => Ok(outcome),
                Err(error) => {
                    tracing::warn!(
                        %error,
                        "chat.compact: llm_replace failed, compacting deterministically"
                    );
                    deterministic::run(history)
                        .map(|outcome| outcome.with_fallback_reason(error.to_string()))
                },
            }
        },
    }
}

async fn replace_with_summary(
    history: &[Value],
    config: &CompactionConfig,
    provider: Option<&dyn LlmProvider>,
    context_window: u32,
    max_tool_result_bytes: usize,
) -> Result<CompactionOutcome, CompactionRunError> {
    #[cfg(feature = "llm-compaction")]
    {
        let provider = provider.ok_or(CompactionRunError::ProviderRequired {
            mode: "llm_replace",
        })?;
        llm_replace::run(
            history,
            config,
            provider,
            context_window,
            max_tool_result_bytes,
        )
        .await
    }
    #[cfg(not(feature = "llm-compaction"))]
    {
        let _ = (
            history,
            config,
            provider,
            context_window,
            max_tool_result_bytes,
        );
        Err(CompactionRunError::FeatureDisabled {
            mode: "llm_replace",
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    /// Minimal fixture used by the feature-off tests that exercise the
    /// dispatcher's `FeatureDisabled` branches without going through a
    /// strategy implementation.
    #[cfg(not(feature = "llm-compaction"))]
    fn sample_history() -> Vec<Value> {
        vec![
            json!({"role": "user", "content": "hello"}),
            json!({"role": "assistant", "content": "hi there"}),
        ]
    }

    // ── Dispatcher ────────────────────────────────────────────────────

    #[tokio::test]
    async fn empty_history_returns_empty_history_error() {
        let config = CompactionConfig::default();
        let err = run_compaction(&[], &config, None, 200_000, 50_000)
            .await
            .unwrap_err();
        assert!(matches!(err, CompactionRunError::EmptyHistory));
    }

    #[cfg(not(feature = "llm-compaction"))]
    #[tokio::test]
    async fn model_modes_still_compact_when_the_feature_is_off() {
        for mode in [CompactionMode::LlmReplace, CompactionMode::Structured] {
            let config = CompactionConfig {
                mode,
                ..Default::default()
            };
            let outcome = run_compaction(&sample_history(), &config, None, 200_000, 50_000)
                .await
                .unwrap();
            assert!(outcome.fallback_reason.unwrap().contains("llm-compaction"));
        }
    }

    #[test]
    fn harder_ways_keep_less_and_reuse_the_summary() {
        let history: Vec<Value> = (0..30)
            .map(|index| json!({"role": "user", "content": format!("{index} {}", "x".repeat(8_000))}))
            .collect();
        let config = CompactionConfig::default();
        let summary = Summary {
            text: "notes".into(),
            covered: history.len(),
            input_tokens: 0,
            output_tokens: 0,
            model: "test::writer".into(),
        };
        let size = |outcome: &CompactionOutcome| -> u64 {
            outcome
                .history
                .iter()
                .map(crate::compaction_run::message_tokens)
                .sum()
        };
        let usual = switch_to_summary(&history, &config, 100_000, Ok(&summary)).unwrap();
        let harder = harder(&history, &config, 100_000, Some(&summary));
        assert_eq!(harder.len(), 2);
        assert!(size(&harder[0]) < size(&usual) / 2);
        assert_eq!(harder[0].summary_model.as_deref(), Some("test::writer"));
        assert_eq!(harder[1].effective_mode, CompactionMode::Deterministic);
        assert_eq!(harder[1].history.len(), 1);
    }

    // ── CompactionOutcome broadcast metadata ──────────────────────────

    #[test]
    fn broadcast_metadata_exposes_mode_and_tokens() {
        let outcome = CompactionOutcome {
            history: vec![json!({"role": "user", "content": "ok"})],
            effective_mode: CompactionMode::Structured,
            input_tokens: 1_234,
            output_tokens: 567,
            summary_model: Some("anthropic::claude-haiku-5-5".into()),
            fallback_reason: None,
        };
        let meta = outcome.broadcast_metadata(true);
        assert_eq!(meta["mode"], "structured");
        assert_eq!(meta["compactionInputTokens"], 1_234);
        assert_eq!(meta["compactionOutputTokens"], 567);
        assert_eq!(meta["compactionTotalTokens"], 1_801);
        assert_eq!(meta["summaryModel"], "anthropic::claude-haiku-5-5");
        assert!(
            !meta["settingsHint"]
                .as_str()
                .expect("settingsHint is string")
                .is_empty()
        );
    }

    #[test]
    fn broadcast_metadata_omits_settings_hint_when_disabled() {
        let outcome = CompactionOutcome {
            history: vec![json!({"role": "user", "content": "ok"})],
            effective_mode: CompactionMode::Deterministic,
            input_tokens: 0,
            output_tokens: 0,
            summary_model: None,
            fallback_reason: None,
        };
        let meta = outcome.broadcast_metadata(false);
        assert_eq!(meta["mode"], "deterministic");
        assert_eq!(meta["compactionTotalTokens"], 0);
        assert!(meta.get("summaryModel").is_none());
        assert!(
            meta.get("settingsHint").is_none(),
            "settingsHint must be absent when include_settings_hint=false, got: {meta}"
        );
    }

    #[test]
    fn compaction_mode_key_matches_toml_serialization() {
        // The keys must match exactly what users would paste into
        // `chat.compaction.mode` in antre.toml, so UI consumers can
        // display them and offer a "copy to clipboard" action.
        assert_eq!(
            compaction_mode_key(CompactionMode::Deterministic),
            "deterministic"
        );
        assert_eq!(
            compaction_mode_key(CompactionMode::RecencyPreserving),
            "recency_preserving"
        );
        assert_eq!(
            compaction_mode_key(CompactionMode::Structured),
            "structured"
        );
        assert_eq!(
            compaction_mode_key(CompactionMode::LlmReplace),
            "llm_replace"
        );
    }

    #[cfg(feature = "llm-compaction")]
    fn long_history() -> Vec<Value> {
        (0..30)
            .flat_map(|turn| {
                [
                    json!({"role": "user", "content": format!("question {turn} {}", "x".repeat(200))}),
                    json!({"role": "assistant", "content": format!("answer {turn} {}", "y".repeat(200))}),
                ]
            })
            .collect()
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn failing_llm_replace_compacts_deterministically_and_says_why() {
        let config = CompactionConfig {
            mode: CompactionMode::LlmReplace,
            ..Default::default()
        };
        let provider = super::super::test_support::StubProvider::new_error(
            "429 Too Many Requests: insufficient balance",
        );
        let outcome = run_compaction(&long_history(), &config, Some(&provider), 150, 50_000)
            .await
            .unwrap();
        assert_eq!(outcome.effective_mode, CompactionMode::Deterministic);
        assert!(outcome.history.len() < 60);
        let reason = outcome.fallback_reason.as_deref().unwrap();
        assert!(reason.contains("insufficient balance"), "{reason}");
        assert_eq!(
            outcome.broadcast_metadata(false)["fallbackReason"],
            json!(reason)
        );
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn model_modes_without_a_provider_still_compact() {
        for (mode, effective) in [
            (CompactionMode::LlmReplace, CompactionMode::Deterministic),
            (
                CompactionMode::Structured,
                CompactionMode::RecencyPreserving,
            ),
        ] {
            let config = CompactionConfig {
                mode,
                ..Default::default()
            };
            let outcome = run_compaction(&long_history(), &config, None, 1_000, 50_000)
                .await
                .unwrap();
            assert_eq!(outcome.effective_mode, effective);
            let reason = outcome.fallback_reason.unwrap();
            assert!(reason.contains("requires a provider"), "{reason}");
        }
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn a_failing_or_empty_structured_summary_keeps_the_tail_and_says_why() {
        use super::super::test_support::StubProvider;
        for (provider, expected) in [
            (StubProvider::new_error("provider down"), "provider down"),
            (StubProvider::new_empty_summary(), "empty summary"),
        ] {
            let history = long_history();
            let config = CompactionConfig::default();
            let outcome = run_compaction(&history, &config, Some(&provider), 1_000, 50_000)
                .await
                .unwrap();
            assert_eq!(outcome.effective_mode, CompactionMode::RecencyPreserving);
            assert_eq!(outcome.history.last(), history.last());
            let reason = outcome.fallback_reason.unwrap();
            assert!(reason.contains(expected), "{reason}");
        }
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn a_tiny_session_compacts_even_without_a_summary() {
        let history = &long_history()[..4];
        let config = CompactionConfig::default();
        let outcome = run_compaction(history, &config, None, 200_000, 50_000)
            .await
            .unwrap();
        assert_eq!(outcome.effective_mode, CompactionMode::Deterministic);
        assert!(outcome.fallback_reason.is_some());
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn a_second_compaction_updates_the_first_summary() {
        const NEEDLE: &str = "previous-compaction-needle-a1b2c3";
        let mut history = vec![json!({
            "role": "user",
            "content": format!("[Conversation Summary]\n\n{NEEDLE}"),
        })];
        history.extend(long_history());
        let provider =
            super::super::test_support::StubProvider::new_ok("updated").with_needle(NEEDLE);
        let config = CompactionConfig::default();
        let outcome = run_compaction(&history, &config, Some(&provider), 1_000, 50_000)
            .await
            .unwrap();
        assert!(provider.saw_needle());
        assert_eq!(
            antre_sessions::compaction::summary_body(&outcome.history),
            Some("updated")
        );
        assert!(!outcome.history.contains(&history[0]));
    }

    #[cfg(feature = "llm-compaction")]
    #[tokio::test]
    async fn the_summary_sees_tool_output_the_kept_messages_lose() {
        const NEEDLE: &str = "needle-after-prune-threshold";
        let mut history = vec![
            json!({"role": "user", "content": "inspect"}),
            json!({"role": "assistant", "content": null, "tool_calls": [{
                "id": "call_1", "function": {"name": "exec", "arguments": "{}"}
            }]}),
            json!({
                "role": "tool_result", "tool_call_id": "call_1", "tool_name": "exec",
                "success": true, "result": format!("{}{NEEDLE}", "x".repeat(240)),
            }),
        ];
        history.extend(long_history());
        let mut provider =
            super::super::test_support::StubProvider::new_ok("notes").with_needle(NEEDLE);
        provider.context_window = 20_000;
        let config = CompactionConfig {
            tool_prune_char_threshold: 20,
            ..Default::default()
        };
        run_compaction(&history, &config, Some(&provider), 20_000, 1_024)
            .await
            .unwrap();
        assert!(provider.saw_needle());
    }
}
