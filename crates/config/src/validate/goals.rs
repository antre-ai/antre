//! Semantic checks for `[goals]`.

use super::{Diagnostic, Severity};

fn push(diagnostics: &mut Vec<Diagnostic>, severity: Severity, path: &str, message: String) {
    diagnostics.push(Diagnostic {
        severity,
        category: "invalid-value",
        path: path.into(),
        message,
    });
}

pub(super) fn check_goals(goals: &crate::schema::GoalsConfig, diagnostics: &mut Vec<Diagnostic>) {
    if goals.max_turns_limit == Some(0) {
        push(
            diagnostics,
            Severity::Error,
            "goals.max_turns_limit",
            "goals.max_turns_limit must be at least 1".into(),
        );
    }
    if let (Some(default), Some(limit)) = (goals.default_max_turns, goals.max_turns_limit)
        && default > limit
    {
        push(
            diagnostics,
            Severity::Warning,
            "goals.default_max_turns",
            format!(
                "goals.default_max_turns ({default}) is above goals.max_turns_limit ({limit}); the limit wins"
            ),
        );
    }
    if goals
        .check_model
        .as_deref()
        .is_some_and(|model| model.trim().is_empty())
    {
        push(
            diagnostics,
            Severity::Warning,
            "goals.check_model",
            "goals.check_model is empty; remove it to use the default model".into(),
        );
    }
    if goals.error_retry_max_secs < goals.error_retry_initial_secs {
        push(
            diagnostics,
            Severity::Warning,
            "goals.error_retry_max_secs",
            format!(
                "goals.error_retry_max_secs ({}) is below goals.error_retry_initial_secs ({}); every retry waits the initial delay",
                goals.error_retry_max_secs, goals.error_retry_initial_secs
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use {super::*, crate::schema::GoalsConfig};

    fn paths(goals: &GoalsConfig) -> Vec<String> {
        let mut diagnostics = Vec::new();
        check_goals(goals, &mut diagnostics);
        diagnostics
            .into_iter()
            .map(|diagnostic| diagnostic.path)
            .collect()
    }

    #[test]
    fn defaults_are_clean() {
        assert!(paths(&GoalsConfig::default()).is_empty());
    }

    #[test]
    fn retry_cap_below_the_first_delay_is_reported() {
        let goals = GoalsConfig {
            error_retry_initial_secs: 60,
            error_retry_max_secs: 10,
            ..GoalsConfig::default()
        };
        assert_eq!(paths(&goals), vec!["goals.error_retry_max_secs"]);
    }

    #[test]
    fn suspicious_values_are_reported() {
        let goals = GoalsConfig {
            default_max_turns: Some(500),
            max_turns_limit: Some(200),
            check_model: Some(" ".into()),
            ..GoalsConfig::default()
        };
        assert_eq!(paths(&goals), vec![
            "goals.default_max_turns",
            "goals.check_model"
        ]);
        let zero = GoalsConfig {
            max_turns_limit: Some(0),
            default_max_turns: Some(0),
            ..GoalsConfig::default()
        };
        assert_eq!(paths(&zero), vec!["goals.max_turns_limit"]);
    }
}
