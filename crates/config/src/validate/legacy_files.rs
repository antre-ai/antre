//! Warn about JSON and YAML files that Antre now reads as TOML.

use std::path::Path;

use super::{Diagnostic, Severity};

/// Legacy files left where a TOML file is expected. Each one is converted
/// the next time Antre reads it.
pub(super) fn check_legacy_files(
    config_dir: Option<&Path>,
    data_dir: &Path,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let config_targets = config_dir
        .map(|dir| dir.join(crate::human_file::OAUTH_PROVIDERS_FILE))
        .into_iter();
    let data_targets = std::iter::once(crate::human_file::mcp_servers_path(data_dir));
    for target in config_targets.chain(data_targets) {
        let legacy = crate::human_file::legacy_json_path(&target);
        if legacy.exists() && !target.exists() {
            diagnostics.push(deprecated(&legacy, &target));
        }
    }
}

/// `config_version` older or newer than this build.
pub(super) fn check_config_version(version: u32, diagnostics: &mut Vec<Diagnostic>) {
    let current = crate::migrate::CURRENT_VERSION;
    let (severity, message) = match version.cmp(&current) {
        std::cmp::Ordering::Equal => return,
        std::cmp::Ordering::Less => (
            Severity::Info,
            format!(
                "config_version {version} is older than {current}; Antre migrates the file on next startup (or run `antre config migrate`)"
            ),
        ),
        std::cmp::Ordering::Greater => (
            Severity::Warning,
            format!(
                "config_version {version} was written by a newer Antre (this build knows {current}); settings it added may be ignored"
            ),
        ),
    };
    diagnostics.push(Diagnostic {
        severity,
        category: "config-version",
        path: crate::migrate::VERSION_KEY.into(),
        message,
    });
}

/// A config file in YAML or JSON: deprecated, converted at next startup.
pub(super) fn deprecated_config_format(path: &Path) -> Diagnostic {
    deprecated(path, &path.with_extension("toml"))
}

fn deprecated(legacy: &Path, target: &Path) -> Diagnostic {
    Diagnostic {
        severity: Severity::Warning,
        category: "deprecated",
        path: String::new(),
        message: format!(
            "{} uses a deprecated format; Antre converts it to {} on next startup",
            legacy.display(),
            target.display()
        ),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn leftover_json_files_are_reported_once_converted_ones_are_not() {
        let config = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let mut diagnostics = Vec::new();
        check_legacy_files(Some(config.path()), data.path(), &mut diagnostics);
        assert!(diagnostics.is_empty());

        std::fs::write(config.path().join("oauth_providers.json"), "{}").unwrap();
        std::fs::write(data.path().join("mcp-servers.json"), "{}").unwrap();
        check_legacy_files(Some(config.path()), data.path(), &mut diagnostics);
        assert_eq!(diagnostics.len(), 2);
        assert!(diagnostics.iter().all(|d| d.category == "deprecated"));

        diagnostics.clear();
        std::fs::write(data.path().join("mcp-servers.toml"), "").unwrap();
        check_legacy_files(None, data.path(), &mut diagnostics);
        assert!(diagnostics.is_empty());
    }

    #[test]
    fn yaml_config_is_validated_after_conversion() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.yaml");
        std::fs::write(&path, "server:\n  port: 4321\n").unwrap();
        let result = crate::validate::validate(Some(&path));
        assert!(
            result
                .diagnostics
                .iter()
                .any(|d| d.category == "deprecated" && d.message.contains("antre.toml"))
        );
        assert!(
            !result.diagnostics.iter().any(|d| d.category == "syntax"),
            "{:?}",
            result.diagnostics
        );
        assert!(path.exists(), "validation never converts files");
    }

    #[test]
    fn config_version_mismatch_is_reported() {
        let current = crate::migrate::CURRENT_VERSION;
        let mut diagnostics = Vec::new();
        check_config_version(current, &mut diagnostics);
        assert!(diagnostics.is_empty());
        check_config_version(0, &mut diagnostics);
        check_config_version(current + 1, &mut diagnostics);
        assert_eq!(diagnostics[0].severity, Severity::Info);
        assert_eq!(diagnostics[1].severity, Severity::Warning);
    }
}
