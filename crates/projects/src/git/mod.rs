//! Git porcelain for a session's working tree: status, per-file and per-hunk
//! staging, commit, push and rebase. Shells out to `git`, like
//! [`crate::worktree`], so the user's hooks, signing and credential helpers
//! apply as they would in a terminal.

pub mod command;
pub mod diff;
pub mod ops;
pub mod path;
pub mod remote;
pub mod status;
pub mod summary;

#[cfg(test)]
mod tests;

pub use {
    diff::{DiffSide, FileDiff, Hunk, HunkLine, LineKind, file_diff},
    ops::{
        Commit, HunkAction, PushOptions, RebaseOutcome, SHARED_BRANCHES, apply_hunk, commit,
        discard, push, rebase, session_branch, stage, unstage,
    },
    path::RepoPath,
    remote::{RemoteRepo, parse_remote, remote_url},
    status::{Change, RepoStatus, StatusFile, status},
    summary::{BranchSummary, branch_summary},
};
