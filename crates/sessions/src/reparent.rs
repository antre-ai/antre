//! Moving a session under another one in the sidebar tree, or back to the
//! top level.

use std::collections::HashSet;

use crate::metadata::SqliteSessionMetadata;

/// Why a session could not be moved to a new parent.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ReparentError {
    #[error("session '{0}' not found")]
    UnknownSession(String),
    #[error("parent session '{0}' not found")]
    UnknownParent(String),
    #[error("cron sessions cannot be nested")]
    Cron,
    #[error("a session cannot be nested under itself or one of its descendants")]
    Cycle,
}

fn is_cron(key: &str) -> bool {
    key.starts_with("cron:")
}

impl SqliteSessionMetadata {
    /// Make `parent` the parent of `key`, or move `key` to the top level when
    /// `parent` is `None`. The fork point only makes sense against the parent
    /// the session was forked from, so it is kept only when the parent does
    /// not change.
    pub async fn reparent(&self, key: &str, parent: Option<&str>) -> Result<(), ReparentError> {
        let entry = self
            .get(key)
            .await
            .ok_or_else(|| ReparentError::UnknownSession(key.to_string()))?;
        if entry.parent_session_key.as_deref() == parent {
            return Ok(());
        }
        let Some(parent) = parent else {
            self.set_parent(key, None, None).await;
            return Ok(());
        };
        if is_cron(key) || is_cron(parent) {
            return Err(ReparentError::Cron);
        }
        if parent == key {
            return Err(ReparentError::Cycle);
        }
        let parent_entry = self
            .get(parent)
            .await
            .ok_or_else(|| ReparentError::UnknownParent(parent.to_string()))?;

        // Walk up from the new parent: meeting `key` means `parent` is one of
        // its descendants. `seen` stops on a cycle already stored.
        let mut seen = HashSet::from([parent.to_string()]);
        let mut ancestor = parent_entry.parent_session_key;
        while let Some(current) = ancestor {
            if current == key {
                return Err(ReparentError::Cycle);
            }
            if !seen.insert(current.clone()) {
                break;
            }
            ancestor = self
                .get(&current)
                .await
                .and_then(|entry| entry.parent_session_key);
        }

        self.set_parent(key, Some(parent.to_string()), None).await;
        Ok(())
    }
}

#[cfg(test)]
#[path = "reparent/tests.rs"]
mod tests;
