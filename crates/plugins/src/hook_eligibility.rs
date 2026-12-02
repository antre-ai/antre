//! Hook eligibility checks.
//!
//! Before loading a hook, validate its requirements against the current
//! system environment.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use crate::hook_metadata::HookMetadata;

/// Result of eligibility checks.
#[derive(Debug, Clone)]
pub struct EligibilityResult {
    pub eligible: bool,
    pub missing_os: bool,
    pub missing_bins: Vec<String>,
    pub missing_env: Vec<String>,
    pub missing_config: Vec<String>,
}

/// Check whether a hook's requirements are met on the current system.
pub fn check_hook_eligibility(metadata: &HookMetadata) -> EligibilityResult {
    let mut result = EligibilityResult {
        eligible: true,
        missing_os: false,
        missing_bins: Vec::new(),
        missing_env: Vec::new(),
        missing_config: Vec::new(),
    };

    // OS check
    if !metadata.requires.os.is_empty()
        && !metadata
            .requires
            .os
            .iter()
            .any(|os| os == std::env::consts::OS)
    {
        result.missing_os = true;
        result.eligible = false;
    }

    // Binary check
    for bin in &metadata.requires.bins {
        if !bin_exists(bin) {
            result.missing_bins.push(bin.clone());
            result.eligible = false;
        }
    }

    // Environment variable check
    for var in &metadata.requires.env {
        if std::env::var(var).is_err() {
            result.missing_env.push(var.clone());
            result.eligible = false;
        }
    }

    // Config check is skipped for now (requires AntreConfig access).
    // We leave missing_config empty; gateway wiring can add this later.

    result
}

/// Interpreters whose first argument is the script they run.
const INTERPRETERS: &[&str] = &[
    "sh", "bash", "zsh", "dash", "python", "python3", "node", "deno", "bun", "ruby", "perl",
];

/// The script a hook command runs by path, when that file does not exist.
///
/// Looks at the first word, or the second after an interpreter such as
/// `bash`, and only at words holding a `/`: a bare program name is looked up
/// on `PATH` at run time. `$VAR` and `${VAR}` are expanded from `env`;
/// relative paths resolve against `base_dir`, and are not checked without one.
#[must_use]
pub fn missing_command_file(
    command: &str,
    base_dir: Option<&Path>,
    env: &HashMap<String, String>,
) -> Option<String> {
    let words = shell_words::split(command).ok()?;
    let mut words = words.iter();
    let first = words.next()?;
    let program = Path::new(first.as_str())
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let script = if !first.contains('/') && INTERPRETERS.contains(&program) {
        words.find(|word| !word.starts_with('-'))?
    } else {
        first
    };
    if !script.contains('/') {
        return None;
    }
    let expanded = expand_vars(script, env)?;
    let path = resolve(&expanded, base_dir)?;
    (!path.exists()).then(|| script.clone())
}

fn expand_vars(word: &str, env: &HashMap<String, String>) -> Option<String> {
    let mut out = String::with_capacity(word.len());
    let mut rest = word;
    while let Some(start) = rest.find('$') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let (name, tail) = if let Some(braced) = after.strip_prefix('{') {
            let end = braced.find('}')?;
            (&braced[..end], &braced[end + 1..])
        } else {
            let end = after
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(after.len());
            (&after[..end], &after[end..])
        };
        let value = env
            .get(name)
            .cloned()
            .or_else(|| std::env::var(name).ok())?;
        out.push_str(&value);
        rest = tail;
    }
    out.push_str(rest);
    Some(out)
}

fn resolve(path: &str, base_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(home_relative) = path.strip_prefix("~/") {
        return std::env::var_os("HOME").map(|home| PathBuf::from(home).join(home_relative));
    }
    let path = Path::new(path);
    if path.is_absolute() {
        return Some(path.to_path_buf());
    }
    base_dir.map(|dir| dir.join(path))
}

/// Check if a binary exists on PATH.
fn bin_exists(name: &str) -> bool {
    std::process::Command::new("which")
        .arg(name)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        crate::hook_metadata::{HookMetadata, HookRequirements},
    };

    fn minimal_metadata() -> HookMetadata {
        HookMetadata {
            name: "test".into(),
            description: String::new(),
            emoji: None,
            events: vec![],
            command: None,
            timeout: 10,
            priority: 0,
            env: Default::default(),
            requires: HookRequirements::default(),
        }
    }

    #[test]
    fn no_requirements_is_eligible() {
        let result = check_hook_eligibility(&minimal_metadata());
        assert!(result.eligible);
    }

    #[test]
    fn wrong_os_is_ineligible() {
        let mut meta = minimal_metadata();
        meta.requires.os = vec!["nonexistent-os".into()];
        let result = check_hook_eligibility(&meta);
        assert!(!result.eligible);
        assert!(result.missing_os);
    }

    #[test]
    fn current_os_is_eligible() {
        let mut meta = minimal_metadata();
        meta.requires.os = vec![std::env::consts::OS.into()];
        let result = check_hook_eligibility(&meta);
        assert!(!result.missing_os);
    }

    #[test]
    fn missing_bin_is_ineligible() {
        let mut meta = minimal_metadata();
        meta.requires.bins = vec!["nonexistent_binary_xyz_12345".into()];
        let result = check_hook_eligibility(&meta);
        assert!(!result.eligible);
        assert_eq!(result.missing_bins, vec!["nonexistent_binary_xyz_12345"]);
    }

    #[test]
    fn missing_env_is_ineligible() {
        let mut meta = minimal_metadata();
        meta.requires.env = vec!["ANTRE_TEST_NONEXISTENT_VAR_XYZ".into()];
        let result = check_hook_eligibility(&meta);
        assert!(!result.eligible);
        assert_eq!(result.missing_env, vec!["ANTRE_TEST_NONEXISTENT_VAR_XYZ"]);
    }

    #[test]
    fn present_env_is_eligible() {
        // PATH always exists.
        let mut meta = minimal_metadata();
        meta.requires.env = vec!["PATH".into()];
        let result = check_hook_eligibility(&meta);
        assert!(result.missing_env.is_empty());
    }

    #[test]
    fn a_missing_script_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("present.sh"), "#!/bin/sh\n").unwrap();
        let env = HashMap::from([(
            "CLAUDE_PLUGIN_ROOT".to_string(),
            dir.path().display().to_string(),
        )]);
        let check = |command: &str| missing_command_file(command, Some(dir.path()), &env);

        assert_eq!(check("./handler.sh --strict"), Some("./handler.sh".into()));
        assert_eq!(check("bash -e ./handler.sh"), Some("./handler.sh".into()));
        assert_eq!(
            check("${CLAUDE_PLUGIN_ROOT}/hooks/guard.py"),
            Some("${CLAUDE_PLUGIN_ROOT}/hooks/guard.py".into())
        );
        assert_eq!(check("./present.sh"), None);
        assert_eq!(check("sh present.sh"), None);
        assert_eq!(check("$CLAUDE_PLUGIN_ROOT/present.sh"), None);
        assert_eq!(check("jq -r .tool_name"), None);
        assert_eq!(check("echo ok"), None);
    }

    #[test]
    fn relative_scripts_are_not_checked_without_a_directory() {
        assert_eq!(
            missing_command_file("./handler.sh", None, &HashMap::new()),
            None
        );
        assert_eq!(
            missing_command_file("/nonexistent/antre/handler.sh", None, &HashMap::new()),
            Some("/nonexistent/antre/handler.sh".into())
        );
    }
}
