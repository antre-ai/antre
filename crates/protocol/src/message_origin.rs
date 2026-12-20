//! Where a user-role message came from when no person typed it.

use serde::{Deserialize, Serialize};

use crate::GoalReason;

/// The source of a message the system sent in the user's place. The model
/// sees the message text as usual; clients use this to show it differently.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MessageOrigin {
    /// A command the agent started in the background has ended.
    BackgroundTask(BackgroundTaskNotice),
    /// A goal started or continued a turn.
    Goal(GoalTurnNotice),
    /// A sub-agent started in the background has finished.
    SubAgent(SubAgentNotice),
    /// The agent of another session sent it.
    Session(SessionSender),
    /// A hook printed it.
    Hook(HookNotice),
}

/// What a hook told the agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookNotice {
    /// The event it answered, under the name hook files use.
    pub event: String,
    pub output: String,
}

/// The session a message came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSender {
    pub session_key: String,
}

/// How a background sub-agent ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubAgentOutcome {
    Completed,
    Failed,
}

/// A background sub-agent, as it stood when it finished.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubAgentNotice {
    pub task_id: String,
    pub task: String,
    pub outcome: SubAgentOutcome,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    pub duration_ms: u64,
    pub tool_calls_made: usize,
    /// What the sub-agent answered, cut to the length the agent was sent.
    #[serde(default)]
    pub result: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Whether a goal turn opens the goal or carries it on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoalTurnPhase {
    Start,
    Continue,
}

/// A goal turn, as the goal stood when the turn was sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalTurnNotice {
    pub phase: GoalTurnPhase,
    pub objective: String,
    pub turn: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_turns: Option<u32>,
    /// Why the progress check let the goal go on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The same reason as a code and its values, when it is not free text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<GoalReason>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_step: Option<String>,
    /// The validation command that failed after the previous turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_check: Option<String>,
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
    fn sub_agent_origins_round_trip_with_a_kind_tag() {
        let origin = MessageOrigin::SubAgent(SubAgentNotice {
            task_id: "t1".into(),
            task: "summarize the logs".into(),
            outcome: SubAgentOutcome::Failed,
            model: "zai::glm-5".into(),
            preset: None,
            duration_ms: 1_500,
            tool_calls_made: 0,
            result: String::new(),
            error: Some("HTTP 429".into()),
        });
        let value = serde_json::to_value(&origin).unwrap();
        assert_eq!(value["kind"], "sub_agent");
        assert_eq!(value["outcome"], "failed");
        assert_eq!(value["toolCallsMade"], 0);
        assert!(value.get("preset").is_none());
        assert_eq!(
            serde_json::from_value::<MessageOrigin>(value).unwrap(),
            origin
        );
    }

    #[test]
    fn goal_origins_round_trip_with_a_kind_tag() {
        let origin = MessageOrigin::Goal(GoalTurnNotice {
            phase: GoalTurnPhase::Continue,
            objective: "ship it".into(),
            turn: 4,
            max_turns: None,
            reason: Some("check failed: no model".into()),
            reason_code: Some(GoalReason::CheckFailed {
                error: "no model".into(),
            }),
            next_step: Some("fix the parser".into()),
            failed_check: None,
        });
        let value = serde_json::to_value(&origin).unwrap();
        assert_eq!(value["kind"], "goal");
        assert_eq!(value["phase"], "continue");
        assert_eq!(value["nextStep"], "fix the parser");
        assert_eq!(value["reasonCode"]["code"], "check_failed");
        assert!(value.get("maxTurns").is_none());
        assert_eq!(
            serde_json::from_value::<MessageOrigin>(value).unwrap(),
            origin
        );
    }

    #[test]
    fn hook_origins_round_trip_with_a_kind_tag() {
        let origin = MessageOrigin::Hook(HookNotice {
            event: "SessionStart".into(),
            output: "branch: main".into(),
        });
        let value = serde_json::to_value(&origin).unwrap();
        assert_eq!(value["kind"], "hook");
        assert_eq!(value["event"], "SessionStart");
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
