//! Semantic checks for `[delegation]`.

use super::{Diagnostic, Severity};

fn push(diagnostics: &mut Vec<Diagnostic>, severity: Severity, path: &str, message: String) {
    diagnostics.push(Diagnostic {
        severity,
        category: "invalid-value",
        path: path.into(),
        message,
    });
}

pub(super) fn check_delegation(
    config: &crate::schema::AntreConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let delegation = &config.delegation;
    if delegation.max_attempts == 0 {
        push(
            diagnostics,
            Severity::Warning,
            "delegation.max_attempts",
            "delegation.max_attempts is 0; it counts as 1, so interrupted tasks are never resumed"
                .into(),
        );
    }
    if delegation.keep_finished_days == 0 {
        push(
            diagnostics,
            Severity::Warning,
            "delegation.keep_finished_days",
            "delegation.keep_finished_days is 0; finished tasks are kept 1 day".into(),
        );
    }
    if !delegation.persist && delegation.resume_on_restart {
        push(
            diagnostics,
            Severity::Info,
            "delegation.resume_on_restart",
            "delegation.resume_on_restart has no effect while delegation.persist is false".into(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(config: &crate::schema::AntreConfig) -> Vec<String> {
        let mut diagnostics = Vec::new();
        check_delegation(config, &mut diagnostics);
        diagnostics
            .into_iter()
            .map(|diagnostic| diagnostic.path)
            .collect()
    }

    #[test]
    fn defaults_are_clean() {
        assert!(paths(&crate::schema::AntreConfig::default()).is_empty());
    }

    #[test]
    fn suspicious_values_are_reported() {
        let mut config = crate::schema::AntreConfig::default();
        config.delegation.max_attempts = 0;
        config.delegation.persist = false;
        assert_eq!(paths(&config), vec![
            "delegation.max_attempts",
            "delegation.resume_on_restart",
        ]);
    }
}
