//! `[goals]`: `/goal`, a session goal the agent keeps working toward across
//! turns until it is met, blocked, stopped or out of budget.

use serde::{Deserialize, Serialize};

/// Session goal settings. Read each time a goal turn ends, so changes apply
/// on save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GoalsConfig {
    /// Allow `/goal`. Off, the command refuses and active goals stop being
    /// pursued.
    pub enabled: bool,
    /// Turns a goal may use when `/goal` does not say.
    pub default_max_turns: u32,
    /// Highest turn budget a goal may ask for.
    pub max_turns_limit: u32,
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
}

impl Default for GoalsConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            default_max_turns: 20,
            max_turns_limit: 200,
            check_model: None,
            notify_channel: true,
            notify_push: true,
            check_timeout_secs: 300,
            check_output_chars: 4_000,
        }
    }
}

impl GoalsConfig {
    /// The turn budget for a goal: `requested`, else the default, capped by
    /// `max_turns_limit`, and at least one turn.
    #[must_use]
    pub fn turn_budget(&self, requested: Option<u32>) -> u32 {
        requested
            .unwrap_or(self.default_max_turns)
            .min(self.max_turns_limit)
            .max(1)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn turn_budget_is_capped_and_never_zero() {
        let config = GoalsConfig::default();
        assert_eq!(config.turn_budget(None), 20);
        assert_eq!(config.turn_budget(Some(5)), 5);
        assert_eq!(config.turn_budget(Some(10_000)), 200);
        assert_eq!(config.turn_budget(Some(0)), 1);
    }

    #[test]
    fn check_model_round_trips() {
        let parsed: GoalsConfig = toml::from_str("check_model = \"openai::gpt-5-mini\"\n").unwrap();
        assert_eq!(parsed.check_model.as_deref(), Some("openai::gpt-5-mini"));
        assert!(parsed.enabled);
        assert_eq!(parsed.check_timeout_secs, 300);
    }

    #[test]
    fn validation_limits_are_configurable() {
        let parsed: GoalsConfig =
            toml::from_str("check_timeout_secs = 60\ncheck_output_chars = 500\n").unwrap();
        assert_eq!(parsed.check_timeout_secs, 60);
        assert_eq!(parsed.check_output_chars, 500);
    }
}
