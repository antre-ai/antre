//! What a `/goal` command did, as data for the web UI and as a sentence for the
//! channels.

use {
    antre_protocol::{ErrorShape, error_codes},
    antre_sessions::goals::{GoalStatus, SessionGoal},
    serde::Serialize,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GoalOutcome {
    /// The session has no goal to show.
    None,
    Shown,
    Paused,
    Resumed,
    Stopped,
    Cleared,
    Set,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct GoalAnswer {
    pub(crate) outcome: GoalOutcome,
    pub(crate) goal: Option<SessionGoal>,
    /// The English sentence the channels send.
    pub(crate) message: String,
}

impl GoalAnswer {
    pub(crate) fn without_goal(outcome: GoalOutcome) -> Self {
        let message = match outcome {
            GoalOutcome::Cleared => "Goal cleared.",
            _ => {
                "No goal. Set one with /goal [--check \"<command>\"] <objective> \
                 [done when: <criteria>] [--turns N]."
            },
        };
        Self {
            outcome,
            goal: None,
            message: message.into(),
        }
    }

    pub(crate) fn with_goal(outcome: GoalOutcome, goal: SessionGoal) -> Self {
        let message = match outcome {
            GoalOutcome::Stopped => "Goal stopped.".to_string(),
            GoalOutcome::Paused => format!("Paused. {}", describe(&goal)),
            GoalOutcome::Resumed => format!("Resumed. {}", describe(&goal)),
            GoalOutcome::Set => format!("Goal set. {}", describe(&goal)),
            GoalOutcome::None | GoalOutcome::Shown | GoalOutcome::Cleared => describe(&goal),
        };
        Self {
            outcome,
            goal: Some(goal),
            message,
        }
    }
}

/// Why a `/goal` command was refused. The web UI writes the sentence of each
/// reason itself; `Other` only has the text of the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub(crate) enum GoalError {
    #[error("goals are turned off ([goals] enabled = false)")]
    Off,
    #[error("this session has no goal")]
    NoGoal,
    #[error("the goal is {}", .status.as_str())]
    WrongStatus { status: GoalStatus },
    #[error("a goal needs an objective")]
    ObjectiveMissing,
    #[error("usage: /goal [--check \"<command>\"] <objective> [done when: <criteria>] [--turns N]")]
    Usage,
    #[error("--check has an unclosed {quote}")]
    CheckUnclosed { quote: char },
    #[error("--check needs a command")]
    CheckEmpty,
    #[error("only one --check per goal")]
    CheckRepeated,
    #[error("{flag} needs a number of turns")]
    TurnsMissing { flag: String },
    #[error("invalid number of turns: {value}")]
    TurnsInvalid { value: String },
    #[serde(skip)]
    #[error("{0}")]
    Other(String),
}

impl From<String> for GoalError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl From<GoalError> for ErrorShape {
    fn from(error: GoalError) -> Self {
        let mut shape = Self::new(error_codes::INVALID_REQUEST, error.to_string());
        shape.details = match error {
            GoalError::Other(_) => None,
            known => serde_json::to_value(known).ok().map(Box::new),
        };
        shape
    }
}

/// A human-readable summary of a goal, for channels.
pub(crate) fn describe(goal: &SessionGoal) -> String {
    let mut text = format!(
        "Goal ({}): {}\nTurn {}{}.",
        goal.status.as_str().replace('_', " "),
        goal.objective,
        goal.turns_used,
        goal.budget_suffix()
    );
    if let Some(criteria) = &goal.criteria {
        text.push_str(&format!("\nDone when: {criteria}"));
    }
    if let Some(command) = &goal.check_command {
        text.push_str(&format!("\nValidated by: {command}"));
    }
    if let Some(reason) = &goal.last_reason {
        text.push_str(&format!("\nLast check: {reason}"));
    }
    text
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn goal(status: GoalStatus, max_turns: Option<u32>) -> SessionGoal {
        SessionGoal {
            session_key: "main".into(),
            objective: "ship the release".into(),
            criteria: Some("the tag is pushed".into()),
            status,
            max_turns,
            turns_used: 4,
            created_at_ms: 0,
            updated_at_ms: 0,
            last_reason: Some("tests still fail".into()),
            last_reason_code: None,
            check_command: Some("cargo test".into()),
        }
    }

    #[test]
    fn descriptions_list_the_essentials() {
        let text = describe(&goal(GoalStatus::BudgetExhausted, Some(4)));
        assert!(text.starts_with("Goal (budget exhausted): ship the release\nTurn 4 of 4."));
        assert!(text.contains("Done when: the tag is pushed"));
        assert!(text.contains("Validated by: cargo test"));
        assert!(text.contains("Last check: tests still fail"));
        assert!(describe(&goal(GoalStatus::Active, None)).contains("\nTurn 4."));
    }

    #[test]
    fn an_answer_carries_its_kind_its_goal_and_the_sentence() {
        let set = GoalAnswer::with_goal(GoalOutcome::Set, goal(GoalStatus::Active, Some(4)));
        let wire = serde_json::to_value(&set).unwrap();
        assert_eq!(wire["outcome"], "set");
        assert_eq!(wire["goal"]["objective"], "ship the release");
        let message = wire["message"].as_str().unwrap();
        assert!(message.starts_with("Goal set. Goal (active): ship the release"));

        let stopped =
            GoalAnswer::with_goal(GoalOutcome::Stopped, goal(GoalStatus::Stopped, Some(4)));
        assert_eq!(stopped.message, "Goal stopped.");

        let none = serde_json::to_value(GoalAnswer::without_goal(GoalOutcome::None)).unwrap();
        assert_eq!(none["outcome"], "none");
        assert_eq!(none["goal"], serde_json::Value::Null);
        assert!(none["message"].as_str().unwrap().starts_with("No goal."));
        assert_eq!(
            GoalAnswer::without_goal(GoalOutcome::Cleared).message,
            "Goal cleared."
        );
    }

    #[test]
    fn a_refusal_carries_its_reason_beside_the_sentence() {
        let shape = ErrorShape::from(GoalError::WrongStatus {
            status: GoalStatus::BudgetExhausted,
        });
        assert_eq!(shape.message, "the goal is budget_exhausted");
        assert_eq!(
            shape.details.map(|details| *details),
            Some(json!({ "reason": "wrong_status", "status": "budget_exhausted" }))
        );

        let shape = ErrorShape::from(GoalError::TurnsInvalid {
            value: "many".into(),
        });
        assert_eq!(shape.message, "invalid number of turns: many");
        assert_eq!(
            shape.details.map(|details| *details),
            Some(json!({ "reason": "turns_invalid", "value": "many" }))
        );

        let shape = ErrorShape::from(GoalError::from("goals are not available".to_string()));
        assert_eq!(shape.message, "goals are not available");
        assert_eq!(shape.details, None);
    }
}
