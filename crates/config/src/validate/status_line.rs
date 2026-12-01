//! Semantic checks for `[status_line]`.

use super::{Diagnostic, Severity};

pub(super) fn check_status_line(
    status_line: &crate::schema::StatusLineConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut push = |path: &str, message: &str| {
        diagnostics.push(Diagnostic {
            severity: Severity::Error,
            category: "invalid-value",
            path: path.into(),
            message: message.into(),
        });
    };
    if status_line.refresh_interval_secs == Some(0) {
        push(
            "status_line.refresh_interval_secs",
            "status_line.refresh_interval_secs must be at least 1",
        );
    }
    if status_line.timeout_ms == 0 {
        push(
            "status_line.timeout_ms",
            "status_line.timeout_ms must be at least 1",
        );
    }
}

#[cfg(test)]
mod tests {
    use {super::*, crate::schema::StatusLineConfig};

    fn paths(status_line: &StatusLineConfig) -> Vec<String> {
        let mut diagnostics = Vec::new();
        check_status_line(status_line, &mut diagnostics);
        diagnostics.into_iter().map(|d| d.path).collect()
    }

    #[test]
    fn defaults_are_valid() {
        assert!(paths(&StatusLineConfig::default()).is_empty());
    }

    #[test]
    fn zero_interval_and_timeout_are_errors() {
        let config = StatusLineConfig {
            refresh_interval_secs: Some(0),
            timeout_ms: 0,
            ..Default::default()
        };
        assert_eq!(paths(&config), vec![
            "status_line.refresh_interval_secs",
            "status_line.timeout_ms"
        ]);
    }
}
