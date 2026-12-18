//! How far a session branch has gone from its base, for the session list.

use std::path::Path;

use {
    super::{command::Git, status::status},
    crate::Result,
};

/// Lines and commits a branch adds over its base, and what is not pushed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BranchSummary {
    pub added: u32,
    pub removed: u32,
    pub files: u32,
    /// Commits on the branch since it left the base.
    pub commits: u32,
    /// Commits not on the upstream yet; every commit when there is none.
    pub unpushed: u32,
    pub has_upstream: bool,
}

/// `git diff --shortstat` output: "3 files changed, 10 insertions(+), 2 deletions(-)".
#[must_use]
pub fn parse_shortstat(raw: &str) -> (u32, u32, u32) {
    let mut files = 0;
    let mut added = 0;
    let mut removed = 0;
    for part in raw.trim().split(',') {
        let mut words = part.split_whitespace();
        let Some(count) = words.next().and_then(|word| word.parse::<u32>().ok()) else {
            continue;
        };
        match words.next() {
            Some(word) if word.starts_with("file") => files = count,
            Some(word) if word.starts_with("insertion") => added = count,
            Some(word) if word.starts_with("deletion") => removed = count,
            _ => {},
        }
    }
    (files, added, removed)
}

/// The branch against `base`, preferring `origin/<base>` when it exists so
/// a stale local base does not count commits already merged upstream.
pub async fn branch_summary(dir: &Path, base: &str) -> Result<BranchSummary> {
    let remote_base = format!("origin/{base}");
    let has_remote_base = Git::new(["rev-parse", "--verify", "--quiet", remote_base.as_str()])
        .run(dir, "git rev-parse")
        .await?
        .success;
    let base = if has_remote_base {
        remote_base
    } else {
        base.to_string()
    };
    let diff_range = format!("{base}...HEAD");
    let log_range = format!("{base}..HEAD");
    let shortstat = Git::new(["diff", "--shortstat", "--no-ext-diff", diff_range.as_str()])
        .output(dir, "git diff")
        .await?;
    let commits = Git::new(["rev-list", "--count", log_range.as_str()])
        .output(dir, "git rev-list")
        .await?;
    let commits = commits.trim().parse().unwrap_or_default();
    let status = status(dir).await?;
    let (files, added, removed) = parse_shortstat(&shortstat);
    Ok(BranchSummary {
        added,
        removed,
        files,
        commits,
        unpushed: if status.upstream.is_some() {
            status.ahead
        } else {
            commits
        },
        has_upstream: status.upstream.is_some(),
    })
}
