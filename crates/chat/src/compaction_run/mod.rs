//! Compaction strategy dispatcher.
//!
//! Routes a session history through the [`CompactionMode`] selected in
//! `chat.compaction`. Each strategy lives in its own submodule and owns
//! its own tests; shared boundary / pruning / tool-pair helpers live in
//! [`shared`].
//!
//! Submodules:
//! - [`deterministic`] — zero-LLM replace-all extraction.
//! - [`recency_preserving`] — zero-LLM head + middle-marker + tail.
//! - [`structured`] — head + model-written summary + tail.
//! - `summarize`, `transcript` — the summary call and its input (feature-gated).
//! - [`llm_replace`] — LLM streaming-summary replace-all (feature-gated).
//! - [`shared`] — boundary computation, pruning, tool-pair repair,
//!   message builders.
//! - `test_support` — `#[cfg(test)]`-only stub provider for the LLM modes.
//!
//! See `docs/src/compaction.md` for the full mode comparison and trade-off
//! guidance, and the rustdoc on [`antre_config::CompactionMode`] for
//! per-variant semantics.

mod deterministic;
mod recency_preserving;
mod runner;
mod shared;
mod structured;

#[cfg(feature = "llm-compaction")]
mod llm_replace;
#[cfg(feature = "llm-compaction")]
mod summarize;
#[cfg(feature = "llm-compaction")]
mod transcript;

#[cfg(test)]
mod test_support;

#[cfg(test)]
mod regression_tests;

#[cfg(feature = "metrics")]
pub(crate) use runner::compaction_mode_key;
pub(crate) use {
    runner::{
        CompactionOutcome, CompactionRunError, SETTINGS_HINT, harder, run_compaction,
        switch_to_summary, verbatim_limit, write_summary,
    },
    shared::{
        build_state_message, is_compaction_message, is_session_state, message_tokens, settled_len,
    },
    structured::Summary,
};
