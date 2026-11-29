//! Files pane: browse and read a session's workspace. Paths go through
//! `LocalFilesService` (no `..`, no symlinks followed) and then the
//! `[tools.fs]` allow/deny lists the agent's own file tools obey.

use std::{io::Read, path::Path};

use {antre_tools::fs::shared::FsPathPolicy, serde::Serialize};

use crate::files::{EntryKind, FileEntry, FilesError, LocalFilesService};

/// Largest file the viewer loads.
pub const MAX_READ_BYTES: u64 = 512 * 1024;
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
/// Directories never listed: version-control internals and session worktrees
/// (each worktree is browsed from its own session).
const HIDDEN_DIRS: &[&str] = &[".git", ".antre-worktrees"];

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ListedEntry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileContent {
    Text {
        path: String,
        text: String,
        size_bytes: u64,
    },
    Binary {
        path: String,
        size_bytes: u64,
    },
    TooLarge {
        path: String,
        size_bytes: u64,
    },
}

#[derive(Debug, thiserror::Error)]
pub enum PaneFilesError {
    #[error(transparent)]
    Files(#[from] FilesError),
    #[error("{0}")]
    Denied(&'static str),
    #[error("failed to read file: {0}")]
    Io(#[from] std::io::Error),
}

fn denied(policy: &FsPathPolicy, root: &Path, logical: &str) -> Option<&'static str> {
    let absolute = if logical.is_empty() {
        root.to_path_buf()
    } else {
        root.join(logical)
    };
    policy.check_deny_only(&absolute)
}

fn visible(policy: &FsPathPolicy, root: &Path, entry: &FileEntry) -> bool {
    if entry.metadata.kind == EntryKind::Directory {
        return !HIDDEN_DIRS.contains(&entry.name.as_str())
            && policy.check_deny_only(&root.join(&entry.path)).is_none();
    }
    policy.check(&root.join(&entry.path)).is_none()
}

/// One directory level, directories first.
pub fn list(
    root: &Path,
    policy: &FsPathPolicy,
    path: &str,
) -> Result<Vec<ListedEntry>, PaneFilesError> {
    if let Some(reason) = denied(policy, root, path) {
        return Err(PaneFilesError::Denied(reason));
    }
    let service = LocalFilesService::new(root)?;
    let listing = service.list(path)?;
    let mut entries: Vec<ListedEntry> = listing
        .entries
        .into_iter()
        .filter(|entry| visible(policy, root, entry))
        .map(|entry| ListedEntry {
            name: entry.name,
            path: entry.path,
            kind: entry.metadata.kind,
            size_bytes: entry.metadata.size_bytes,
        })
        .collect();
    entries.sort_by(|left, right| {
        (left.kind != EntryKind::Directory)
            .cmp(&(right.kind != EntryKind::Directory))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn read(root: &Path, policy: &FsPathPolicy, path: &str) -> Result<FileContent, PaneFilesError> {
    if let Some(reason) = policy.check(&root.join(path)) {
        return Err(PaneFilesError::Denied(reason));
    }
    let service = LocalFilesService::new(root)?;
    let opened = service.open_download(path)?;
    let size_bytes = opened.metadata.size_bytes.unwrap_or(0);
    let path = path.to_string();
    if size_bytes > MAX_READ_BYTES {
        return Ok(FileContent::TooLarge { path, size_bytes });
    }
    let mut bytes = Vec::with_capacity(size_bytes as usize);
    opened.file.take(MAX_READ_BYTES).read_to_end(&mut bytes)?;
    let sniff = &bytes[..bytes.len().min(BINARY_SNIFF_BYTES)];
    if sniff.contains(&0) {
        return Ok(FileContent::Binary { path, size_bytes });
    }
    match String::from_utf8(bytes) {
        Ok(text) => Ok(FileContent::Text {
            path,
            text,
            size_bytes,
        }),
        Err(_) => Ok(FileContent::Binary { path, size_bytes }),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn workspace() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::create_dir_all(dir.path().join(".git")).unwrap();
        std::fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(dir.path().join("README.md"), "# hi\n").unwrap();
        std::fs::write(dir.path().join(".env"), "KEY=secret\n").unwrap();
        std::fs::write(dir.path().join("logo.png"), [0x89, b'P', 0, 0]).unwrap();
        dir
    }

    #[test]
    fn listing_puts_directories_first_and_hides_git() {
        let dir = workspace();
        let entries = list(dir.path(), &FsPathPolicy::default(), "").unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, ["src", ".env", "logo.png", "README.md"]);
        assert_eq!(entries[0].kind, EntryKind::Directory);
    }

    #[test]
    fn deny_paths_hide_and_refuse_files() {
        let dir = workspace();
        let root = dir.path().canonicalize().unwrap();
        let policy = FsPathPolicy::new(&[], &[format!("{}/.env", root.display())]).unwrap();
        let entries = list(&root, &policy, "").unwrap();
        assert!(entries.iter().all(|entry| entry.name != ".env"));
        assert!(matches!(
            read(&root, &policy, ".env"),
            Err(PaneFilesError::Denied(_))
        ));
    }

    #[test]
    fn allow_paths_filter_files_but_keep_directories_walkable() {
        let dir = workspace();
        let root = dir.path().canonicalize().unwrap();
        let policy = FsPathPolicy::new(&[format!("{}/src/**", root.display())], &[]).unwrap();
        let names: Vec<String> = list(&root, &policy, "")
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        assert_eq!(names, ["src"]);
        assert_eq!(list(&root, &policy, "src").unwrap().len(), 1);
    }

    #[test]
    fn traversal_and_absolute_paths_are_rejected() {
        let dir = workspace();
        let policy = FsPathPolicy::default();
        assert!(list(dir.path(), &policy, "../").is_err());
        assert!(read(dir.path(), &policy, "../etc/passwd").is_err());
        assert!(read(dir.path(), &policy, "/etc/passwd").is_err());
        assert!(read(dir.path(), &policy, "src/../README.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_out_of_the_workspace_are_not_followed() {
        let dir = workspace();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret"), "x").unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret"), dir.path().join("link")).unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linkdir")).unwrap();
        let policy = FsPathPolicy::default();
        assert!(read(dir.path(), &policy, "link").is_err());
        assert!(list(dir.path(), &policy, "linkdir").is_err());
    }

    #[test]
    fn contents_serialize_in_camel_case() {
        let value = serde_json::to_value(FileContent::TooLarge {
            path: "a".into(),
            size_bytes: 3,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "kind": "tooLarge", "path": "a", "sizeBytes": 3 })
        );
    }

    #[test]
    fn text_binary_and_large_files_are_told_apart() {
        let dir = workspace();
        let policy = FsPathPolicy::default();
        assert!(matches!(
            read(dir.path(), &policy, "src/main.rs").unwrap(),
            FileContent::Text { ref text, .. } if text == "fn main() {}\n"
        ));
        assert!(matches!(
            read(dir.path(), &policy, "logo.png").unwrap(),
            FileContent::Binary { .. }
        ));
        std::fs::write(dir.path().join("big.log"), vec![
            b'a';
            MAX_READ_BYTES as usize + 1
        ])
        .unwrap();
        assert!(matches!(
            read(dir.path(), &policy, "big.log").unwrap(),
            FileContent::TooLarge { .. }
        ));
    }
}
