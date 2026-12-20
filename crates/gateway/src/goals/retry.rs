//! Failed goal turns: count them per session and say when to try again.
//!
//! The count lives in memory. After a restart an active goal starts a fresh
//! turn anyway, so a lost count only grants a few extra retries.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};

use {antre_config::schema::GoalsConfig, antre_protocol::GoalReason};

/// Longest provider error kept in the goal's reason.
const ERROR_CHARS: usize = 300;

static FAILURES: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();

fn failures() -> std::sync::MutexGuard<'static, HashMap<String, u32>> {
    FAILURES
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// What to do after a failed goal turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Next {
    /// Try the turn again after `delay`; `attempt` identifies this retry.
    Retry { attempt: u32, delay: Duration },
    /// Retries are used up: pause the goal.
    Pause { failures: u32 },
}

/// Record a failed turn and decide what comes next.
pub(super) fn record_failure(session_key: &str, config: &GoalsConfig) -> Next {
    let mut map = failures();
    let count = map.entry(session_key.to_string()).or_insert(0);
    *count = count.saturating_add(1);
    let attempt = *count;
    match config.error_retry_delay(attempt) {
        Some(delay) => Next::Retry { attempt, delay },
        None => {
            map.remove(session_key);
            Next::Pause { failures: attempt }
        },
    }
}

/// A turn succeeded, or the goal changed: forget the failures.
pub(super) fn reset(session_key: &str) {
    failures().remove(session_key);
}

/// Whether the retry scheduled for `attempt` is still the latest word: no
/// turn succeeded and no later failure was recorded since.
pub(super) fn is_current(session_key: &str, attempt: u32) -> bool {
    failures().get(session_key) == Some(&attempt)
}

/// The goal's reason while it waits to retry.
pub(super) fn waiting_reason(
    error: &str,
    attempt: u32,
    retries: u32,
    delay: Duration,
) -> GoalReason {
    GoalReason::Retrying {
        attempt,
        retries,
        delay_secs: delay.as_secs(),
        error: short_error(error),
    }
}

/// The goal's reason once it paused.
pub(super) fn paused_reason(error: &str, failures: u32) -> GoalReason {
    GoalReason::TurnsFailed {
        failures,
        error: short_error(error),
    }
}

fn short_error(error: &str) -> String {
    let line = error.trim();
    if line.chars().count() <= ERROR_CHARS {
        return line.to_string();
    }
    let cut: String = line.chars().take(ERROR_CHARS).collect();
    format!("{cut}…")
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn config(retries: u32) -> GoalsConfig {
        GoalsConfig {
            error_retries: retries,
            error_retry_initial_secs: 10,
            error_retry_max_secs: 25,
            ..GoalsConfig::default()
        }
    }

    #[test]
    fn retries_back_off_then_pause() {
        let key = "test:retries_back_off_then_pause";
        let config = config(3);
        assert_eq!(record_failure(key, &config), Next::Retry {
            attempt: 1,
            delay: Duration::from_secs(10)
        });
        assert_eq!(record_failure(key, &config), Next::Retry {
            attempt: 2,
            delay: Duration::from_secs(20)
        });
        assert_eq!(record_failure(key, &config), Next::Retry {
            attempt: 3,
            delay: Duration::from_secs(25)
        });
        assert_eq!(record_failure(key, &config), Next::Pause { failures: 4 });
        // Pausing clears the count, so a resumed goal gets its retries back.
        assert_eq!(record_failure(key, &config), Next::Retry {
            attempt: 1,
            delay: Duration::from_secs(10)
        });
        reset(key);
    }

    #[test]
    fn zero_retries_pause_at_once() {
        let key = "test:zero_retries_pause_at_once";
        assert_eq!(record_failure(key, &config(0)), Next::Pause { failures: 1 });
        assert!(!is_current(key, 1));
    }

    #[test]
    fn success_cancels_the_pending_retry() {
        let key = "test:success_cancels_the_pending_retry";
        let config = config(5);
        let Next::Retry { attempt, .. } = record_failure(key, &config) else {
            panic!("expected a retry");
        };
        assert!(is_current(key, attempt));
        reset(key);
        assert!(!is_current(key, attempt));
    }

    #[test]
    fn a_later_failure_supersedes_the_earlier_retry() {
        let key = "test:a_later_failure_supersedes_the_earlier_retry";
        let config = config(5);
        record_failure(key, &config);
        record_failure(key, &config);
        assert!(!is_current(key, 1));
        assert!(is_current(key, 2));
        reset(key);
    }

    #[test]
    fn reasons_carry_a_short_error() {
        let long = "x".repeat(1_000);
        let GoalReason::Retrying {
            attempt: 2,
            retries: 10,
            delay_secs: 90,
            error,
        } = waiting_reason(&long, 2, 10, Duration::from_secs(90))
        else {
            panic!("expected a retry with its values");
        };
        assert!(error.ends_with('…'));
        assert_eq!(error.chars().count(), ERROR_CHARS + 1);
        assert_eq!(paused_reason(" HTTP 429\n", 1), GoalReason::TurnsFailed {
            failures: 1,
            error: "HTTP 429".into(),
        });
    }
}
