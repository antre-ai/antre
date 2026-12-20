//! Versioned migrations of `antre.toml`.
//!
//! The file carries `config_version`. A file without it predates versioning
//! and counts as version 0. Each step moves the file up one version by editing
//! the TOML document in place, so comments and layout survive. The original
//! is kept as `<name>.v<from>.bak` before anything is written.

use std::path::{Path, PathBuf};

use {
    toml_edit::{DocumentMut, Item, Table, value},
    tracing::{info, warn},
};

use crate::{Error, Result};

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
        apply: removed_graphql_section,
    },
];

/// The title the template gave `[graphql]`, between two rules of `═`.
const GRAPHQL_HEADING: &str = "# GRAPHQL";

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
        doc.insert(VERSION_KEY, value(i64::from(step.to)));
    }
    Ok(Some(MigrationReport {
        from,
        to: CURRENT_VERSION,
        changes,
        backup: None,
    }))
}

/// Migrate a TOML config file in place.
///
/// Writes `<name>.v<from>.bak` first. Returns `None` when the file is current.
/// With `dry_run`, reports what would change without writing anything.
pub fn migrate_file(path: &Path, dry_run: bool) -> Result<Option<MigrationReport>> {
    let raw = std::fs::read_to_string(path)?;
    let mut doc: DocumentMut = raw.parse()?;
    let Some(mut report) = migrate_document(&mut doc)? else {
        return Ok(None);
    };
    if dry_run {
        return Ok(Some(report));
    }
    let backup = backup_path(path, report.from);
    std::fs::write(&backup, &raw)?;
    crate::human_file::write_atomic(path, &doc.to_string())?;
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

/// v2 → v3: the GraphQL API is gone. toml_edit keeps the comments above a
/// table in that table's prefix, so they move to the table that follows
/// instead of leaving with `[graphql]`.
fn removed_graphql_section(doc: &mut DocumentMut) -> Vec<String> {
    let Some(removed) = doc.remove("graphql") else {
        return Vec::new();
    };
    let comments = removed
        .as_table()
        .and_then(|table| table.decor().prefix())
        .and_then(|prefix| prefix.as_str())
        .map(without_graphql_heading)
        .unwrap_or_default();
    let position = removed.as_table().and_then(Table::position);
    if !comments.trim().is_empty() {
        match position.and_then(|after| next_table_position(doc.as_table(), after)) {
            Some(next) => {
                if let Some(table) = table_at(doc.as_table_mut(), next) {
                    let own = table
                        .decor()
                        .prefix()
                        .and_then(|prefix| prefix.as_str())
                        .unwrap_or_default()
                        .to_string();
                    table
                        .decor_mut()
                        .set_prefix(single_blank_lines(&format!("{comments}{own}")));
                }
            },
            None => {
                let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
                doc.set_trailing(single_blank_lines(&format!("{trailing}{comments}")));
            },
        }
    }
    vec!["removed [graphql]: Antre no longer has a GraphQL API".into()]
}

/// The comments without the heading of the template's GraphQL section: its
/// rules of `═` and its title.
fn without_graphql_heading(prefix: &str) -> String {
    let lines: Vec<&str> = prefix.split_inclusive('\n').collect();
    let is_rule = |line: &str| {
        let text = line.trim().trim_start_matches('#').trim();
        !text.is_empty() && text.chars().all(|c| c == '═')
    };
    let mut kept = Vec::with_capacity(lines.len());
    let mut index = 0;
    while index < lines.len() {
        let heading = index + 2 < lines.len()
            && is_rule(lines[index])
            && lines[index + 1].trim() == GRAPHQL_HEADING
            && is_rule(lines[index + 2]);
        if heading {
            index += 3;
            continue;
        }
        kept.push(lines[index]);
        index += 1;
    }
    kept.concat()
}

/// Runs of empty lines shortened to one: the removed section leaves a gap.
fn single_blank_lines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank = false;
    for line in text.split_inclusive('\n') {
        let empty = line.trim().is_empty();
        if !(empty && blank) {
            out.push_str(line);
        }
        blank = empty;
    }
    out
}

