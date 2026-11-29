//! Changes pane: what the agent changed in this session. Each file the
//! session's auto-checkpoints recorded is compared from its state before the
//! first change of the session to its state on disk now.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use {
    antre_tools::checkpoints::{CheckpointManager, TurnRecord},
    serde::Serialize,
    similar::{ChangeTag, TextDiff},
};

const MAX_DIFF_BYTES: u64 = 1024 * 1024;
const CONTEXT_LINES: usize = 3;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChangeStatus {
    Added,
    Modified,
    Deleted,
}

/// A file's content before the session first changed it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Baseline {
    Missing,
    Snapshot(PathBuf),
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// Relative to the workspace root when inside it, absolute otherwise.
    pub path: String,
    pub absolute_path: String,
    pub status: ChangeStatus,
    pub additions: usize,
    pub deletions: usize,
    pub binary: bool,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LineKind {
    Context,
    Add,
    Del,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: LineKind,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    pub old_start: usize,
    pub new_start: usize,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileDiff {
    Text {
        path: String,
        status: ChangeStatus,
        hunks: Vec<Hunk>,
    },
    Binary {
        path: String,
        status: ChangeStatus,
    },
    TooLarge {
        path: String,
        status: ChangeStatus,
    },
}

enum Side {
    Missing,
    Text(String),
    Binary,
    TooLarge,
}

fn read_side(path: &Path) -> Side {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return Side::Missing;
    };
    if !metadata.is_file() {
        return Side::Missing;
    }
    if metadata.len() > MAX_DIFF_BYTES {
        return Side::TooLarge;
    }
    match std::fs::read(path) {
        Ok(bytes) if bytes.contains(&0) => Side::Binary,
        Ok(bytes) => String::from_utf8(bytes).map_or(Side::Binary, Side::Text),
        Err(_) => Side::Missing,
    }
}

/// The oldest snapshot of every file the session's turns touched.
/// `turns` is newest first, as `read_turns` returns it.
pub async fn baselines(
    manager: &CheckpointManager,
    turns: &[TurnRecord],
) -> BTreeMap<PathBuf, Baseline> {
    let mut baselines = BTreeMap::new();
    for turn in turns.iter().rev() {
        for (id, source) in turn.checkpoint_ids.iter().zip(&turn.source_paths) {
            let source = PathBuf::from(source);
            if baselines.contains_key(&source) {
                continue;
            }
            let baseline = match manager.snapshot_path(id).await {
                Ok(Some(snapshot)) if snapshot.is_file() => Baseline::Snapshot(snapshot),
                Ok(None) => Baseline::Missing,
                // Directory snapshots and unreadable checkpoints are not shown.
                Ok(Some(_)) | Err(_) => continue,
            };
            baselines.insert(source, baseline);
        }
    }
    baselines
}

fn display_path(root: Option<&Path>, absolute: &Path) -> String {
    root.and_then(|root| absolute.strip_prefix(root).ok())
        .filter(|relative| !relative.as_os_str().is_empty())
        .unwrap_or(absolute)
        .to_string_lossy()
        .into_owned()
}

fn status(before: &Side, after: &Side) -> Option<ChangeStatus> {
    match (before, after) {
        (Side::Missing, Side::Missing) => None,
        (Side::Missing, _) => Some(ChangeStatus::Added),
        (_, Side::Missing) => Some(ChangeStatus::Deleted),
        (Side::Text(old), Side::Text(new)) if old == new => None,
        _ => Some(ChangeStatus::Modified),
    }
}

fn text_of(side: &Side) -> Option<&str> {
    match side {
        Side::Missing => Some(""),
        Side::Text(text) => Some(text),
        Side::Binary | Side::TooLarge => None,
    }
}

fn baseline_side(baseline: &Baseline) -> Side {
    match baseline {
        Baseline::Missing => Side::Missing,
        Baseline::Snapshot(path) => read_side(path),
    }
}

