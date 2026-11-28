//! `antre.yaml`, `antre.yml` and `antre.json` are deprecated. Startup
//! converts the one in use to `antre.toml` once and keeps the original as
//! `<name>.bak`.

use {
    std::path::{Path, PathBuf},
    tracing::warn,
};

use super::config_io::{parse_config, parse_config_value};

pub(crate) fn is_toml(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("toml"))
}

pub(super) fn warn_deprecated_format(path: &Path) {
    if !is_toml(path) {
        warn!(
            path = %path.display(),
            "YAML and JSON config files are deprecated: restart Antre to convert it to TOML"
        );
    }
}

/// Convert the text of a YAML or JSON config file to TOML, checking that the
/// result still parses as a config.
pub(crate) fn config_to_toml(raw: &str, path: &Path) -> crate::Result<String> {
    let mut value = parse_config_value(raw, path)?;
    crate::human_file::strip_nulls(&mut value);
    let body = toml::to_string_pretty(&value)?;
    parse_config(&body, &path.with_extension("toml"))?;
    Ok(body)
}

/// Convert a YAML or JSON config file to TOML next to it.
///
/// Returns the new path, or `None` when `path` is already TOML or a TOML file
/// already sits next to it. `${VAR}` references are kept as written.
pub(super) fn migrate_config_format(path: &Path) -> crate::Result<Option<PathBuf>> {
    if is_toml(path) {
        return Ok(None);
    }
    let target = path.with_extension("toml");
    if target.exists() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(path)?;
    let body = config_to_toml(&raw, path)?;

    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let header = format!("# Converted from {name}; the original is kept as {name}.bak.\n\n");
    crate::human_file::write_atomic(&target, &format!("{header}{body}"))?;
    let backup = crate::human_file::backup_path(path);
    std::fs::rename(path, &backup)?;
    warn!(
        legacy = %path.display(),
        target = %target.display(),
        backup = %backup.display(),
        "YAML and JSON config files are deprecated: converted to TOML"
    );
    Ok(Some(target))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn yaml_config_becomes_toml_with_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.yaml");
        std::fs::write(
            &path,
            "server:\n  port: 4321\nproviders:\n  anthropic:\n    api_key: ${ANTHROPIC_API_KEY}\n",
        )
        .unwrap();

        let target = migrate_config_format(&path).unwrap().unwrap();
        assert_eq!(target, tmp.path().join("antre.toml"));
        assert!(!path.exists());
        assert!(tmp.path().join("antre.yaml.bak").exists());

        let text = std::fs::read_to_string(&target).unwrap();
        assert!(text.starts_with("# Converted from antre.yaml"));
        assert!(text.contains("${ANTHROPIC_API_KEY}"), "{text}");
        let config = parse_config(&text, &target).unwrap();
        assert_eq!(config.server.port, 4321);

        assert!(migrate_config_format(&target).unwrap().is_none());
    }

    #[test]
    fn json_config_with_nulls_converts() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.json");
        std::fs::write(&path, r#"{"server":{"port":5555,"bind":null}}"#).unwrap();
        let target = migrate_config_format(&path).unwrap().unwrap();
        let text = std::fs::read_to_string(&target).unwrap();
        assert_eq!(parse_config(&text, &target).unwrap().server.port, 5555);
    }

    #[test]
    fn existing_toml_blocks_conversion_and_bad_files_stay() {
        let tmp = tempfile::tempdir().unwrap();
        let yaml = tmp.path().join("antre.yaml");
        std::fs::write(&yaml, "server:\n  port: 1\n").unwrap();
        std::fs::write(tmp.path().join("antre.toml"), "").unwrap();
        assert!(migrate_config_format(&yaml).unwrap().is_none());
        assert!(yaml.exists());

        let json = tmp.path().join("other.json");
        std::fs::write(&json, "{not json").unwrap();
        assert!(migrate_config_format(&json).is_err());
        assert!(json.exists());
        assert!(!tmp.path().join("other.toml").exists());
    }
}
