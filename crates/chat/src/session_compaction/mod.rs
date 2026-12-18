//! Compacting a session: one path for `/compact`, the trigger before a turn
//! and the one during a run. See `docs/src/compaction.md`.
//!
//! - [`compactor`] — reads the session, compacts it, appends the boundary.
//! - [`drafts`] — summaries written ahead of the trigger, one per session.
//! - [`state`] — what a summary cannot hold: goal, plan, files, skills.
//! - [`turn`] — the two automatic triggers and the warm-up of a run.

mod compactor;
mod drafts;
mod state;
mod turn;

pub(crate) use {
    compactor::{CompactionOrder, Compactor},
    drafts::DraftSlots,
    turn::{RunCompaction, TurnCompaction},
};
