//! Semantic checks for `[tools.emulators]` and `[tools.desktop]`.

use super::{Diagnostic, Severity};

/// Below this, polling frames costs more than it shows.
const MIN_FRAME_INTERVAL_MS: u64 = 50;

fn push(diagnostics: &mut Vec<Diagnostic>, category: &'static str, path: &str, message: &str) {
    diagnostics.push(Diagnostic {
        severity: Severity::Warning,
        category,
        path: path.into(),
        message: message.into(),
    });
}

pub(super) fn check_previews(
    config: &crate::schema::AntreConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let tools = &config.tools;
    for (path, interval) in [
        (
            "tools.emulators.frame_interval_ms",
            tools.emulators.frame_interval_ms,
        ),
        (
            "tools.desktop.frame_interval_ms",
            tools.desktop.frame_interval_ms,
        ),
    ] {
        if interval < MIN_FRAME_INTERVAL_MS {
            push(
                diagnostics,
                "invalid-value",
                path,
                "frames this close together load the host for little gain; use 50 or more",
            );
        }
    }
    let desktop = &tools.desktop;
    if !desktop.enabled {
        return;
    }
    if desktop.apps.is_empty() {
        push(
            diagnostics,
            "invalid-value",
            "tools.desktop.apps",
            "no application is listed, so the Desktop pane and tool show no window",
        );
    }
    if desktop.apps.iter().any(|app| app == "*") {
        push(
            diagnostics,
            "security",
            "tools.desktop.apps",
            "\"*\" lets the Desktop pane and the agent see every application window",
        );
    }
    if desktop.allow_input && !crate::is_loopback_bind(&config.server.bind) {
        push(
            diagnostics,
            "security",
            "tools.desktop.allow_input",
            "desktop input is reachable from the network: anyone with full access can drive this machine",
        );
    }
}
