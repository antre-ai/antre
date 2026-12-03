/// Emulator and desktop previews (`[tools.emulators]`, `[tools.desktop]`).
///
/// ```toml
/// [tools.emulators]
/// enabled = true
/// # android = true
/// # ios = true
/// # adb_path = "/opt/android-sdk/platform-tools/adb"
/// # emulator_path = "/opt/android-sdk/emulator/emulator"
/// # idb_path = "/opt/homebrew/bin/idb"
/// # frame_interval_ms = 250
/// # allow_sandboxed_sessions = false
///
/// [tools.desktop]
/// enabled = true
/// apps = ["Simulator"]
/// # allow_input = false
/// # frame_interval_ms = 200
/// # allow_sandboxed_sessions = false
/// ```
use serde::{Deserialize, Serialize};

/// Android emulators and iOS Simulators on the gateway host: the Emulators
/// pane and the agent's `emulator` tool. Off until enabled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct EmulatorsConfig {
    pub enabled: bool,
    /// Offer Android emulators and devices seen by `adb`.
    pub android: bool,
    /// Offer iOS Simulators (macOS only).
    pub ios: bool,
    /// `adb` binary; looked up in the Android SDK and `PATH` when unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adb_path: Option<String>,
    /// `emulator` binary used to boot AVDs; found next to `adb` when unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emulator_path: Option<String>,
    /// `idb` binary for iOS Simulator input; looked up in `PATH` when unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idb_path: Option<String>,
    /// Pause between two frames of the live view, in milliseconds.
    pub frame_interval_ms: u64,
    /// Let sessions that run in a container sandbox use the `emulator` tool.
    pub allow_sandboxed_sessions: bool,
}

impl Default for EmulatorsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            android: true,
            ios: true,
            adb_path: None,
            emulator_path: None,
            idb_path: None,
            frame_interval_ms: 250,
            allow_sandboxed_sessions: false,
        }
    }
}

/// Windows of desktop applications on the gateway host: the Desktop pane
/// and the agent's `desktop` tool. Off until enabled; only windows of the
/// listed apps are ever listed, streamed or driven.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopConfig {
    pub enabled: bool,
    /// Application names (or bundle ids on macOS) whose windows may be
    /// shown. `["*"]` allows every application.
    pub apps: Vec<String>,
    /// Let full-access users and the agent click and type in those windows.
    pub allow_input: bool,
    /// Pause between two frames of the live view, in milliseconds.
    pub frame_interval_ms: u64,
    /// Let sessions that run in a container sandbox use the `desktop` tool.
    pub allow_sandboxed_sessions: bool,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            apps: Vec::new(),
            allow_input: false,
            frame_interval_ms: 200,
            allow_sandboxed_sessions: false,
        }
    }
}

impl DesktopConfig {
    /// Whether windows of `app` (its name or bundle id) may be shown.
    #[must_use]
    pub fn allows_app(&self, name: &str, bundle_id: Option<&str>) -> bool {
        self.apps.iter().any(|allowed| {
            allowed == "*"
                || allowed.eq_ignore_ascii_case(name)
                || bundle_id.is_some_and(|id| allowed.eq_ignore_ascii_case(id))
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn previews_are_off_by_default() {
        assert!(!EmulatorsConfig::default().enabled);
        let desktop = DesktopConfig::default();
        assert!(!desktop.enabled);
        assert!(!desktop.allow_input);
        assert!(!desktop.allows_app("Finder", None));
    }

    #[test]
    fn the_app_allowlist_matches_names_and_bundle_ids() {
        let desktop = DesktopConfig {
            apps: vec!["simulator".into(), "com.example.app".into()],
            ..Default::default()
        };
        assert!(desktop.allows_app("Simulator", Some("com.apple.iphonesimulator")));
        assert!(desktop.allows_app("Example", Some("com.example.app")));
        assert!(!desktop.allows_app("Terminal", Some("com.apple.Terminal")));
        let any = DesktopConfig {
            apps: vec!["*".into()],
            ..Default::default()
        };
        assert!(any.allows_app("Terminal", None));
    }

    #[test]
    fn sections_parse_from_toml() {
        let config: EmulatorsConfig =
            toml::from_str("enabled = true\nios = false\nadb_path = \"/x/adb\"").unwrap();
        assert!(config.enabled && config.android && !config.ios);
        assert_eq!(config.adb_path.as_deref(), Some("/x/adb"));
        assert_eq!(config.frame_interval_ms, 250);
        let desktop: DesktopConfig =
            toml::from_str("enabled = true\napps = [\"Simulator\"]\nallow_input = true").unwrap();
        assert_eq!(desktop.apps, ["Simulator"]);
        assert!(desktop.allow_input);
    }
}
