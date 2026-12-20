use std::path::Path;

use serde::Serialize;

use {super::command::Git, crate::Result};

/// How one side (index or working tree) changed a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    Modified,
    Added,
    Deleted,
    Renamed,
    Copied,
    TypeChanged,
    Unmerged,
}

impl Change {
    fn from_code(code: char) -> Option<Self> {
        match code {
            'M' => Some(Self::Modified),
            'A' => Some(Self::Added),
            'D' => Some(Self::Deleted),
            'R' => Some(Self::Renamed),
            'C' => Some(Self::Copied),
            'T' => Some(Self::TypeChanged),
            'U' => Some(Self::Unmerged),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    /// The change already in the index.
    pub staged: Option<Change>,
    /// The change still only in the working tree.
    pub unstaged: Option<Change>,
    pub untracked: bool,
    pub conflicted: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    /// `None` when HEAD is detached.
    pub branch: Option<String>,
    /// `None` before the first commit.
    pub head: Option<String>,
    /// `None` too when the remote branch it names was deleted.
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<StatusFile>,
}

impl RepoStatus {
    #[must_use]
    pub fn has_staged(&self) -> bool {
        self.files.iter().any(|file| file.staged.is_some())
    }

    #[must_use]
    pub fn is_clean(&self) -> bool {
        self.files.is_empty()
    }
}

pub async fn status(dir: &Path) -> Result<RepoStatus> {
    let raw = Git::new([
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=all",
    ])
    .output(dir, "git status")
    .await?;
    Ok(parse_status(&raw))
}

/// Parse `git status --porcelain=v2 --branch -z`.
#[must_use]
pub fn parse_status(raw: &str) -> RepoStatus {
    let mut status = RepoStatus::default();
    let mut compared = false;
    let mut records = raw.split('\0');
    while let Some(record) = records.next() {
        if let Some(header) = record.strip_prefix("# ") {
            compared |= header.starts_with("branch.ab ");
            parse_header(&mut status, header);
            continue;
        }
        let mut kind = record.splitn(2, ' ');
        let (Some(tag), Some(rest)) = (kind.next(), kind.next()) else {
            continue;
        };
        let file = match tag {
            "1" => tracked(rest, 7, None),
            "2" => {
                let orig = records.next().map(str::to_string);
                tracked(rest, 8, orig)
            },
            "u" => tracked(rest, 9, None).map(|file| StatusFile {
                conflicted: true,
                ..file
            }),
            "?" => Some(StatusFile {
                path: rest.to_string(),
                orig_path: None,
                staged: None,
                unstaged: None,
                untracked: true,
                conflicted: false,
            }),
            _ => None,
        };
        status.files.extend(file);
    }
    // Git still names a deleted upstream, but has nothing to compare with.
    if !compared {
        status.upstream = None;
    }
    status
}

fn parse_header(status: &mut RepoStatus, header: &str) {
    let Some((key, value)) = header.split_once(' ') else {
        return;
    };
    match key {
        "branch.oid" if value != "(initial)" => status.head = Some(value.to_string()),
        "branch.head" if value != "(detached)" => status.branch = Some(value.to_string()),
        "branch.upstream" => status.upstream = Some(value.to_string()),
        "branch.ab" => {
            let mut counts = value.split(' ');
            let mut count = |sign: char| {
                counts
                    .next()
                    .and_then(|part| part.strip_prefix(sign))
                    .and_then(|number| number.parse().ok())
                    .unwrap_or(0)
            };
            status.ahead = count('+');
            status.behind = count('-');
        },
        _ => {},
    }
}

/// `fields` is the number of space-separated fields before the path.
fn tracked(rest: &str, fields: usize, orig_path: Option<String>) -> Option<StatusFile> {
    let mut parts = rest.splitn(fields + 1, ' ');
    let xy: Vec<char> = parts.next()?.chars().collect();
    let path = parts.nth(fields - 1)?.to_string();
    let conflicted = xy.contains(&'U');
    Some(StatusFile {
        path,
        orig_path,
        staged: xy.first().copied().and_then(Change::from_code),
        unstaged: xy.get(1).copied().and_then(Change::from_code),
        untracked: false,
        conflicted,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn porcelain_v2_records_are_parsed() {
        let raw = [
            "# branch.oid 1234abcd",
            "# branch.head antre/s1",
            "# branch.upstream origin/antre/s1",
            "# branch.ab +2 -1",
            "1 M. N... 100644 100644 100644 aaa bbb src/lib.rs",
            "1 .M N... 100644 100644 100644 aaa aaa README with space.md",
            "2 R. N... 100644 100644 100644 aaa aaa R100 new.rs",
            "old.rs",
            "u UU N... 100644 100644 100644 100644 a b c conflict.rs",
            "? notes/todo.txt",
            "",
        ]
        .join("\0");
        let status = parse_status(&raw);
        assert_eq!(status.branch.as_deref(), Some("antre/s1"));
        assert_eq!(status.head.as_deref(), Some("1234abcd"));
        assert_eq!(status.upstream.as_deref(), Some("origin/antre/s1"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert_eq!(status.files.len(), 5);
        assert_eq!(status.files[0].staged, Some(Change::Modified));
        assert_eq!(status.files[0].unstaged, None);
        assert_eq!(status.files[1].path, "README with space.md");
        assert_eq!(status.files[1].unstaged, Some(Change::Modified));
        assert_eq!(status.files[2].path, "new.rs");
        assert_eq!(status.files[2].orig_path.as_deref(), Some("old.rs"));
        assert!(status.files[3].conflicted);
        assert!(status.files[4].untracked);
        assert!(status.has_staged());
    }

    #[test]
    fn a_deleted_upstream_is_no_upstream() {
        let status = parse_status(
            "# branch.oid 1234abcd\0# branch.head antre/s1\0# branch.upstream origin/antre/s1\0",
        );
        assert_eq!(status.branch.as_deref(), Some("antre/s1"));
        assert_eq!(status.upstream, None);
    }

    #[test]
    fn detached_and_initial_heads_are_none() {
        let status = parse_status("# branch.oid (initial)\0# branch.head (detached)\0");
        assert_eq!(status.head, None);
        assert_eq!(status.branch, None);
        assert!(status.is_clean());
    }
}
