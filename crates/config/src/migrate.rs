//! Versioned migrations of `antre.toml`.
//!
//! The file carries `config_version`. A file without it predates versioning
//! and counts as version 0. Each step moves the file up one version by editing
//! the TOML document in place, so comments and layout survive. The original
//! is kept as `<name>.v<from>.bak` before anything is written.

use std::path::{Path, PathBuf};

use {
    toml_edit::{DocumentMut, Item, Value, value},
    tracing::{info, warn},
};

use crate::{Error, Result};

mod graphql;

/// Version written by this build.
pub const CURRENT_VERSION: u32 = 3;
/// Top-level key holding the version.
pub const VERSION_KEY: &str = "config_version";

/// One migration: from `to - 1` to `to`. `apply` returns a line per change.
struct Step {
    to: u32,
    apply: fn(&mut DocumentMut) -> Vec<String>,
}

/// Ordered, one step per version.
const STEPS: &[Step] = &[
    Step {
        to: 1,
        apply: memory_embedding_fields,
    },
    Step {
        to: 2,
        apply: legacy_iteration_cap,
    },
    Step {
        to: 3,
        apply: graphql::removed_graphql_section,
    },
];

/// The iteration cap every run had before it became optional.
const LEGACY_ITERATION_CAP: i64 = 25;

/// What a migration did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MigrationReport {
    pub from: u32,
    pub to: u32,
    /// Human-readable changes, in the order they were made.
    pub changes: Vec<String>,
    /// Copy of the file before migration, when one was written.
    pub backup: Option<PathBuf>,
}

/// Version recorded in a document, 0 when absent.
pub fn document_version(doc: &DocumentMut) -> Result<u32> {
    let Some(item) = doc.get(VERSION_KEY) else {
        return Ok(0);
    };
    item.as_integer()
        .and_then(|version| u32::try_from(version).ok())
        .ok_or_else(|| Error::message(format!("{VERSION_KEY} must be a non-negative integer")))
}

/// Bring a document up to [`CURRENT_VERSION`].
///
/// Returns `None` when it is already current. A document from a newer build
/// is an error: rewriting it could drop settings this build does not know.
pub fn migrate_document(doc: &mut DocumentMut) -> Result<Option<MigrationReport>> {
    let from = document_version(doc)?;
    if from == CURRENT_VERSION {
        return Ok(None);
    }
    if from > CURRENT_VERSION {
        return Err(Error::message(format!(
            "{VERSION_KEY} = {from} was written by a newer Antre (this build knows {CURRENT_VERSION})"
        )));
    }
    let mut changes = Vec::new();
    for step in STEPS.iter().filter(|step| step.to > from) {
        changes.extend((step.apply)(doc));
        set_version(doc, step.to);
    }
    Ok(Some(MigrationReport {
        from,
        to: CURRENT_VERSION,
        changes,
        backup: None,
    }))
}

/// Replacing the item would drop the comments above and beside it, which
/// toml_edit keeps on the key and the value.
fn set_version(doc: &mut DocumentMut, version: u32) {
    let number = i64::from(version);
    match doc.get_mut(VERSION_KEY).and_then(Item::as_value_mut) {
        Some(current) => {
            let decor = current.decor().clone();
            *current = Value::from(number);
            *current.decor_mut() = decor;
        },
        None => {
            doc.insert(VERSION_KEY, value(number));
        },
    }
}

/// Migrate a TOML config file in place.
///
/// Writes `<name>.v<from>.bak` first. Returns `None` when the file is current.
/// With `dry_run`, reports what would change without writing anything.
pub fn migrate_file(path: &Path, dry_run: bool) -> Result<Option<MigrationReport>> {
    if !crate::loader::is_toml(path) {
        return Err(Error::message(format!(
            "{} is not TOML: start Antre once to convert it to {}, then migrate that file \
             (a conversion that fails is logged at startup)",
            path.display(),
            path.with_extension("toml").display()
        )));
    }
    let raw = std::fs::read_to_string(path)?;
    let mut doc: DocumentMut = raw.parse()?;
    let Some(mut report) = migrate_document(&mut doc)? else {
        return Ok(None);
    };
    if dry_run {
        return Ok(Some(report));
    }
    let backup = backup_path(path, report.from);
    // The file may hold secrets: the copy is as private as the original.
    crate::human_file::write_atomic(&backup, &raw)?;
    std::fs::set_permissions(&backup, std::fs::metadata(path)?.permissions())?;
    crate::human_file::write_atomic(path, &written_like(&raw, doc.to_string()))?;
    info!(
        path = %path.display(),
        from = report.from,
        to = report.to,
        backup = %backup.display(),
        changes = report.changes.len(),
        "migrated config file"
    );
    report.backup = Some(backup);
    Ok(Some(report))
}

