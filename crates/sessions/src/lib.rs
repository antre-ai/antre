//! Session storage and management.
//!
//! Sessions are stored as JSONL files (one message per line) under
//! `<data_dir>/sessions/v1/`, using a reversible filesystem-safe encoding of
//! each session key. Legacy files are copied lazily when their key is accessed.

pub mod context_read;
pub mod delegation;
pub mod error;
pub mod goals;
pub mod groups;
pub mod key;
pub mod metadata;
pub mod queued_turns;
pub mod reparent;
pub mod session_events;
pub mod state_store;
mod storage_layout;
pub mod store;
mod transcript_file;
pub mod transcript_index;
pub mod ui_history;
pub mod unknown_agents;
pub mod versions;

/// Persisted message types live in `antre-protocol` so clients can share them
/// without depending on session storage.
pub use antre_protocol::{compaction, message};
pub use {
    context_read::{ContextLimits, SessionContext},
    error::{Error, Result},
    key::SessionKey,
    message::{ContentBlock, MediaImage, MessageContent, PersistedMessage, UserDocument},
    store::SearchResult,
    transcript_index::{ReplyUsage, TokenTotals, TranscriptSummary, UserTurnEntry},
    ui_history::UiHistoryPage,
};

/// Run database migrations for the sessions crate.
///
/// This creates the `sessions` and `channel_sessions` tables. Should be called
/// at application startup after [`antre_projects::run_migrations`] (sessions
/// has a foreign key to projects).
pub async fn run_migrations(pool: &sqlx::SqlitePool) -> Result<()> {
    sqlx::migrate!("./migrations")
        .set_ignore_missing(true)
        .run(pool)
        .await?;
    Ok(())
}
