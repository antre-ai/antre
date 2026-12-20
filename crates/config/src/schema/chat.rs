use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::ReasoningEffort;

/// Chat configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ChatConfig {
    /// Default reasoning effort for model-less and new main sessions.
    /// Omission preserves Off; an explicit session Off or level takes precedence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_default: Option<ReasoningEffort>,
    /// Automatically generate a session title after the first exchange.
    #[serde(default = "default_auto_title")]
    pub auto_title: bool,
    /// How to handle messages that arrive while an agent run is active.
    #[serde(default = "default_message_queue_mode")]
    pub message_queue_mode: MessageQueueMode,
    /// How `MEMORY.md` is loaded into the prompt for an ongoing session.
    #[serde(default = "default_prompt_memory_mode")]
    pub prompt_memory_mode: PromptMemoryMode,
    /// Maximum characters from each workspace prompt file (`AGENTS.md`, `TOOLS.md`).
    #[serde(default = "default_workspace_file_max_chars")]
    pub workspace_file_max_chars: usize,
    /// Command run before each turn to generate additional prompt context.
    ///
    /// Stdout is appended to project context for normal Antre chat runs and
    /// external-agent context snapshots. Failures are logged and ignored.
    #[serde(default)]
    pub context_command: Option<String>,
    /// Preferred model IDs to show first in selectors (full or raw model IDs).
    pub priority_models: Vec<String>,
    /// Legacy model allowlist. Kept for backward compatibility.
    /// Model visibility is provider-driven (`providers.<name>.models` +
    /// live discovery), so this field is currently ignored.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allowed_models: Vec<String>,
    /// Compaction strategy and tuning knobs. See [`CompactionConfig`].
    #[serde(default)]
    pub compaction: CompactionConfig,
    /// Waiting for a provider quota to reset. See [`QuotaWaitConfig`].
    #[serde(default)]
    pub quota_wait: QuotaWaitConfig,
    /// Outbound reply delivery: retries and retention. See [`DeliveryConfig`].
    #[serde(default)]
    pub delivery: DeliveryConfig,
}

/// When every provider of a run fails and one hit a rate limit or quota, the
/// run waits and resumes on its own instead of failing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaWaitConfig {
    pub enabled: bool,
    /// Longest wait accepted; a later reset fails the run with the reset
    /// time in the error instead. Also how long an unknown reset is probed.
    pub max_wait_hours: f64,
}

impl Default for QuotaWaitConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_wait_hours: 6.0,
        }
    }
}

/// Replies sent to channels go through a persisted outbox: a failed send is
/// retried with exponential backoff, and a reply that still cannot be sent
/// is reported instead of dropped.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeliveryConfig {
    /// Send attempts before a delivery is marked failed.
    pub max_attempts: u32,
    /// Delay before the first retry; each retry doubles it.
    pub initial_retry_secs: u64,
    /// Upper bound of the retry delay.
    pub max_retry_secs: u64,
    /// Longest a single send may take before it counts as failed.
    pub attempt_timeout_secs: u64,
    /// Days delivered and failed records are kept.
    pub retention_days: u32,
    /// Start a turn in which the parent agent reports a background
    /// sub-agent's result, when it did not read it with `spawn_result`.
    pub announce_background_tasks: bool,
    /// Messages that waited behind a run older than this when Antre
    /// restarted are not answered; their sender is told to send them again.
    pub queued_turn_max_age_secs: u64,
}

impl Default for DeliveryConfig {
    fn default() -> Self {
        Self {
            max_attempts: 8,
            initial_retry_secs: 2,
            max_retry_secs: 600,
            attempt_timeout_secs: 30,
            retention_days: 7,
            announce_background_tasks: true,
            queued_turn_max_age_secs: 3600,
        }
    }
}

fn default_auto_title() -> bool {
    true
}

fn default_message_queue_mode() -> MessageQueueMode {
    MessageQueueMode::Followup
}

fn default_prompt_memory_mode() -> PromptMemoryMode {
    PromptMemoryMode::LiveReload
}

fn default_workspace_file_max_chars() -> usize {
    32_000
}

impl Default for ChatConfig {
    fn default() -> Self {
        Self {
            reasoning_default: None,
            auto_title: default_auto_title(),
            message_queue_mode: default_message_queue_mode(),
            prompt_memory_mode: default_prompt_memory_mode(),
            workspace_file_max_chars: default_workspace_file_max_chars(),
            context_command: None,
            priority_models: Vec::new(),
            allowed_models: Vec::new(),
            compaction: CompactionConfig::default(),
            quota_wait: QuotaWaitConfig::default(),
            delivery: DeliveryConfig::default(),
        }
    }
}

// ── Compaction ────────────────────────────────────────────────────────────

