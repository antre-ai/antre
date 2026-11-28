//! Files people write are TOML. Older releases kept some of them as JSON:
//! reading one of those converts it once, keeps the original as
//! `<name>.json.bak`, and logs a deprecation warning.

use std::path::{Path, PathBuf};

use {
    serde::{Serialize, de::DeserializeOwned},
    tracing::{info, warn},
};

use crate::{Error, Result};

/// Suffix appended to a legacy file once it has been migrated.
pub const MIGRATED_SUFFIX: &str = "bak";
/// MCP servers added from the UI, the CLI or an import, under `data_dir()`.
pub const MCP_SERVERS_FILE: &str = "mcp-servers.toml";
/// OAuth provider overrides, under `config_dir()`.
pub const OAUTH_PROVIDERS_FILE: &str = "oauth_providers.toml";

/// `mcp-servers.toml` under `data_dir`.
#[must_use]
pub fn mcp_servers_path(data_dir: &Path) -> PathBuf {
    data_dir.join(MCP_SERVERS_FILE)
}

/// The JSON file an older release used in place of `toml_path`.
#[must_use]
pub fn legacy_json_path(toml_path: &Path) -> PathBuf {
    toml_path.with_extension("json")
}

/// Where a loaded file came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// Neither the TOML file nor its legacy JSON file exists.
    Missing,
    /// The TOML file.
    Toml,
    /// The legacy JSON file, now converted to the TOML file.
    Migrated,
    /// The legacy JSON file, which could not be converted. It stays in use.
    LegacyJson,
}

/// Load `toml_path`, migrating its legacy JSON sibling when only that exists.
///
/// Returns `None` when neither file exists.
pub fn load<T: DeserializeOwned>(toml_path: &Path) -> Result<Option<T>> {
    load_with_origin(toml_path).map(|(value, _)| value)
}

/// [`load`], also saying where the value came from.
pub fn load_with_origin<T: DeserializeOwned>(toml_path: &Path) -> Result<(Option<T>, Origin)> {
    if toml_path.exists() {
        let raw = read(toml_path)?;
        return Ok((Some(parse_toml(&raw, toml_path)?), Origin::Toml));
    }
    let legacy = legacy_json_path(toml_path);
    if !legacy.exists() {
        return Ok((None, Origin::Missing));
    }
    let raw = read(&legacy)?;
    let value: T = serde_json::from_str(&raw)
        .map_err(|error| Error::external(format!("failed to parse {}", legacy.display()), error))?;
    match migrate_json_file(&legacy, toml_path, &raw) {
        Ok(()) => Ok((Some(value), Origin::Migrated)),
        Err(error) => {
            warn!(
                legacy = %legacy.display(),
                target = %toml_path.display(),
                %error,
                "deprecated JSON file still in use: converting it to TOML failed"
            );
            Ok((Some(value), Origin::LegacyJson))
        },
    }
}

/// Read without side effects: the TOML file, else its legacy JSON sibling.
/// For validation and diagnostics, which must not migrate anything.
#[must_use]
pub fn peek<T: DeserializeOwned>(toml_path: &Path) -> Option<T> {
    if let Ok(raw) = std::fs::read_to_string(toml_path) {
        return toml::from_str(&raw).ok();
    }
    let raw = std::fs::read_to_string(legacy_json_path(toml_path)).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Write `value` to `path` as TOML, through a temporary file so a crash
/// never leaves a truncated file behind.
pub fn save<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let body = toml::to_string_pretty(value)?;
    write_atomic(path, &body)
}

/// Convert JSON text to TOML text. JSON `null`s are dropped, since TOML has
/// no null; every other value keeps its key.
pub fn json_to_toml(raw: &str) -> Result<String> {
    let mut value: serde_json::Value = serde_json::from_str(raw)?;
    strip_nulls(&mut value);
    if !value.is_object() {
        return Err(Error::message("only a JSON object can become a TOML file"));
    }
    Ok(toml::to_string_pretty(&value)?)
}

fn migrate_json_file(legacy: &Path, toml_path: &Path, raw: &str) -> Result<()> {
    let body = json_to_toml(raw)?;
    write_atomic(toml_path, &body)?;
    let backup = backup_path(legacy);
    std::fs::rename(legacy, &backup)?;
    warn!(
        legacy = %legacy.display(),
        target = %toml_path.display(),
        backup = %backup.display(),
        "JSON config files are deprecated: converted to TOML"
    );
    Ok(())
}

/// `<file>.bak` next to `path`.
#[must_use]
pub fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".");
    name.push(MIGRATED_SUFFIX);
    path.with_file_name(name)
}

