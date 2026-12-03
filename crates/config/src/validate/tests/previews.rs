use super::*;

fn preview_paths(toml: &str) -> Vec<(Severity, String, &'static str)> {
    validate_toml_str(toml)
        .diagnostics
        .into_iter()
        .filter(|d| d.path.starts_with("tools.emulators") || d.path.starts_with("tools.desktop"))
        .map(|d| (d.severity, d.path, d.category))
        .collect()
}

#[test]
fn preview_sections_are_known() {
    let paths = preview_paths(
        r#"
[tools.emulators]
enabled = true
android = true
ios = false
adb_path = "/opt/sdk/platform-tools/adb"
emulator_path = "/opt/sdk/emulator/emulator"
idb_path = "/opt/homebrew/bin/idb"
frame_interval_ms = 300
allow_sandboxed_sessions = false

[tools.desktop]
enabled = true
apps = ["Simulator"]
allow_input = true
frame_interval_ms = 200
allow_sandboxed_sessions = false
"#,
    );
    assert!(paths.is_empty(), "unexpected diagnostics: {paths:?}");
}

#[test]
fn unknown_preview_keys_are_reported() {
    let paths =
        preview_paths("[tools.desktop]\nenabled = true\napps = [\"X\"]\nallow_everything = true\n");
    assert!(
        paths.iter().any(
            |(_, path, category)| path == "tools.desktop.allow_everything"
                && *category == "unknown-field"
        ),
        "{paths:?}"
    );
}

#[test]
fn risky_desktop_settings_warn() {
    let paths = preview_paths(
        "[server]\nbind = \"0.0.0.0\"\n\n[tools.desktop]\nenabled = true\napps = [\"*\"]\nallow_input = true\n",
    );
    assert!(paths.contains(&(Severity::Warning, "tools.desktop.apps".into(), "security")));
    assert!(paths.contains(&(
        Severity::Warning,
        "tools.desktop.allow_input".into(),
        "security"
    )));
}

#[test]
fn an_empty_allowlist_and_tight_frames_warn() {
    let paths = preview_paths(
        "[tools.emulators]\nframe_interval_ms = 10\n\n[tools.desktop]\nenabled = true\n",
    );
    assert!(paths.contains(&(
        Severity::Warning,
        "tools.emulators.frame_interval_ms".into(),
        "invalid-value"
    )));
    assert!(paths.contains(&(
        Severity::Warning,
        "tools.desktop.apps".into(),
        "invalid-value"
    )));
}

#[test]
fn disabled_desktop_is_quiet() {
    assert!(preview_paths("[tools.desktop]\napps = [\"*\"]\nallow_input = true\n").is_empty());
}