pub fn list(root: Option<&Path>, baselines: &BTreeMap<PathBuf, Baseline>) -> Vec<ChangedFile> {
    baselines
        .iter()
        .filter_map(|(absolute, baseline)| {
            let before = baseline_side(baseline);
            let after = read_side(absolute);
            let status = status(&before, &after)?;
            let (additions, deletions, binary) = match (text_of(&before), text_of(&after)) {
                (Some(old), Some(new)) => {
                    let (add, del) = count_lines(old, new);
                    (add, del, false)
                },
                _ => (0, 0, true),
            };
            Some(ChangedFile {
                path: display_path(root, absolute),
                absolute_path: absolute.to_string_lossy().into_owned(),
                status,
                additions,
                deletions,
                binary,
            })
        })
        .collect()
}

fn count_lines(old: &str, new: &str) -> (usize, usize) {
    TextDiff::from_lines(old, new).iter_all_changes().fold(
        (0, 0),
        |(add, del), change| match change.tag() {
            ChangeTag::Insert => (add + 1, del),
            ChangeTag::Delete => (add, del + 1),
            ChangeTag::Equal => (add, del),
        },
    )
}

pub fn hunks(old: &str, new: &str) -> Vec<Hunk> {
    let diff = TextDiff::from_lines(old, new);
    diff.grouped_ops(CONTEXT_LINES)
        .into_iter()
        .filter_map(|group| {
            let first = group.first()?;
            let lines = group
                .iter()
                .flat_map(|op| diff.iter_changes(op))
                .map(|change| DiffLine {
                    kind: match change.tag() {
                        ChangeTag::Equal => LineKind::Context,
                        ChangeTag::Insert => LineKind::Add,
                        ChangeTag::Delete => LineKind::Del,
                    },
                    old_line: change.old_index().map(|index| index + 1),
                    new_line: change.new_index().map(|index| index + 1),
                    text: change.value().trim_end_matches(['\n', '\r']).to_string(),
                })
                .collect();
            Some(Hunk {
                old_start: first.old_range().start + 1,
                new_start: first.new_range().start + 1,
                lines,
            })
        })
        .collect()
}