/// Run [`migrate_file`] on startup, logging instead of failing.
pub fn migrate_on_startup(path: &Path) {
    match migrate_file(path, false) {
        Ok(Some(report)) => {
            for change in &report.changes {
                info!(path = %path.display(), "config migration: {change}");
            }
        },
        Ok(None) => {},
        Err(error) => warn!(path = %path.display(), %error, "config migration skipped"),
    }
}

/// toml_edit ends every line it formats with `\n` and drops a leading byte
/// order mark, so a file written with `\r\n` only, or with a BOM, would
/// come back with every line changed.
fn written_like(raw: &str, text: String) -> String {
    const BOM: char = '\u{feff}';
    let only_crlf =
        raw.contains("\r\n") && raw.matches('\n').count() == raw.matches("\r\n").count();
    let text = if only_crlf {
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        text
    };
    if raw.starts_with(BOM) && !text.starts_with(BOM) {
        format!("{BOM}{text}")
    } else {
        text
    }
}

fn backup_path(path: &Path, version: u32) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".v{version}.bak"));
    path.with_file_name(name)
}

/// v0 → v1: `memory.embedding_*` fields lose their prefix, and
/// `memory.embedding_dimensions` (ignored for a long time) goes away.
fn memory_embedding_fields(doc: &mut DocumentMut) -> Vec<String> {
    let Some(memory) = doc.get_mut("memory").and_then(Item::as_table_like_mut) else {
        return Vec::new();
    };
    let mut changes = Vec::new();
    for (legacy, replacement) in [
        ("embedding_provider", "provider"),
        ("embedding_base_url", "base_url"),
        ("embedding_model", "model"),
        ("embedding_api_key", "api_key"),
    ] {
        let Some(item) = memory.remove(legacy) else {
            continue;
        };
        if memory.contains_key(replacement) {
            changes.push(format!(
                "removed memory.{legacy}: memory.{replacement} is already set"
            ));
            continue;
        }
        memory.insert(replacement, item);
        changes.push(format!("renamed memory.{legacy} to memory.{replacement}"));
    }
    if memory.remove("embedding_dimensions").is_some() {
        changes.push("removed memory.embedding_dimensions: the provider reports dimensions".into());
    }
    changes
}