/// The tables right under this one, `[[array]]` entries included.
fn child_tables(table: &Table) -> impl Iterator<Item = &Table> {
    table.iter().flat_map(|(_, item)| {
        let array = item
            .as_array_of_tables()
            .into_iter()
            .flat_map(|array| array.iter());
        item.as_table().into_iter().chain(array)
    })
}

/// Position of the first table, at any depth, written after `after`.
fn next_table_position(table: &Table, after: isize) -> Option<isize> {
    child_tables(table)
        .flat_map(|child| {
            let own = child.position().filter(|position| *position > after);
            own.into_iter().chain(next_table_position(child, after))
        })
        .min()
}

fn table_at(table: &mut Table, position: isize) -> Option<&mut Table> {
    for (_, item) in table.iter_mut() {
        let children: Vec<&mut Table> = match item {
            Item::Table(child) => vec![child],
            Item::ArrayOfTables(array) => array.iter_mut().collect(),
            _ => Vec::new(),
        };
        for child in children {
            if child.position() == Some(position) {
                return Some(child);
            }
            if let Some(found) = table_at(child, position) {
                return Some(found);
            }
        }
    }
    None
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

    /// The start of a file made from the template of the GraphQL era, with
    /// the section turned on.
    const WITH_GRAPHQL: &str = "config_version = 2

[auth]
disabled = false
# vault_enabled = true              # My own note on the vault

# ══════════════════════════════════════════════════════════════════════════════
# GRAPHQL
# ══════════════════════════════════════════════════════════════════════════════

[graphql]
enabled = true

# ══════════════════════════════════════════════════════════════════════════════
# METRICS
# ══════════════════════════════════════════════════════════════════════════════

[metrics]
enabled = true
";

    #[test]
    fn the_graphql_section_goes_and_the_comments_above_it_stay() {
        let mut doc: DocumentMut = WITH_GRAPHQL.parse().unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert_eq!((report.from, report.to), (2, 3));
        assert_eq!(report.changes.len(), 1, "{:?}", report.changes);

        let text = doc.to_string();
        assert!(!text.contains("graphql"), "{text}");
        assert!(!text.contains("GRAPHQL"), "{text}");
        assert!(text.contains("# My own note on the vault\n\n# ═"), "{text}");
        assert!(!text.contains("\n\n\n"), "{text}");
        let note = text.find("# My own note").unwrap();
        let metrics = text.find("# METRICS").unwrap();
        assert!(
            note < metrics && metrics < text.find("[metrics]").unwrap(),
            "{text}"
        );
        let config: crate::AntreConfig = toml::from_str(&text).unwrap();
        assert!(config.metrics.enabled);
    }

    #[test]
    fn the_comments_of_a_last_graphql_section_end_the_file() {
        let mut doc: DocumentMut =
            "config_version = 2\n\n[server]\nport = 1\n# keep me\n\n[graphql]\nenabled = false\n"
                .parse()
                .unwrap();
        migrate_document(&mut doc).unwrap().unwrap();
        let text = doc.to_string();
        assert!(!text.contains("graphql"), "{text}");
        assert!(text.trim_end().ends_with("# keep me"), "{text}");
    }

    #[test]
    fn the_comments_reach_a_nested_table_that_comes_next() {
        let mut doc: DocumentMut = "config_version = 2\n\n# about graphql\n[graphql]\nenabled = true\n\n[tools.exec]\ntimeout_secs = 5\n"
            .parse()
            .unwrap();
        migrate_document(&mut doc).unwrap().unwrap();
        let text = doc.to_string();
        assert!(text.contains("# about graphql\n\n[tools.exec]"), "{text}");
    }

    #[test]
    fn a_file_without_graphql_only_changes_version() {
        let original = "config_version = 2\n\n# mine\n[server]\nport = 1\n";
        let mut doc: DocumentMut = original.parse().unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert!(report.changes.is_empty(), "{:?}", report.changes);
        assert_eq!(
            doc.to_string(),
            original.replace("config_version = 2", "config_version = 3")
        );
    }
}