pub(crate) fn strip_nulls(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            map.retain(|_, item| !item.is_null());
            map.values_mut().for_each(strip_nulls);
        },
        serde_json::Value::Array(items) => {
            items.retain(|item| !item.is_null());
            items.iter_mut().for_each(strip_nulls);
        },
        _ => {},
    }
}

fn read(path: &Path) -> Result<String> {
    std::fs::read_to_string(path)
        .map_err(|error| Error::external(format!("failed to read {}", path.display()), error))
}

fn parse_toml<T: DeserializeOwned>(raw: &str, path: &Path) -> Result<T> {
    toml::from_str(raw)
        .map_err(|error| Error::external(format!("failed to parse {}", path.display()), error))
}

pub(crate) fn write_atomic(path: &Path, body: &str) -> Result<()> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let tmp = tempfile::NamedTempFile::new_in(parent)?;
    std::fs::write(tmp.path(), body)?;
    tmp.persist(path).map_err(|error| error.error)?;
    info!(path = %path.display(), "saved");
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::collections::BTreeMap;

    use serde::Deserialize;

    use super::*;

    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct Doc {
        #[serde(default)]
        servers: BTreeMap<String, Entry>,
    }

    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct Entry {
        command: String,
        #[serde(default)]
        args: Vec<String>,
    }

    #[test]
    fn missing_files_load_as_none() {
        let tmp = tempfile::tempdir().unwrap();
        let (doc, origin) = load_with_origin::<Doc>(&tmp.path().join("x.toml")).unwrap();
        assert!(doc.is_none());
        assert_eq!(origin, Origin::Missing);
    }

    #[test]
    fn legacy_json_is_migrated_once_and_kept_as_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("mcp-servers.toml");
        std::fs::write(
            legacy_json_path(&path),
            r#"{"servers":{"fs":{"command":"npx","args":["-y","fs"],"note":null,"extra":{"keep":1}}}}"#,
        )
        .unwrap();

        let (doc, origin) = load_with_origin::<Doc>(&path).unwrap();
        assert_eq!(origin, Origin::Migrated);
        assert_eq!(doc.unwrap().servers["fs"].args, vec!["-y", "fs"]);
        assert!(!legacy_json_path(&path).exists());
        assert!(tmp.path().join("mcp-servers.json.bak").exists());

        let toml_text = std::fs::read_to_string(&path).unwrap();
        assert!(toml_text.contains("[servers.fs"), "{toml_text}");
        assert!(
            toml_text.contains("keep = 1"),
            "unknown keys survive: {toml_text}"
        );

        let (_, origin) = load_with_origin::<Doc>(&path).unwrap();
        assert_eq!(origin, Origin::Toml);
    }

    #[test]
    fn toml_wins_over_a_leftover_json_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.toml");
        save(&path, &Doc {
            servers: BTreeMap::from([("t".into(), Entry {
                command: "toml".into(),
                args: vec![],
            })]),
        })
        .unwrap();
        std::fs::write(
            legacy_json_path(&path),
            r#"{"servers":{"j":{"command":"json"}}}"#,
        )
        .unwrap();
        let doc: Doc = load(&path).unwrap().unwrap();
        assert!(doc.servers.contains_key("t"));
        assert!(!doc.servers.contains_key("j"));
        assert!(legacy_json_path(&path).exists());
    }

    #[test]
    fn malformed_json_is_an_error_and_is_left_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.toml");
        std::fs::write(legacy_json_path(&path), "{oops").unwrap();
        assert!(load::<Doc>(&path).is_err());
        assert!(legacy_json_path(&path).exists());
        assert!(!path.exists());
    }

    #[test]
    fn json_to_toml_rejects_non_objects() {
        assert!(json_to_toml("[1,2]").is_err());
        assert_eq!(json_to_toml(r#"{"a":null}"#).unwrap().trim(), "");
    }

    #[test]
    fn peek_reads_either_format_without_migrating() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.toml");
        assert!(peek::<Doc>(&path).is_none());
        std::fs::write(
            legacy_json_path(&path),
            r#"{"servers":{"j":{"command":"json"}}}"#,
        )
        .unwrap();
        assert!(peek::<Doc>(&path).unwrap().servers.contains_key("j"));
        assert!(!path.exists());
        std::fs::write(&path, "[servers.t]\ncommand = \"toml\"\n").unwrap();
        assert!(peek::<Doc>(&path).unwrap().servers.contains_key("t"));
    }

    #[test]
    fn backup_name_appends_suffix() {
        assert_eq!(
            backup_path(Path::new("/c/oauth_providers.json")),
            PathBuf::from("/c/oauth_providers.json.bak")
        );
    }
}
