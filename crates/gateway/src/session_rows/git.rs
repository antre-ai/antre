//! The pull request or branch a session row shows, kept from the pull
//! request watcher's polls and from refreshes after git activity, so the
//! session list never asks git or GitHub itself.

use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use {antre_projects::git::BranchSummary, serde::Serialize};

use crate::git_workflow::{
    github::{CheckState, PrState, PullRequest},
    github_review::{PrComment, ReviewDecision},
    watch::Snapshot,
    watch_store::{PrWatch, WatchStatus},
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrRow {
    pub number: u64,
    pub url: String,
    pub state: PrState,
    /// `None` when the head commit has no checks, or not read yet.
    pub ci: Option<CheckState>,
    pub review: Option<ReviewDecision>,
    /// Comments by others since the agent last answered on the pull request.
    pub comments: u32,
}

fn waiting_comments(comments: &[PrComment]) -> u32 {
    let after_agent = comments
        .iter()
        .rposition(PrComment::by_agent)
        .map_or(0, |index| index + 1);
    u32::try_from(comments.len().saturating_sub(after_agent)).unwrap_or(u32::MAX)
}

impl PrRow {
    #[must_use]
    pub fn from_snapshot(snapshot: &Snapshot) -> Self {
        Self {
            ci: snapshot.checks.state,
            review: snapshot.review,
            comments: waiting_comments(&snapshot.comments),
            ..Self::from_pull(&snapshot.pull)
        }
    }

    #[must_use]
    pub fn from_pull(pull: &PullRequest) -> Self {
        Self {
            number: pull.number,
            url: pull.url.clone(),
            state: pull.state,
            ci: None,
            review: None,
            comments: 0,
        }
    }

    /// What the watch alone says, before its first poll.
    #[must_use]
    pub fn from_watch(watch: &PrWatch) -> Self {
        Self {
            number: watch.number,
            url: watch.url.clone(),
            state: match watch.status {
                WatchStatus::Open => PrState::Open,
                WatchStatus::Merged => PrState::Merged,
                WatchStatus::Closed => PrState::Closed,
            },
            ci: None,
            review: None,
            comments: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRow {
    pub name: String,
    pub added: u32,
    pub removed: u32,
    pub files: u32,
    pub commits: u32,
    pub unpushed: u32,
    pub pushed: bool,
}

impl BranchRow {
    #[must_use]
    pub fn new(name: String, summary: BranchSummary) -> Self {
        Self {
            name,
            added: summary.added,
            removed: summary.removed,
            files: summary.files,
            commits: summary.commits,
            unpushed: summary.unpushed,
            pushed: summary.has_upstream,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRow {
    pub branch: Option<BranchRow>,
    pub pr: Option<PrRow>,
}

impl GitRow {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.branch.is_none() && self.pr.is_none()
    }
}

#[derive(Debug, Clone)]
struct Cached {
    row: GitRow,
    refreshed: Option<Instant>,
    /// Last time GitHub was asked for a pull request on the branch.
    looked_up: Option<Instant>,
}

/// Git rows of the sessions that have a branch or a pull request.
#[derive(Debug, Default)]
pub struct GitRows {
    sessions: std::sync::Mutex<HashMap<String, Cached>>,
}

impl GitRows {
    fn with<T>(&self, run: impl FnOnce(&mut HashMap<String, Cached>) -> T) -> T {
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        run(&mut sessions)
    }

    fn entry<'a>(sessions: &'a mut HashMap<String, Cached>, key: &str) -> &'a mut Cached {
        sessions.entry(key.to_string()).or_insert_with(|| Cached {
            row: GitRow::default(),
            refreshed: None,
            looked_up: None,
        })
    }

    #[must_use]
    pub fn get(&self, key: &str) -> GitRow {
        self.with(|sessions| sessions.get(key).map(|cached| cached.row.clone()))
            .unwrap_or_default()
    }

    #[must_use]
    pub fn snapshot(&self) -> HashMap<String, GitRow> {
        self.with(|sessions| {
            sessions
                .iter()
                .filter(|(_, cached)| !cached.row.is_empty())
                .map(|(key, cached)| (key.clone(), cached.row.clone()))
                .collect()
        })
    }

    /// Store the pull request; returns the row when it changed.
    pub fn set_pull(&self, key: &str, pull: PrRow) -> Option<GitRow> {
        self.with(|sessions| {
            let cached = Self::entry(sessions, key);
            if cached.row.pr.as_ref() == Some(&pull) {
                return None;
            }
            cached.row.pr = Some(pull);
            Some(cached.row.clone())
        })
    }

    /// Fill in a pull request known only from its watch, keeping polled details.
    pub fn seed_pull(&self, key: &str, pull: PrRow) {
        self.with(|sessions| {
            let cached = Self::entry(sessions, key);
            let same = cached
                .row
                .pr
                .as_ref()
                .is_some_and(|known| known.number == pull.number && known.state == pull.state);
            if !same {
                cached.row.pr = Some(pull);
            }
        });
    }

    /// Store the branch; returns the row when it changed.
    pub fn set_branch(&self, key: &str, branch: Option<BranchRow>) -> Option<GitRow> {
        self.with(|sessions| {
            let cached = Self::entry(sessions, key);
            if cached.row.branch == branch {
                return None;
            }
            cached.row.branch = branch;
            Some(cached.row.clone())
        })
    }

    /// Claim a refresh of the session's branch unless one ran within `ttl`,
    /// so bursts of events and list loads read git once.
    pub fn claim_refresh(&self, key: &str, ttl: Duration) -> bool {
        self.with(|sessions| {
            let cached = Self::entry(sessions, key);
            if cached.refreshed.is_some_and(|at| at.elapsed() < ttl) {
                return false;
            }
            cached.refreshed = Some(Instant::now());
            true
        })
    }

    /// Claim a GitHub lookup for the session, at most once per `every`.
    pub fn claim_lookup(&self, key: &str, every: Duration) -> bool {
        self.with(|sessions| {
            let cached = Self::entry(sessions, key);
            if cached.looked_up.is_some_and(|at| at.elapsed() < every) {
                return false;
            }
            cached.looked_up = Some(Instant::now());
            true
        })
    }

    pub fn forget(&self, key: &str) {
        self.with(|sessions| sessions.remove(key));
    }
}

#[cfg(test)]
#[path = "git_tests.rs"]
mod tests;