/// Strategy used to shrink a chat session when its context window fills up.
///
/// Each mode trades fidelity against cost. The default is [`CompactionMode::Structured`],
/// which compacts without a model when none answers. See
/// [`docs/src/compaction.md`](../../../docs/src/compaction.md) for a full comparison.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompactionMode {
    /// Replace the entire history with a single extracted summary message.
    ///
    /// Zero LLM calls, zero network I/O, deterministic output. Summarises by
    /// inspecting message structure directly: message counts, tool names,
    /// file-path mentions, recent user requests, keyword-matched pending
    /// work, and a head-3 + tail-5 timeline.
    ///
    /// **Best for:** short chat-bot channels, offline builds, cost-sensitive
    /// deployments, and as a reliable fallback when an LLM isn't available.
    ///
    /// **Weaknesses:** loses reasoning chains, drops middle history entirely,
    /// keyword heuristics miss nuance, recency of tail context is not preserved
    /// verbatim for the retry.
    Deterministic,

    /// Head + middle-prune + tail, with no LLM calls.
    ///
    /// Keeps the first `protect_head` messages verbatim (system prompt +
    /// first exchange), keeps a token-budget tail (default: 20 % of the
    /// context-window threshold) verbatim, and collapses the middle into a
    /// single marker message. Any bulky tool-result content that survives
    /// in the retained slice is replaced with a placeholder. After splicing,
    /// orphaned tool_use / tool_result pairs are repaired so strict
    /// providers accept the retry.
    ///
    /// **Best for:** most agentic coding sessions where recency matters
    /// more than middle history and you want zero token cost.
    ///
    /// **Weaknesses:** cannot merge redundant discussions or preserve
    /// reasoning from the collapsed middle region.
    RecencyPreserving,

    /// A model-written summary in fixed sections, between the first
    /// messages and the recent ones, both kept verbatim.
    ///
    /// The summary is written in the background before the session reaches
    /// its trigger, so the switch is immediate. Later compactions update the
    /// previous summary instead of summarising it again.
    ///
    /// Without a provider, or when the summary call fails, falls back to
    /// [`CompactionMode::RecencyPreserving`] and reports why.
    ///
    /// **Best for:** long agentic coding sessions where losing decisions
    /// and rationale would be expensive, and token budget for a single
    /// summary call is acceptable.
    ///
    /// **Weaknesses:** costs a summary LLM call per compaction; quality
    /// depends on the summary model's instruction-following.
    #[default]
    Structured,

    /// Replace the entire history with a single LLM-generated summary.
    ///
    /// This is the pre-PR-#653 behaviour: stream a plain-text summary of
    /// the conversation from the session's provider, then replace the
    /// history with a single user message containing that summary. No
    /// head/tail preservation.
    ///
    /// **Best for:** maximum token reduction when the session's provider
    /// is cheap and the tail isn't worth preserving (e.g. pure Q&A chat).
    ///
    /// **Weaknesses:** loses recent turns verbatim, lower fidelity than
    /// [`CompactionMode::Structured`] for the same cost.
    LlmReplace,
}

