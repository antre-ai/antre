//! What a `/loop` command did, as data for the web UI and as a sentence for the
//! channels.

use std::time::Duration;

use {
    antre_protocol::{ErrorShape, error_codes},
    serde::Serialize,
};

use super::{
    command::{MAX_INTERVAL, MIN_INTERVAL, describe_duration},
    runner,
    store::SessionLoop,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LoopOutcome {
    /// The session has no loop to show.
    None,
    Shown,
    Started,
    Stopped,
    /// There was nothing to stop.
    NotRunning,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct LoopAnswer {
    pub(crate) outcome: LoopOutcome,
    #[serde(rename = "loop")]
    pub(crate) entry: Option<SessionLoop>,
    /// The English sentence the channels send.
    pub(crate) message: String,
}

impl LoopAnswer {
    pub(crate) fn without_loop(outcome: LoopOutcome) -> Self {
        let message = match outcome {
            LoopOutcome::Stopped => "Loop stopped.",
            LoopOutcome::NotRunning => "No loop is running.",
            LoopOutcome::None | LoopOutcome::Shown | LoopOutcome::Started => {
                "No loop. Start one with /loop [interval] <prompt>, e.g. /loop 10m check the \
                 build, or /loop <prompt> to let the agent pick each delay."
            },
        };
        Self {
            outcome,
            entry: None,
            message: message.into(),
        }
    }

    pub(crate) fn with_loop(outcome: LoopOutcome, entry: SessionLoop) -> Self {
        let message = match outcome {
            LoopOutcome::Started => format!("Loop started. {}", describe(&entry)),
            _ => describe(&entry),
        };
        Self {
            outcome,
            entry: Some(entry),
            message,
        }
    }
}

/// Why a `/loop` command was refused. The web UI writes the sentence of each
/// reason itself; `Other` only has the text of the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub(crate) enum LoopError {
    #[error("/loop needs a prompt after the interval, e.g. /loop 10m check the build")]
    PromptMissing,
    #[error(
        "the interval must be between {} and {}",
        describe_duration(Duration::from_secs(*.min_secs)),
        describe_duration(Duration::from_secs(*.max_secs))
    )]
    #[serde(rename_all = "camelCase")]
    IntervalOutOfRange { min_secs: u64, max_secs: u64 },
    #[serde(skip)]
    #[error("{0}")]
    Other(String),
}

impl LoopError {
    pub(crate) fn interval_out_of_range() -> Self {
        Self::IntervalOutOfRange {
            min_secs: MIN_INTERVAL.as_secs(),
            max_secs: MAX_INTERVAL.as_secs(),
        }
    }
}

impl From<String> for LoopError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl From<LoopError> for ErrorShape {
    fn from(error: LoopError) -> Self {
        let mut shape = Self::new(error_codes::INVALID_REQUEST, error.to_string());
        shape.details = match error {
            LoopError::Other(_) => None,
            known => serde_json::to_value(known).ok().map(Box::new),
        };
        shape
    }
}

/// One line saying what a loop does and when it runs next.
pub(crate) fn describe(entry: &SessionLoop) -> String {
    let pace = match entry.interval_secs {
        Some(seconds) => format!("every {}", describe_duration(Duration::from_secs(seconds))),
        None => "self-paced".to_string(),
    };
    let next = match entry.next_at {
        Some(next_at) => {
            let wait = (next_at - runner::now_ms()).max(0);
            let wait = Duration::from_millis(u64::try_from(wait).unwrap_or(0));
            if wait.as_secs() == 0 {
                "next run now".to_string()
            } else {
                format!(
                    "next run in {}",
                    describe_duration(Duration::from_secs(wait.as_secs()))
                )
            }
        },
        None => "running now".to_string(),
    };
    format!(
        "Looping {pace} ({next}, {runs} run(s) so far): {prompt}",
        runs = entry.iterations,
        prompt = entry.prompt
    )
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn entry() -> SessionLoop {
        SessionLoop {
            session_key: "s".into(),
            prompt: "watch CI".into(),
            interval_secs: None,
            next_at: None,
            iterations: 2,
            created_at: 0,
            expires_at: 0,
            reason: None,
        }
    }

    #[test]
    fn descriptions_say_the_pace_and_the_next_run() {
        assert_eq!(
            describe(&entry()),
            "Looping self-paced (running now, 2 run(s) so far): watch CI"
        );
    }

    #[test]
    fn an_answer_carries_its_kind_its_loop_and_the_sentence() {
        let wire =
            serde_json::to_value(LoopAnswer::with_loop(LoopOutcome::Started, entry())).unwrap();
        assert_eq!(wire["outcome"], "started");
        assert_eq!(wire["loop"]["iterations"], 2);
        let message = wire["message"].as_str().unwrap();
        assert!(message.starts_with("Loop started. Looping self-paced"));

        let idle = serde_json::to_value(LoopAnswer::without_loop(LoopOutcome::NotRunning)).unwrap();
        assert_eq!(
            idle,
            json!({ "outcome": "not_running", "loop": null, "message": "No loop is running." })
        );
    }

    #[test]
    fn a_refusal_carries_its_limits_beside_the_sentence() {
        let shape = ErrorShape::from(LoopError::interval_out_of_range());
        assert_eq!(shape.message, "the interval must be between 1m and 1d");
        assert_eq!(
            shape.details.map(|details| *details),
            Some(json!({
                "reason": "interval_out_of_range",
                "minSecs": 60,
                "maxSecs": 86_400,
            }))
        );
        let shape = ErrorShape::from(LoopError::from("loops are not available".to_string()));
        assert_eq!(shape.details, None);
    }
}
