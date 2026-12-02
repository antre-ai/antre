//! Where a user-role message came from when no person typed it.

use serde::{Deserialize, Serialize};

/// The source of a message the system sent in the user's place. The model
/// sees the message text as usual; clients use this to show it differently.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MessageOrigin {
    /// A command the agent started in the background has ended.
    BackgroundTask(BackgroundTaskNotice),
}

/// How a background command stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundTaskStatus {
    Running,
    /// Ended on its own; see the exit code.
    Exited,
    /// Could not run (refused, timed out, sandbox error).
    Failed,
    Stopped,
}

/// A background command, as it stood when the message was sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTaskNotice {
    pub task_id: String,
    pub command: String,
    pub status: BackgroundTaskStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub duration_ms: u64,
    /// The last lines of output.
    #[serde(default)]
    pub tail: String,
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_task_origins_round_trip_with_a_kind_tag() {
        let origin = MessageOrigin::BackgroundTask(BackgroundTaskNotice {
            task_id: "sh-1".into(),
            command: "cargo build".into(),
            status: BackgroundTaskStatus::Exited,
            exit_code: Some(101),
            error: None,
            duration_ms: 12_000,
            tail: "error[E0425]".into(),
        });
        let value = serde_json::to_value(&origin).unwrap();
        assert_eq!(value["kind"], "background_task");
        assert_eq!(value["taskId"], "sh-1");
        assert_eq!(value["status"], "exited");
        assert_eq!(value["exitCode"], 101);
        assert!(value.get("error").is_none());
        assert_eq!(
            serde_json::from_value::<MessageOrigin>(value).unwrap(),
            origin
        );
    }

    #[test]
    fn unknown_kinds_are_refused() {
        assert!(
            serde_json::from_value::<MessageOrigin>(serde_json::json!({"kind": "other"})).is_err()
        );
    }
}