/// v1 → v2: runs have no iteration cap unless one is set. Older builds wrote
/// their default of 25 into the file; drop that value so it stops capping
/// runs. Any other value was chosen by the user and stays.
fn legacy_iteration_cap(doc: &mut DocumentMut) -> Vec<String> {
    let Some(tools) = doc.get_mut("tools").and_then(Item::as_table_like_mut) else {
        return Vec::new();
    };
    let legacy = tools
        .get("agent_max_iterations")
        .and_then(Item::as_integer)
        .is_some_and(|cap| cap == LEGACY_ITERATION_CAP);
    if !legacy {
        return Vec::new();
    }
    tools.remove("agent_max_iterations");
    vec![format!(
        "removed tools.agent_max_iterations = {LEGACY_ITERATION_CAP}: the old default; runs now have no iteration cap"
    )]
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn steps_are_contiguous_and_end_at_current() {
        for (index, step) in STEPS.iter().enumerate() {
            assert_eq!(step.to as usize, index + 1);
        }
        assert_eq!(STEPS.last().map(|step| step.to), Some(CURRENT_VERSION));
    }

    #[test]
    fn unversioned_file_is_migrated_with_comments_kept() {
        let mut doc: DocumentMut = "# my config\n[server]\nport = 1234 # keep me\n\n[memory]\nembedding_provider = \"openai\"\nembedding_model = \"text-embedding-3-small\"\nmodel = \"already-set\"\nembedding_dimensions = 1536\n"
            .parse()
            .unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert_eq!((report.from, report.to), (0, CURRENT_VERSION));
        assert_eq!(report.changes.len(), 3, "{:?}", report.changes);

        let text = doc.to_string();
        assert!(
            text.starts_with(&format!("config_version = {CURRENT_VERSION}\n")),
            "{text}"
        );
        assert!(text.contains("# my config"), "{text}");
        assert!(text.contains("port = 1234 # keep me"), "{text}");
        assert!(text.contains("provider = \"openai\""), "{text}");
        assert!(text.contains("model = \"already-set\""), "{text}");
        assert!(!text.contains("embedding_"), "{text}");

        let config: crate::AntreConfig = toml::from_str(&text).unwrap();
        assert_eq!(config.server.port, 1234);
        assert_eq!(config.config_version, CURRENT_VERSION);
        assert!(migrate_document(&mut doc).unwrap().is_none());
    }

    #[test]
    fn newer_and_malformed_versions_are_refused() {
        let mut newer: DocumentMut = format!("{VERSION_KEY} = {}\n", CURRENT_VERSION + 1)
            .parse()
            .unwrap();
        assert!(migrate_document(&mut newer).is_err());
        let mut bad: DocumentMut = format!("{VERSION_KEY} = \"one\"\n").parse().unwrap();
        assert!(migrate_document(&mut bad).is_err());
        let mut negative: DocumentMut = format!("{VERSION_KEY} = -1\n").parse().unwrap();
        assert!(migrate_document(&mut negative).is_err());
    }

    #[test]
    fn file_migration_writes_a_backup_and_dry_run_writes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.toml");
        let original = "[memory]\nembedding_api_key = \"${OPENAI_API_KEY}\"\n";
        std::fs::write(&path, original).unwrap();

        let dry = migrate_file(&path, true).unwrap().unwrap();
        assert!(dry.backup.is_none());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);

        let report = migrate_file(&path, false).unwrap().unwrap();
        let backup = report.backup.unwrap();
        assert_eq!(backup, tmp.path().join("antre.toml.v0.bak"));
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), original);
        let migrated = std::fs::read_to_string(&path).unwrap();
        assert!(
            migrated.contains("api_key = \"${OPENAI_API_KEY}\""),
            "{migrated}"
        );
        assert!(migrate_file(&path, false).unwrap().is_none());
    }

    #[test]
    fn a_file_in_another_format_is_refused_untouched() {
        let tmp = tempfile::tempdir().unwrap();
        // An older name keeps its stem: the conversion writes beside it.
        let path = tmp.path().join("older.yaml");
        let original = "server:\n  port: 1234\n";
        std::fs::write(&path, original).unwrap();
        for dry_run in [true, false] {
            let error = migrate_file(&path, dry_run).unwrap_err().to_string();
            assert!(error.contains("older.yaml is not TOML"), "{error}");
            assert!(error.contains("convert it to "), "{error}");
            assert!(error.contains("older.toml,"), "{error}");
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn line_endings_and_a_byte_order_mark_are_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.toml");
        for original in [
            "# mine\r\nconfig_version = 2 # version\r\n\r\n# about it\r\n[server]\r\nport = 1\r\n",
            "\u{feff}config_version = 2\n[server]\nport = 1\n",
        ] {
            std::fs::write(&path, original).unwrap();
            migrate_file(&path, false).unwrap().unwrap();
            assert_eq!(
                std::fs::read_to_string(&path).unwrap(),
                original.replace("config_version = 2", "config_version = 3"),
                "{original:?}"
            );
        }
    }

    #[test]
    fn mixed_line_endings_are_not_all_turned_into_crlf() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.toml");
        std::fs::write(&path, "config_version = 2\n# mine\r\n[server]\nport = 1\n").unwrap();
        migrate_file(&path, false).unwrap().unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "config_version = 3\n# mine\n[server]\nport = 1\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_backup_is_as_private_as_the_file() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("antre.toml");
        std::fs::write(&path, "config_version = 1\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        let report = migrate_file(&path, false).unwrap().unwrap();
        let mode = std::fs::metadata(report.backup.unwrap())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn the_old_default_iteration_cap_is_dropped() {
        let mut doc: DocumentMut =
            "config_version = 1\n\n[tools]\nagent_timeout_secs = 600\nagent_max_iterations = 25\n"
                .parse()
                .unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert_eq!((report.from, report.to), (1, CURRENT_VERSION));
        assert_eq!(report.changes.len(), 1, "{:?}", report.changes);
        let text = doc.to_string();
        assert!(!text.contains("agent_max_iterations"), "{text}");
        assert!(text.contains("agent_timeout_secs = 600"), "{text}");
        let config: crate::AntreConfig = toml::from_str(&text).unwrap();
        assert_eq!(config.tools.agent_iteration_cap(), None);
    }

    #[test]
    fn a_chosen_iteration_cap_is_kept() {
        let mut doc: DocumentMut = "config_version = 1\n\n[tools]\nagent_max_iterations = 60\n"
            .parse()
            .unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert!(report.changes.is_empty(), "{:?}", report.changes);
        let config: crate::AntreConfig = toml::from_str(&doc.to_string()).unwrap();
        assert_eq!(config.tools.agent_iteration_cap(), Some(60));
    }
}