/// Tunable knobs for compaction. Lives under `chat.compaction`.
///
/// Field interpretation depends on the selected [`CompactionMode`]:
/// [`CompactionMode::Deterministic`] only looks at `mode`; the LLM and
/// recency-preserving modes use the full set.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CompactionConfig {
    /// Which compaction strategy to use. Default: `structured`.
    #[serde(default)]
    pub mode: CompactionMode,

    /// Fraction of the session model's context window at which automatic
    /// compaction fires in `send()`. Also used as the first multiplier for
    /// the verbatim tail budget in `recency_preserving` / `structured`
    /// modes: `tail_tokens = threshold_percent × tail_budget_ratio ×
    /// context_window`.
    ///
    /// Ignored for manual `chat.compact` RPC calls (those always compact
    /// whatever's there).
    ///
    /// The clamp range is `0.1` – `0.95`; out-of-range values log a
    /// validation warning and fall back to the default. Default: `0.95`
    /// to match the pre-PR-#653 hardcoded auto-compact trigger so
    /// upgrades are behaviour-neutral. Users who want earlier
    /// compaction (at the cost of more frequent LLM calls in
    /// `structured` / `llm_replace` modes) should lower this explicitly.
    #[serde(default = "default_compaction_threshold")]
    pub threshold_percent: f32,

    /// Context size, in tokens, at which automatic compaction fires even
    /// when the model's window is larger, so 1M-token models do not run to
    /// 1M by default. The lower of this and `threshold_percent` of the
    /// window wins. `0` removes the ceiling. Default: `400000`.
    #[serde(default = "default_compaction_max_context_tokens")]
    pub max_context_tokens: u64,

    /// `max_context_tokens` of some models, by normalized model ID as in
    /// `[models.<id>]`. `/autocompact <size>` writes the entry of the
    /// session's model, `/autocompact auto` removes it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub max_context_tokens_by_model: BTreeMap<String, u64>,

    /// Compact a conversation nobody has used for this many minutes, when it
    /// holds `idle_min_tokens` or more. `0` (default) never does.
    #[serde(default)]
    pub idle_minutes: u32,

    /// Context size from which an idle conversation is compacted; never less
    /// than 100,000. Default: `200000`.
    #[serde(default = "default_compaction_idle_min_tokens")]
    pub idle_min_tokens: u64,

    /// What summaries must keep ("the API decisions and failing test
    /// names"), given to the summary model. A run's `/compact` text and an
    /// agent's `compaction_instructions` take precedence. With
    /// instructions, `deterministic` and `recency_preserving` sessions are
    /// summarized by a model (`structured`) for that run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,

    /// Number of head messages preserved verbatim by recency-preserving and
    /// structured modes (system prompt + first exchange). Default: `3`.
    #[serde(default = "default_compaction_protect_head")]
    pub protect_head: u32,

    /// Minimum number of tail messages preserved verbatim as a floor under
    /// the token-budget cut, as long as they fit in half the trigger.
    /// Default: `20`.
    #[serde(default = "default_compaction_protect_tail_min")]
    pub protect_tail_min: u32,

    /// Size of the tail protection window as a fraction of
    /// `threshold_percent × context_window`. For example, on a 200K model
    /// with the defaults (`threshold_percent = 0.95`,
    /// `tail_budget_ratio = 0.20`) the tail keeps up to 38 000 tokens
    /// verbatim. Default: `0.20`.
    #[serde(default = "default_compaction_tail_ratio")]
    pub tail_budget_ratio: f32,

    /// Tool-result content longer than this many characters is replaced
    /// with a short placeholder when `recency_preserving` / `structured`
    /// modes prune the middle region. Default: `200`.
    #[serde(default = "default_compaction_tool_prune_chars")]
    pub tool_prune_char_threshold: u32,

    /// Model that summarizes sessions in the LLM modes, used when
    /// `[auxiliary] compaction` is unset. An agent's `compaction_model` and a
    /// `/compact <model>` run take precedence; the failover chain follows.
    #[serde(default)]
    pub summary_model: Option<String>,

    /// Maximum output tokens of a `structured` summary call, never more than
    /// the model's own maximum. `0` leaves the provider's default.
    /// Default: `16000`.
    #[serde(default = "default_compaction_max_summary_tokens")]
    pub max_summary_tokens: u32,

    /// Whether the "Change `chat.compaction.mode` in antre.toml…" hint
    /// is included in compaction broadcasts and channel notices. After
    /// you've seen it a few times it tends to become noise; set this to
    /// `false` to strip the hint from future compaction notifications
    /// without disabling the rest of the metadata (mode + token counts
    /// still ship). Default: `true`.
    #[serde(default = "default_compaction_show_settings_hint")]
    pub show_settings_hint: bool,
}

fn default_compaction_threshold() -> f32 {
    // Matches the pre-PR-#653 hardcoded auto-compact trigger of 95 % of
    // the context window so existing deploys see no change in trigger
    // behaviour when they upgrade. Users who want earlier compaction
    // should lower this explicitly in antre.toml.
    0.95
}

fn default_compaction_max_context_tokens() -> u64 {
    400_000
}

fn default_compaction_idle_min_tokens() -> u64 {
    200_000
}

fn default_compaction_protect_head() -> u32 {
    3
}

fn default_compaction_protect_tail_min() -> u32 {
    20
}

fn default_compaction_tail_ratio() -> f32 {
    0.20
}

fn default_compaction_tool_prune_chars() -> u32 {
    200
}

fn default_compaction_max_summary_tokens() -> u32 {
    16_000
}

fn default_compaction_show_settings_hint() -> bool {
    true
}

/// Below this size an idle compaction costs more than it saves.
pub const MIN_IDLE_COMPACTION_TOKENS: u64 = 100_000;

impl CompactionConfig {
    /// The settings a conversation on `model` follows; `model` is normalized.
    #[must_use]
    pub fn for_model(&self, model: &str) -> Self {
        let mut config = self.clone();
        if let Some(tokens) = self.max_context_tokens_by_model.get(model) {
            config.max_context_tokens = *tokens;
        }
        config
    }

    /// `context_window` capped at `max_context_tokens` (`0` = no cap): the
    /// window compaction sizes its trigger and its kept tail against.
    #[must_use]
    pub fn capped_window(&self, context_window: u64) -> u64 {
        match self.max_context_tokens {
            0 => context_window,
            ceiling => context_window.min(ceiling),
        }
    }
}

