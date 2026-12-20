//! Why a session goal stands where it does, when the server knows why.

use std::{fmt, time::Duration};

use serde::{Deserialize, Serialize};

/// A reason the server gives itself, as a code and its values: the web UI
/// writes the sentence in its own language. `Display` is the English sentence
/// for the channels, and for a client that does not know the code. What the
/// progress check writes is free text and has no code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "code",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum GoalReason {
    StoppedByUser,
    /// The last `turns` turns ended with no tool call and nearly the same text.
    NoProgress {
        turns: usize,
    },
    /// A turn failed; another one starts after the delay.
    Retrying {
        attempt: u32,
        retries: u32,
        delay_secs: u64,
        error: String,
    },
    /// Turns kept failing, so the goal paused.
    TurnsFailed {
        failures: u32,
        error: String,
    },
    /// The progress check gave no verdict; the goal goes on.
    CheckFailed {
        error: String,
    },
    ValidationFailed {
        command: String,
        exit_code: i32,
    },
    /// The validation command never ran.
    ValidationUnavailable {
        command: String,
        error: String,
    },
}

impl fmt::Display for GoalReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::StoppedByUser => f.write_str("stopped by the user"),
            Self::NoProgress { turns } => write!(
                f,
                "Stopped making progress: the last {turns} turns ended with no action and nearly \
                 the same message."
            ),
            Self::Retrying {
                attempt,
                retries,
                delay_secs,
                error,
            } => write!(
                f,
                "Turn failed ({attempt}/{retries}), retrying in {}: {error}",
                human_delay(Duration::from_secs(*delay_secs))
            ),
            Self::TurnsFailed { failures: 1, error } => write!(
                f,
                "Paused after 1 failed turn: {error}. Send `/goal resume` to try again."
            ),
            Self::TurnsFailed { failures, error } => write!(
                f,
                "Paused after {failures} failed turns in a row: {error}. Send `/goal resume` to \
                 try again."
            ),
            Self::CheckFailed { error } => write!(f, "check failed: {error}"),
            Self::ValidationFailed { command, exit_code } => write!(
                f,
                "The validation command `{command}` failed (exit {exit_code})."
            ),
            Self::ValidationUnavailable { command, error } => write!(
                f,
                "The validation command `{command}` could not run: {error}"
            ),
        }
    }
}

fn human_delay(delay: Duration) -> String {
    let secs = delay.as_secs();
    match (secs / 3_600, (secs % 3_600) / 60, secs % 60) {
        (0, 0, s) => format!("{s} s"),
        (0, m, 0) => format!("{m} min"),
        (0, m, s) => format!("{m} min {s} s"),
        (h, 0, _) => format!("{h} h"),
        (h, m, _) => format!("{h} h {m} min"),
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn a_reason_is_a_code_and_its_values() {
        let cases = [
            (
                GoalReason::StoppedByUser,
                json!({ "code": "stopped_by_user" }),
            ),
            (
                GoalReason::NoProgress { turns: 5 },
                json!({ "code": "no_progress", "turns": 5 }),
            ),
            (
                GoalReason::Retrying {
                    attempt: 2,
                    retries: 10,
                    delay_secs: 90,
                    error: "HTTP 429".into(),
                },
                json!({
                    "code": "retrying", "attempt": 2, "retries": 10, "delaySecs": 90,
                    "error": "HTTP 429",
                }),
            ),
            (
                GoalReason::ValidationFailed {
                    command: "cargo test".into(),
                    exit_code: 101,
                },
                json!({ "code": "validation_failed", "command": "cargo test", "exitCode": 101 }),
            ),
        ];
        for (reason, wire) in cases {
            assert_eq!(serde_json::to_value(&reason).unwrap(), wire);
            assert_eq!(serde_json::from_value::<GoalReason>(wire).unwrap(), reason);
        }
    }

    #[test]
    fn the_fallback_sentences_are_english() {
        let retrying = GoalReason::Retrying {
            attempt: 2,
            retries: 10,
            delay_secs: 90,
            error: "HTTP 429".into(),
        };
        assert_eq!(
            retrying.to_string(),
            "Turn failed (2/10), retrying in 1 min 30 s: HTTP 429"
        );
        let failed = |failures| GoalReason::TurnsFailed {
            failures,
            error: "HTTP 429".into(),
        };
        assert_eq!(
            failed(1).to_string(),
            "Paused after 1 failed turn: HTTP 429. Send `/goal resume` to try again."
        );
        assert!(
            failed(11)
                .to_string()
                .starts_with("Paused after 11 failed turns in a row: HTTP 429")
        );
        assert!(
            GoalReason::NoProgress { turns: 5 }
                .to_string()
                .starts_with("Stopped making progress: the last 5 turns")
        );
    }

    #[test]
    fn delays_read_naturally() {
        assert_eq!(human_delay(Duration::from_secs(30)), "30 s");
        assert_eq!(human_delay(Duration::from_secs(120)), "2 min");
        assert_eq!(human_delay(Duration::from_secs(1_800)), "30 min");
        assert_eq!(human_delay(Duration::from_secs(3_600)), "1 h");
        assert_eq!(human_delay(Duration::from_secs(5_400)), "1 h 30 min");
    }
}
