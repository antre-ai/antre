use std::path::Path;

use serde::Serialize;

use {
    super::{command::Git, path::RepoPath},
    crate::{Error, Result},
};

/// Diff bytes shown for one file; larger diffs are listed but not rendered.
const MAX_DIFF_BYTES: usize = 512 * 1024;

const DIFF_ARGS: [&str; 7] = [
    "-c",
    "core.quotepath=off",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-renames",
    "-U3",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LineKind {
    Context,
    Add,
    Del,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HunkLine {
    pub kind: LineKind,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    /// The `@@ … @@` line, which a stage request echoes back so a hunk that
    /// moved since the client last looked is refused rather than misapplied.
    pub header: String,
    pub old_start: u32,
    pub new_start: u32,
    pub lines: Vec<HunkLine>,
    #[serde(skip)]
    raw: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileDiff {
    Text {
        hunks: Vec<Hunk>,
        /// A file without content was added or deleted: there is no hunk to
        /// show, and nothing but its mode changed either.
        empty_file: bool,
        #[serde(skip)]
        preamble: Vec<String>,
    },
    Binary,
    TooLarge,
}

/// Which side of the index a diff compares.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiffSide {
    /// Index against HEAD: what the next commit holds.
    Staged,
    /// Working tree against the index.
    Unstaged,
}

pub async fn file_diff(dir: &Path, path: &RepoPath, side: DiffSide) -> Result<FileDiff> {
    let mut args = DIFF_ARGS.to_vec();
    if side == DiffSide::Staged {
        args.push("--cached");
    }
    let spec = path.pathspec();
    args.extend(["--", spec.as_str()]);
    let raw = Git::new(args).output(dir, "git diff").await?;
    if raw.is_empty() && side == DiffSide::Unstaged && is_untracked(dir, path).await? {
        return untracked_diff(dir, path).await;
    }
    Ok(shown(&raw))
}

fn shown(raw: &str) -> FileDiff {
    if raw.len() > MAX_DIFF_BYTES {
        return FileDiff::TooLarge;
    }
    parse_file_diff(raw)
}

/// Whether git lists exactly this path as new. It never does for an ignored
/// file, or for one reached through a symbolic link, which may be outside the
/// repository.
async fn is_untracked(dir: &Path, path: &RepoPath) -> Result<bool> {
    let spec = path.pathspec();
    let listed = Git::new([
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        spec.as_str(),
    ])
    .output(dir, "git ls-files")
    .await?;
    Ok(listed
        .split_terminator('\0')
        .any(|listed| listed == path.as_str()))
}

/// The content of a new file as added lines. The file is only declared, in an
/// index thrown away afterwards: the repository's own index does not change,
/// and a symbolic link shows its target instead of being followed.
async fn untracked_diff(dir: &Path, path: &RepoPath) -> Result<FileDiff> {
    let size = tokio::fs::symlink_metadata(dir.join(path.as_str()))
        .await
        .ok()
        .filter(|metadata| metadata.is_file())
        .map_or(0, |metadata| metadata.len());
    if usize::try_from(size).map_or(true, |size| size > MAX_DIFF_BYTES) {
        return Ok(FileDiff::TooLarge);
    }
    let scratch = tempfile::tempdir()?;
    let index = scratch.path().join("index").to_string_lossy().into_owned();
    let spec = path.pathspec();
    Git::new(["add", "--intent-to-add", "--", spec.as_str()])
        .env("GIT_INDEX_FILE", index.as_str())
        .output(dir, "git add --intent-to-add")
        .await?;
    let mut args = DIFF_ARGS.to_vec();
    args.extend(["--", spec.as_str()]);
    let raw = Git::new(args)
        .env("GIT_INDEX_FILE", index)
        .output(dir, "git diff")
        .await?;
    Ok(shown(&raw))
}

/// Parse the unified diff of a single file.
#[must_use]
pub fn parse_file_diff(raw: &str) -> FileDiff {
    let mut preamble = Vec::new();
    let mut hunks: Vec<Hunk> = Vec::new();
    let (mut old, mut new) = (0_u32, 0_u32);
    // Not `lines()`: it would drop the `\r` of CRLF files and the patch built
    // from these lines would no longer apply.
    for line in raw.split_terminator('\n') {
        if line.starts_with("@@") {
            let (old_start, new_start) = hunk_starts(line);
            old = old_start;
            new = new_start;
            hunks.push(Hunk {
                header: line.to_string(),
                old_start,
                new_start,
                lines: Vec::new(),
                raw: Vec::new(),
            });
            continue;
        }
        let Some(hunk) = hunks.last_mut() else {
            if line.starts_with("Binary files ") || line == "GIT binary patch" {
                return FileDiff::Binary;
            }
            preamble.push(line.to_string());
            continue;
        };
        hunk.raw.push(line.to_string());
        let (kind, text) = match line.chars().next() {
            Some('+') => (LineKind::Add, &line[1..]),
            Some('-') => (LineKind::Del, &line[1..]),
            Some(' ') => (LineKind::Context, &line[1..]),
            // "\ No newline at end of file" belongs to the patch, not the view.
            _ => continue,
        };
        let (old_line, new_line) = match kind {
            LineKind::Add => (None, Some(new)),
            LineKind::Del => (Some(old), None),
            LineKind::Context => (Some(old), Some(new)),
        };
        if kind != LineKind::Add {
            old += 1;
        }
        if kind != LineKind::Del {
            new += 1;
        }
        hunk.lines.push(HunkLine {
            kind,
            old_line,
            new_line,
            text: text.to_string(),
        });
    }
    let empty_file = hunks.is_empty()
        && preamble.iter().any(|line| {
            line.starts_with("new file mode ") || line.starts_with("deleted file mode ")
        });
    FileDiff::Text {
        hunks,
        empty_file,
        preamble,
    }
}

fn hunk_starts(header: &str) -> (u32, u32) {
    let mut parts = header.split(' ').skip(1);
    let start = |part: Option<&str>, sign: char| {
        part.and_then(|value| value.strip_prefix(sign))
            .and_then(|value| value.split(',').next())
            .and_then(|value| value.parse().ok())
            .unwrap_or(0)
    };
    let old = start(parts.next(), '-');
    let new = start(parts.next(), '+');
    (old, new)
}

/// A patch holding only the `index`-th hunk of a file diff, for `git apply`.
pub fn hunk_patch(diff: &FileDiff, index: usize, header: &str) -> Result<String> {
    let stale = || Error::command_failed("stage hunk", "the diff changed, reload it and try again");
    let FileDiff::Text {
        hunks, preamble, ..
    } = diff
    else {
        return Err(stale());
    };
    let hunk = hunks.get(index).ok_or_else(stale)?;
    if hunk.header != header {
        return Err(stale());
    }
    let mut patch = preamble.join("\n");
    patch.push('\n');
    patch.push_str(&hunk.header);
    patch.push('\n');
    for line in &hunk.raw {
        patch.push_str(line);
        patch.push('\n');
    }
    Ok(patch)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const DIFF: &str = concat!(
        "diff --git a/a.txt b/a.txt\n",
        "index 1111111..2222222 100644\n",
        "--- a/a.txt\n",
        "+++ b/a.txt\n",
        "@@ -1,3 +1,3 @@\n",
        " one\n",
        "-two\n",
        "+TWO\n",
        " three\n",
        "@@ -10,2 +10,3 @@ fn tail()\n",
        " ten\n",
        "+ten and a half\n",
        " eleven\n",
        "\\ No newline at end of file\n",
    );

    #[test]
    fn hunks_and_line_numbers_are_parsed() {
        let FileDiff::Text {
            hunks,
            empty_file,
            preamble,
        } = parse_file_diff(DIFF)
        else {
            panic!("expected text");
        };
        assert_eq!(preamble.len(), 4);
        assert!(!empty_file);
        assert_eq!(hunks.len(), 2);
        assert_eq!(hunks[0].lines[1].kind, LineKind::Del);
        assert_eq!(hunks[0].lines[1].old_line, Some(2));
        assert_eq!(hunks[0].lines[2].new_line, Some(2));
        assert_eq!(hunks[1].header, "@@ -10,2 +10,3 @@ fn tail()");
        assert_eq!(hunks[1].lines[1].new_line, Some(11));
        assert_eq!(hunks[1].lines.len(), 3);
    }

    #[test]
    fn a_hunk_patch_keeps_the_file_header_and_one_hunk() {
        let diff = parse_file_diff(DIFF);
        let patch = hunk_patch(&diff, 1, "@@ -10,2 +10,3 @@ fn tail()").unwrap();
        assert!(patch.starts_with("diff --git a/a.txt b/a.txt\n"));
        assert!(!patch.contains("+TWO"));
        assert!(patch.ends_with("\\ No newline at end of file\n"));
        assert!(hunk_patch(&diff, 1, "@@ -1,3 +1,3 @@").is_err());
        assert!(hunk_patch(&diff, 5, "x").is_err());
    }

    #[test]
    fn binary_diffs_are_flagged() {
        let raw = "diff --git a/i.png b/i.png\nindex 1..2 100644\nBinary files a/i.png and b/i.png differ\n";
        assert_eq!(parse_file_diff(raw), FileDiff::Binary);
    }
}
