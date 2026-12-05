//! `[goals]`: `/goal`, a session goal the agent keeps working toward across
//! turns until it is met, blocked, stopped or out of budget.

use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Session goal settings. Read each time a goal turn ends, so changes apply
/// on save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GoalsConfig {
    /// Allow `/goal`. Off, the command refuses and active goals stop being
    /// pursued.
    pub enabled: bool,
    /// Turns a goal may use when `/goal` does not say. Unset, a goal runs
    /// until it is met, blocked or stopped.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_max_turns: Option<u32>,
    /// Highest turn budget a goal may ask for. Unset, no cap.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_turns_limit: Option<u32>,
    /// Model that checks progress after each turn. Unset uses the catalog's
    /// utility model for the session's provider, then the session's model.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check_model: Option<String>,
    /// Post a message to the session's channel when a goal is met, blocked
    /// or out of budget.
    pub notify_channel: bool,
    /// Send a push notification for the same events.
    pub notify_push: bool,
    /// Longest run of a goal's validation command (`/goal --check`).
    pub check_timeout_secs: u64,
    /// Characters of the validation command's output kept, from the end.
    pub check_output_chars: usize,
    /// Failed goal turns in a row (provider errors the run could not recover
    /// from) retried before the goal pauses. 0 pauses on the first failure.
    pub error_retries: u32,
    /// Wait before retrying the first failed turn; each retry doubles it.
    pub error_retry_initial_secs: u64,
    /// Upper bound of the wait between retries.
    pub error_retry_max_secs: u64,
}

impl Default for GoalsConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            default_max_turns: None,
            max_turns_limit: None,
            check_model: None,
            notify_channel: true,
            notify_push: true,
            check_timeout_secs: 300,
            check_output_chars: 4_000,
            error_retries: 10,
            error_retry_initial_secs: 30,
            error_retry_max_secs: 1_800,
        }
    }
}

impl GoalsConfig {
    /// The turn budget for a goal: `requested`, else the default, capped by
    /// `max_turns_limit`, and at least one turn. `None` means no budget.
    #[must_use]
    pub fn turn_budget(&self, requested: Option<u32>) -> Option<u32> {
        let budget = requested.or(self.default_max_turns);
        let capped = match (budget, self.max_turns_limit) {
            (Some(budget), Some(limit)) => Some(budget.min(limit)),
            (budget, None) => budget,
            (None, limit) => limit,
        };
        capped.map(|turns| turns.max(1))
    }

    /// Wait before retrying after the `failures`-th failed turn in a row, or
    /// `None` once `error_retries` is used up and the goal should pause.
    #[must_use]
    pub fn error_retry_delay(&self, failures: u32) -> Option<Duration> {
        if failures == 0 || failures > self.error_retries {
            return None;
        }
        let initial = self.error_retry_initial_secs.max(1);
        let max = self.error_retry_max_secs.max(initial);
        let factor = 1_u64.checked_shl(failures - 1).unwrap_or(u64::MAX);
        Some(Duration::from_secs(initial.saturating_mul(factor).min(max)))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn no_turn_budget_by_default() {
        let config = GoalsConfig::default();
        assert_eq!(config.turn_budget(None), None);
        assert_eq!(config.turn_budget(Some(5)), Some(5));
        assert_eq!(config.turn_budget(Some(10_000)), Some(10_000));
    }

    #[test]
    fn turn_budget_is_capped_and_never_zero() {
        let config = GoalsConfig {
            default_max_turns: Some(20),
            max_turns_limit: Some(200),
            ..GoalsConfig::default()
        };
        assert_eq!(config.turn_budget(None), Some(20));
        assert_eq!(config.turn_budget(Some(5)), Some(5));
        assert_eq!(config.turn_budget(Some(10_000)), Some(200));
        assert_eq!(config.turn_budget(Some(0)), Some(1));
    }

    #[test]
    fn limit_alone_caps_goals_without_a_budget() {
        let config = GoalsConfig {
            max_turns_limit: Some(50),
            ..GoalsConfig::default()
        };
        assert_eq!(config.turn_budget(None), Some(50));
        assert_eq!(config.turn_budget(Some(80)), Some(50));
    }

    #[test]
    fn check_model_round_trips() {
        let parsed: GoalsConfig = toml::from_str("check_model = \"openai::gpt-5-mini\"\n").unwrap();
        assert_eq!(parsed.check_model.as_deref(), Some("openai::gpt-5-mini"));
        assert!(parsed.enabled);
        assert_eq!(parsed.check_timeout_secs, 300);
    }

    #[test]
    fn error_retries_back_off_exponentially_up_to_the_cap() {
        let config = GoalsConfig::default();
        let delays: Vec<u64> = (1..=10)
            .map(|failures| config.error_retry_delay(failures).unwrap().as_secs())
            .collect();
        assert_eq!(delays, [
            30, 60, 120, 240, 480, 960, 1_800, 1_800, 1_800, 1_800
        ]);
        assert_eq!(config.error_retry_delay(11), None);
        assert_eq!(config.error_retry_delay(0), None);
    }

    #[test]
    fn error_retries_are_configurable() {
        let parsed: GoalsConfig = toml::from_str(
            "error_retries = 3\nerror_retry_initial_secs = 5\nerror_retry_max_secs = 12\n",
        )
        .unwrap();
        assert_eq!(parsed.error_retry_delay(1), Some(Duration::from_secs(5)));
        assert_eq!(parsed.error_retry_delay(2), Some(Duration::from_secs(10)));
        assert_eq!(parsed.error_retry_delay(3), Some(Duration::from_secs(12)));
        assert_eq!(parsed.error_retry_delay(4), None);
        let never: GoalsConfig = toml::from_str("error_retries = 0\n").unwrap();
        assert_eq!(never.error_retry_delay(1), None);
    }

    #[test]
    fn huge_failure_counts_do_not_overflow() {
        let config = GoalsConfig {
            error_retries: u32::MAX,
            ..GoalsConfig::default()
        };
        assert_eq!(
            config.error_retry_delay(200),
            Some(Duration::from_secs(1_800))
        );
    }

    #[test]
    fn validation_limits_are_configurable() {
        let parsed: GoalsConfig =
            toml::from_str("check_timeout_secs = 60\ncheck_output_chars = 500\n").unwrap();
        assert_eq!(parsed.check_timeout_secs, 60);
        assert_eq!(parsed.check_output_chars, 500);
    }
}
