//! Failed goal turns: count them per session and say when to try again.
//!
//! The count lives in memory. After a restart an active goal starts a fresh
//! turn anyway, so a lost count only grants a few extra retries.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};

use antre_config::schema::GoalsConfig;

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
pub(super) fn waiting_reason(error: &str, attempt: u32, retries: u32, delay: Duration) -> String {
    format!(
        "Tour en échec ({attempt}/{retries}), nouvelle tentative dans {} : {}",
        human_delay(delay),
        short_error(error)
    )
}

/// The goal's reason once it paused.
pub(super) fn paused_reason(error: &str, failures: u32) -> String {
    let turns = if failures == 1 {
        "1 tour en échec".to_string()
    } else {
        format!("{failures} tours en échec d'affilée")
    };
    format!(
        "En pause après {turns} : {}. Envoyez `/goal resume` pour réessayer.",
        short_error(error)
    )
}

fn short_error(error: &str) -> String {
    let line = error.trim();
    if line.chars().count() <= ERROR_CHARS {
        return line.to_string();
    }
    let cut: String = line.chars().take(ERROR_CHARS).collect();
    format!("{cut}…")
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
    fn reasons_are_short_and_readable() {
        let long = "x".repeat(1_000);
        let waiting = waiting_reason(&long, 2, 10, Duration::from_secs(90));
        assert!(waiting.starts_with("Tour en échec (2/10), nouvelle tentative dans 1 min 30 s : "));
        assert!(waiting.ends_with('…'));
        assert!(waiting.chars().count() < 400);
        assert_eq!(
            paused_reason("HTTP 429", 1),
            "En pause après 1 tour en échec : HTTP 429. Envoyez `/goal resume` pour réessayer."
        );
        assert!(
            paused_reason("HTTP 503", 11).starts_with("En pause après 11 tours en échec d'affilée")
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
