//! `[status_line]`: a user command whose output is shown under the composer,
//! fed the same JSON on stdin as Claude Code's `statusLine`.

use serde::{Deserialize, Serialize};

/// Status line settings. Read on every render, so changes apply on save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct StatusLineConfig {
    /// Shell command to run. Unset hides the status line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// Extra horizontal padding, in characters.
    pub padding: u32,
    /// Also re-run every this many seconds while a session is open. Unset
    /// runs it only after events (a reply, a session, mode or model change).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refresh_interval_secs: Option<u64>,
    /// Longest run of the command before it is stopped and the line stays as
    /// it was.
    pub timeout_ms: u64,
}

impl Default for StatusLineConfig {
    fn default() -> Self {
        Self {
            command: None,
            padding: 0,
            refresh_interval_secs: None,
            timeout_ms: 5_000,
        }
    }
}

impl StatusLineConfig {
    /// The command to run, when one is set.
    #[must_use]
    pub fn command(&self) -> Option<&str> {
        self.command
            .as_deref()
            .map(str::trim)
            .filter(|command| !command.is_empty())
    }
}
