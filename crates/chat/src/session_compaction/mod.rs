//! Compacting a session: one path for `/compact`, the trigger before a turn
//! and the one during a run. See `docs/src/compaction.md`.
//!
//! - [`compactor`] — reads the session, compacts it, appends the boundary.
//! - [`continuation`] — what the model is told after the summary.
//! - [`drafts`] — summaries written ahead of the trigger, one per session.
//! - [`health`] — pauses a session that compaction does not help.
//! - [`hooks`] — what `PreCompact` and `SessionStart` hooks change.
//! - [`room`] — whether a compaction freed enough.
//! - [`state`] — what a summary cannot hold: goal, plan, files, skills.
//! - [`turn`] — the two automatic triggers and the warm-up of a run.

mod compactor;
mod continuation;
mod drafts;
mod health;
mod hooks;
mod room;
mod state;
mod turn;

pub(crate) use {
    compactor::{CompactionOrder, Compactor},
    drafts::DraftSlots,
    health::CompactionHealth,
    turn::{RunCompaction, TurnCompaction, TurnStart},
};