impl Default for CompactionConfig {
    fn default() -> Self {
        Self {
            mode: CompactionMode::default(),
            threshold_percent: default_compaction_threshold(),
            max_context_tokens: default_compaction_max_context_tokens(),
            max_context_tokens_by_model: BTreeMap::new(),
            idle_minutes: 0,
            idle_min_tokens: default_compaction_idle_min_tokens(),
            instructions: None,
            protect_head: default_compaction_protect_head(),
            protect_tail_min: default_compaction_protect_tail_min(),
            tail_budget_ratio: default_compaction_tail_ratio(),
            tool_prune_char_threshold: default_compaction_tool_prune_chars(),
            summary_model: None,
            max_summary_tokens: default_compaction_max_summary_tokens(),
            show_settings_hint: default_compaction_show_settings_hint(),
        }
    }
}

/// Behaviour when `chat.send()` is called during an active run.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageQueueMode {
    /// Queue each message; replay them one-by-one after the current run.
    #[default]
    Followup,
    /// Buffer messages; concatenate and process as a single message after the current run.
    Collect,
}

/// How prompt memory is loaded across turns in the same session.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PromptMemoryMode {
    /// Reload `MEMORY.md` from disk before each turn.
    #[default]
    LiveReload,
    /// Freeze the initial `MEMORY.md` content for the lifetime of the session.
    FrozenAtSessionStart,
}

/// How tool schemas are presented to the model.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ToolRegistryMode {
    /// All tool schemas are sent to the model on every turn (default).
    #[default]
    Full,
    /// Only `tool_search` is sent; the model discovers and activates tools on demand.
    Lazy,
    /// Built-in tools are sent in full; MCP tools are deferred behind
    /// `tool_search` once their count exceeds `tools.lazy_mcp_threshold`.
    Auto,
}

/// Auxiliary model assignments for side tasks.
///
/// Route compression, title generation, and vision to cheaper/faster models
/// while keeping the main session on a more capable model. Falls back to the
/// session's primary provider when a field is `None`.
///
/// ```toml
/// [auxiliary]
/// compaction = "openrouter/google/gemini-3.8-flash"
/// title_generation = "openrouter/google/gemini-3.8-flash"
/// ```
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct AuxiliaryModelsConfig {
    /// Model for context compaction/summarization.
    /// Overrides `chat.compaction.summary_model` when set.
    pub compaction: Option<String>,
    /// Account of `compaction`'s provider (id or slug); unset is Automatic.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compaction_account: Option<String>,
    /// Model for session title generation.
    pub title_generation: Option<String>,
    /// Model for vision/image analysis tasks.
    pub vision: Option<String>,
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn structured_is_the_default_and_explicit_modes_still_parse() {
        assert_eq!(CompactionConfig::default().mode, CompactionMode::Structured);
        assert_eq!(CompactionConfig::default().max_summary_tokens, 16_000);
        let empty: CompactionConfig = toml::from_str("").unwrap();
        assert_eq!(empty.mode, CompactionMode::Structured);
        for (text, mode) in [
            ("deterministic", CompactionMode::Deterministic),
            ("recency_preserving", CompactionMode::RecencyPreserving),
            ("llm_replace", CompactionMode::LlmReplace),
        ] {
            let parsed: CompactionConfig = toml::from_str(&format!("mode = \"{text}\"")).unwrap();
            assert_eq!(parsed.mode, mode);
        }
    }

    #[test]
    fn compaction_ceiling_defaults_to_400k_and_caps_the_window() {
        let config = CompactionConfig::default();
        assert_eq!(config.max_context_tokens, 400_000);
        assert_eq!(config.capped_window(1_000_000), 400_000);
        assert_eq!(config.capped_window(200_000), 200_000);
        let uncapped = CompactionConfig {
            max_context_tokens: 0,
            ..CompactionConfig::default()
        };
        assert_eq!(uncapped.capped_window(1_000_000), 1_000_000);
    }

    #[test]
    fn a_model_can_have_its_own_ceiling() {
        let config: CompactionConfig = toml::from_str(
            "max_context_tokens = 250000\n[max_context_tokens_by_model]\n\"glm-5.1\" = 300000\n",
        )
        .unwrap();
        assert_eq!(config.for_model("glm-5.1").max_context_tokens, 300_000);
        assert_eq!(config.for_model("other").max_context_tokens, 250_000);
    }

    #[test]
    fn idle_compaction_is_off_by_default() {
        let config: CompactionConfig = toml::from_str("").unwrap();
        assert_eq!(config.idle_minutes, 0);
        assert_eq!(config.idle_min_tokens, 200_000);
    }

    #[test]
    fn compaction_ceiling_parses_from_toml() {
        let config: CompactionConfig =
            toml::from_str("max_context_tokens = 250000").unwrap_or_default();
        assert_eq!(config.max_context_tokens, 250_000);
        assert_eq!(config.threshold_percent, 0.95);
    }
}