/// The diff of one changed file, found by its absolute path among the
/// session's baselines so a client cannot ask for an arbitrary file.
pub fn diff(
    root: Option<&Path>,
    baselines: &BTreeMap<PathBuf, Baseline>,
    absolute: &Path,
) -> Option<FileDiff> {
    let baseline = baselines.get(absolute)?;
    let before = baseline_side(baseline);
    let after = read_side(absolute);
    let status = status(&before, &after)?;
    let path = display_path(root, absolute);
    Some(match (&before, &after) {
        (Side::TooLarge, _) | (_, Side::TooLarge) => FileDiff::TooLarge { path, status },
        _ => match (text_of(&before), text_of(&after)) {
            (Some(old), Some(new)) => FileDiff::Text {
                path,
                status,
                hunks: hunks(old, new),
            },
            _ => FileDiff::Binary { path, status },
        },
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    async fn record_turn(
        manager: &CheckpointManager,
        session: &str,
        run: &str,
        files: &[&Path],
        at: i64,
    ) {
        let mut turn = TurnRecord {
            run_id: run.into(),
            session_key: session.into(),
            created_at: at,
            checkpoint_ids: Vec::new(),
            source_paths: Vec::new(),
        };
        for file in files {
            let record = manager.checkpoint_path(file, "test").await.unwrap();
            turn.checkpoint_ids.push(record.id);
            turn.source_paths.push(file.to_string_lossy().into_owned());
        }
        manager.append_turn(&turn).unwrap();
    }

    #[tokio::test]
    async fn the_first_snapshot_of_the_session_is_the_baseline() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let manager = CheckpointManager::new(data.path().to_path_buf());
        let edited = work.path().join("src/lib.rs");
        let created = work.path().join("new.txt");
        let reverted = work.path().join("same.txt");
        write(&edited, "one\ntwo\nthree\n");
        write(&reverted, "keep\n");

        record_turn(&manager, "s1", "r1", &[&edited, &created, &reverted], 1).await;
        write(&edited, "one\n2\nthree\n");
        write(&created, "hello\n");
        write(&reverted, "changed\n");
        record_turn(&manager, "s1", "r2", &[&edited, &reverted], 2).await;
        write(&edited, "one\n2\nthree\nfour\n");
        write(&reverted, "keep\n");
        record_turn(&manager, "other", "r3", &[&reverted], 3).await;

        let turns = manager.read_turns(100, Some("s1")).unwrap();
        let baselines = baselines(&manager, &turns).await;
        let files = list(Some(work.path()), &baselines);
        let summary: Vec<(&str, ChangeStatus, usize, usize)> = files
            .iter()
            .map(|file| {
                (
                    file.path.as_str(),
                    file.status,
                    file.additions,
                    file.deletions,
                )
            })
            .collect();
        assert_eq!(summary, [
            ("new.txt", ChangeStatus::Added, 1, 0),
            ("src/lib.rs", ChangeStatus::Modified, 2, 1),
        ]);

        std::fs::remove_file(&created).unwrap();
        assert!(diff(Some(work.path()), &baselines, &created).is_none());
    }

    #[tokio::test]
    async fn diffs_are_limited_to_recorded_files() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let manager = CheckpointManager::new(data.path().to_path_buf());
        let file = work.path().join("a.txt");
        write(&file, "a\n");
        record_turn(&manager, "s1", "r1", &[&file], 1).await;
        std::fs::remove_file(&file).unwrap();
        let turns = manager.read_turns(100, Some("s1")).unwrap();
        let baselines = baselines(&manager, &turns).await;

        let Some(FileDiff::Text { status, hunks, .. }) = diff(Some(work.path()), &baselines, &file)
        else {
            panic!("expected a text diff");
        };
        assert_eq!(status, ChangeStatus::Deleted);
        assert_eq!(hunks[0].lines[0].kind, LineKind::Del);
        assert!(diff(Some(work.path()), &baselines, Path::new("/etc/passwd")).is_none());
    }

    #[test]
    fn hunks_number_lines_on_both_sides() {
        let old = (1..=10).map(|n| format!("{n}\n")).collect::<String>();
        let new = old.replace("5\n", "five\n");
        let hunks = hunks(&old, &new);
        assert_eq!(hunks.len(), 1);
        let hunk = &hunks[0];
        assert_eq!((hunk.old_start, hunk.new_start), (2, 2));
        let deleted = hunk
            .lines
            .iter()
            .find(|line| line.kind == LineKind::Del)
            .unwrap();
        let added = hunk
            .lines
            .iter()
            .find(|line| line.kind == LineKind::Add)
            .unwrap();
        assert_eq!(
            (deleted.old_line, deleted.new_line, deleted.text.as_str()),
            (Some(5), None, "5")
        );
        assert_eq!(
            (added.old_line, added.new_line, added.text.as_str()),
            (None, Some(5), "five")
        );
    }

    #[test]
    fn diffs_serialize_in_camel_case() {
        let value = serde_json::to_value(FileDiff::TooLarge {
            path: "a".into(),
            status: ChangeStatus::Added,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "kind": "tooLarge", "path": "a", "status": "added" })
        );
    }

    #[test]
    fn paths_outside_the_workspace_stay_absolute() {
        assert_eq!(
            display_path(Some(Path::new("/w")), Path::new("/w/a/b.rs")),
            "a/b.rs"
        );
        assert_eq!(
            display_path(Some(Path::new("/w")), Path::new("/tmp/x")),
            "/tmp/x"
        );
        assert_eq!(display_path(None, Path::new("/tmp/x")), "/tmp/x");
    }
}
