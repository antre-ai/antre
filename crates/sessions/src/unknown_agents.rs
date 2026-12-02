//! Agent ids that sessions reference but no agent defines. Resolving a
//! session runs on every list and turn, so each id is reported once.

use std::{collections::BTreeSet, sync::RwLock};

static REPORTED: RwLock<BTreeSet<String>> = RwLock::new(BTreeSet::new());

/// Returns `true` the first time `agent_id` is reported as unknown in this
/// process, so callers log it at warn once and at debug afterwards.
pub fn first_report(agent_id: &str) -> bool {
    let mut reported = REPORTED
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    reported.insert(agent_id.to_string())
}

/// Forget an id once an agent with that id exists again, so a later
/// deletion is reported.
pub fn forget(agent_id: &str) {
    let mut reported = REPORTED
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    reported.remove(agent_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_unknown_agent_is_reported_once_until_forgotten() {
        assert!(first_report("unknown-agent-test"));
        assert!(!first_report("unknown-agent-test"));
        forget("unknown-agent-test");
        assert!(first_report("unknown-agent-test"));
    }
}
