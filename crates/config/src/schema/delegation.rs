//! `[delegation]`: background sub-agents (`spawn_agent` with
//! `nonblocking: true`) kept across restarts.

use serde::{Deserialize, Serialize};

/// Durable delegation settings. Read at startup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DelegationConfig {
    /// Keep background tasks and their transcripts in the database. Off,
    /// tasks live in memory and a restart loses them.
    pub persist: bool,
    /// Start again, after a restart, the tasks it interrupted. Off, they are
    /// marked failed and the parent session is told.
    pub resume_on_restart: bool,
    /// Runs allowed per task, counting the first one, before an interrupted
    /// task is given up on.
    pub max_attempts: u32,
    /// Days finished tasks stay listed before they are deleted.
    pub keep_finished_days: u32,
}

impl Default for DelegationConfig {
    fn default() -> Self {
        Self {
            persist: true,
            resume_on_restart: true,
            max_attempts: 3,
            keep_finished_days: 7,
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn partial_tables_keep_the_other_defaults() {
        let parsed: DelegationConfig = toml::from_str("max_attempts = 1\n").unwrap();
        assert_eq!(parsed, DelegationConfig {
            max_attempts: 1,
            ..DelegationConfig::default()
        });
    }
}
