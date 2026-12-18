//! What changed on a watched pull request since the last look, and the
//! messages that follow: a notice in the session, or with auto-fix a turn
//! that asks the agent to fix it.

use std::fmt::Write as _;

use super::{
    github::{CheckState, Checks, PrState, PullRequest},
    github_review::{CommentKind, PrComment, ReviewDecision},
    watch_store::{PrWatch, WatchStatus},
};

/// Auto-fix turns per pull request; past this the user takes over, so a
/// fix that keeps failing never loops for good.
pub const MAX_WAKES: u32 = 10;
/// Characters of a comment quoted to the agent.
const COMMENT_EXCERPT: usize = 1_500;

#[derive(Debug, Clone)]
pub struct Snapshot {
    pub pull: PullRequest,
    pub checks: Checks,
    pub comments: Vec<PrComment>,
    pub review: Option<ReviewDecision>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrEvent {
    ChecksFailed {
        sha: String,
        failed: Vec<(String, Option<String>)>,
    },
    Conflict {
        sha: String,
        base: String,
    },
    Comments(Vec<PrComment>),
    Ended {
        merged: bool,
    },
}

fn last_id(watch: &mut PrWatch, kind: CommentKind) -> &mut u64 {
    match kind {
        CommentKind::Inline => &mut watch.last_inline_id,
        CommentKind::Conversation => &mut watch.last_conversation_id,
        CommentKind::Review => &mut watch.last_review_id,
    }
}

fn seen(watch: &PrWatch, kind: CommentKind) -> u64 {
    match kind {
        CommentKind::Inline => watch.last_inline_id,
        CommentKind::Conversation => watch.last_conversation_id,
        CommentKind::Review => watch.last_review_id,
    }
}

/// A new watch starts after the comments already there.
pub fn baseline(watch: &mut PrWatch, comments: &[PrComment]) {
    for comment in comments {
        let last = last_id(watch, comment.kind);
        *last = (*last).max(comment.id);
    }
}

/// Compare `snapshot` with what `watch` already reported, and advance
/// `watch` past it.
pub fn evaluate(watch: &mut PrWatch, snapshot: &Snapshot) -> Vec<PrEvent> {
    let pull = &snapshot.pull;
    match pull.state {
        PrState::Merged | PrState::Closed => {
            let merged = pull.state == PrState::Merged;
            watch.status = if merged {
                WatchStatus::Merged
            } else {
                WatchStatus::Closed
            };
            return vec![PrEvent::Ended { merged }];
        },
        PrState::Open | PrState::Draft => {},
    }

    let mut events = Vec::new();
    if snapshot.checks.state == Some(CheckState::Failure) {
        let mut failed: Vec<(String, Option<String>)> = snapshot
            .checks
            .items
            .iter()
            .filter(|check| check.state == CheckState::Failure)
            .map(|check| (check.name.clone(), check.url.clone()))
            .collect();
        failed.sort();
        let names: Vec<&str> = failed.iter().map(|(name, _)| name.as_str()).collect();
        let key = format!("{}:{}", pull.head_sha, names.join(","));
        if watch.reported_failure.as_deref() != Some(key.as_str()) {
            watch.reported_failure = Some(key);
            events.push(PrEvent::ChecksFailed {
                sha: pull.head_sha.clone(),
                failed,
            });
        }
    }
    if pull.conflicted && watch.reported_conflict.as_deref() != Some(pull.head_sha.as_str()) {
        watch.reported_conflict = Some(pull.head_sha.clone());
        events.push(PrEvent::Conflict {
            sha: pull.head_sha.clone(),
            base: pull.base.clone(),
        });
    }
    let fresh: Vec<PrComment> = snapshot
        .comments
        .iter()
        .filter(|comment| comment.id > seen(watch, comment.kind))
        .filter(|comment| !comment.by_agent())
        .cloned()
        .collect();
    baseline(watch, &snapshot.comments);
    if !fresh.is_empty() {
        events.push(PrEvent::Comments(fresh));
    }
    events
}

fn short(sha: &str) -> &str {
    sha.get(..7).unwrap_or(sha)
}

fn excerpt(body: &str) -> String {
    let body = body.trim();
    if body.chars().count() <= COMMENT_EXCERPT {
        return body.to_string();
    }
    let mut cut: String = body.chars().take(COMMENT_EXCERPT).collect();
    cut.push('…');
    cut
}

fn describe(events: &[PrEvent], out: &mut String) {
    for event in events {
        match event {
            PrEvent::ChecksFailed { sha, failed } => {
                let _ = writeln!(out, "CI failed on {}:", short(sha));
                for (name, url) in failed {
                    match url {
                        Some(url) => {
                            let _ = writeln!(out, "- {name} ({url})");
                        },
                        None => {
                            let _ = writeln!(out, "- {name}");
                        },
                    }
                }
            },
            PrEvent::Conflict { base, .. } => {
                let _ = writeln!(out, "The branch has merge conflicts with {base}.");
            },
            PrEvent::Comments(comments) => {
                let _ = writeln!(out, "New review comments:");
                for comment in comments {
                    let place = match (&comment.path, comment.line) {
                        (Some(path), Some(line)) => format!(" on {path}:{line}"),
                        (Some(path), None) => format!(" on {path}"),
                        _ => String::new(),
                    };
                    let verdict = if comment.changes_requested {
                        " (changes requested)"
                    } else {
                        ""
                    };
                    let reply = match comment.kind {
                        CommentKind::Inline => format!(", comment_id {}", comment.id),
                        CommentKind::Conversation | CommentKind::Review => String::new(),
                    };
                    let _ = writeln!(
                        out,
                        "- {}{place}{verdict}{reply}:\n  > {}",
                        comment.author,
                        excerpt(&comment.body).replace('\n', "\n  > ")
                    );
                }
            },
            PrEvent::Ended { .. } => {},
        }
    }
}

/// The turn auto-fix starts in the session.
#[must_use]
pub fn wake_prompt(watch: &PrWatch, events: &[PrEvent]) -> String {
    let mut text = format!(
        "[Auto-fix] Pull request #{} ({}/{}) needs attention.\n\n",
        watch.number, watch.owner, watch.repo
    );
    describe(events, &mut text);
    text.push_str("\nWhat to do:\n");
    for event in events {
        let step = match event {
            PrEvent::ChecksFailed { .. } => {
                "- Find why the checks failed (read their logs, reproduce locally), fix it on \
                 the session branch and commit."
            },
            PrEvent::Conflict { .. } => {
                "- Rebase the session branch on the base branch (git fetch, then git rebase: \
                 never merge), resolve the conflicts, run the tests, and push with \
                 force_with_lease."
            },
            PrEvent::Comments(_) => {
                "- Address the comments: change the code where they ask for it and commit. \
                 Then answer each one with pr_reply (pass comment_id for inline comments) \
                 saying what you changed, or why you did not."
            },
            PrEvent::Ended { .. } => continue,
        };
        text.push_str(step);
        text.push('\n');
    }
    text.push_str(
        "- Push the session branch with the git_push tool. Never merge the pull request and \
         never push the base branch.\n- End with a short report of what you did.",
    );
    text
}

/// The notice posted in the session when auto-fix is off.
#[must_use]
pub fn notice(watch: &PrWatch, events: &[PrEvent]) -> (String, String) {
    let title = format!("Pull request #{}", watch.number);
    let mut text = String::new();
    describe(events, &mut text);
    text.push_str("\nTurn on auto-fix in the Git tab to let the agent handle it.");
    (title, text)
}

/// The wrap-up line once the pull request is merged or closed.
#[must_use]
pub fn wrap_up(watch: &PrWatch, merged: bool) -> (String, String) {
    let outcome = if merged {
        "merged"
    } else {
        "closed without merging"
    };
    (
        format!("Pull request #{} {outcome}", watch.number),
        format!(
            "{} was {outcome}. The session's work is done: you can archive this session \
             from the Git tab or the sessions list.",
            watch.url
        ),
    )
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, crate::git_workflow::github::Check};

    fn new_watch() -> PrWatch {
        PrWatch {
            session_key: "s".into(),
            host: "github.com".into(),
            owner: "o".into(),
            repo: "r".into(),
            number: 7,
            url: "https://github.com/o/r/pull/7".into(),
            autofix: true,
            status: WatchStatus::Open,
            last_inline_id: 0,
            last_conversation_id: 0,
            last_review_id: 0,
            reported_failure: None,
            reported_conflict: None,
            wakes: 0,
        }
    }

    fn pull(state: PrState, sha: &str, conflicted: bool) -> PullRequest {
        PullRequest {
            number: 7,
            url: "u".into(),
            title: "t".into(),
            state,
            base: "main".into(),
            head_sha: sha.into(),
            conflicted,
        }
    }

    fn check(name: &str, state: CheckState) -> Check {
        Check {
            name: name.into(),
            state,
            url: Some(format!("https://ci/{name}")),
        }
    }

    fn comment(id: u64, kind: CommentKind, body: &str) -> PrComment {
        PrComment {
            id,
            kind,
            author: "rev".into(),
            body: body.into(),
            path: (kind == CommentKind::Inline).then(|| "src/lib.rs".into()),
            line: (kind == CommentKind::Inline).then_some(3),
            url: "u".into(),
            created_at: "t".into(),
            changes_requested: false,
        }
    }

    fn snapshot(pull: PullRequest, checks: Vec<Check>, comments: Vec<PrComment>) -> Snapshot {
        let checks = crate::git_workflow::github::summarize(checks);
        Snapshot {
            pull,
            checks,
            comments,
            review: None,
        }
    }

    #[test]
    fn a_ci_failure_is_reported_once_per_commit_and_set_of_checks() {
        let mut watch = new_watch();
        let failing = snapshot(
            pull(PrState::Open, "aaaaaaaa1", false),
            vec![
                check("test", CheckState::Failure),
                check("lint", CheckState::Success),
            ],
            vec![],
        );
        let events = evaluate(&mut watch, &failing);
        assert_eq!(events, vec![PrEvent::ChecksFailed {
            sha: "aaaaaaaa1".into(),
            failed: vec![("test".into(), Some("https://ci/test".into()))],
        }]);
        assert!(evaluate(&mut watch, &failing).is_empty());

        let still_failing_after_push = snapshot(
            pull(PrState::Open, "bbbbbbbb2", false),
            vec![check("test", CheckState::Failure)],
            vec![],
        );
        assert_eq!(evaluate(&mut watch, &still_failing_after_push).len(), 1);

        let pending = snapshot(
            pull(PrState::Open, "ccccccc3", false),
            vec![check("test", CheckState::Pending)],
            vec![],
        );
        assert!(evaluate(&mut watch, &pending).is_empty());
    }

    #[test]
    fn conflicts_and_new_comments_are_reported_and_the_agents_own_are_not() {
        let mut watch = new_watch();
        let old = comment(5, CommentKind::Conversation, "old");
        baseline(&mut watch, std::slice::from_ref(&old));
        assert_eq!(watch.last_conversation_id, 5);

        let mine = comment(
            9,
            CommentKind::Conversation,
            &crate::git_workflow::github_review::agent_body("done"),
        );
        let inline = comment(3, CommentKind::Inline, "rename this");
        let review = comment(1, CommentKind::Review, "please split");
        let current = snapshot(
            pull(PrState::Open, "aaaaaaaa1", true),
            vec![check("test", CheckState::Success)],
            vec![old, mine, inline.clone(), review.clone()],
        );
        let events = evaluate(&mut watch, &current);
        assert_eq!(events, vec![
            PrEvent::Conflict {
                sha: "aaaaaaaa1".into(),
                base: "main".into()
            },
            PrEvent::Comments(vec![inline, review]),
        ]);
        assert_eq!(watch.last_conversation_id, 9);
        assert!(evaluate(&mut watch, &current).is_empty());
    }

    #[test]
    fn a_merged_or_closed_pull_request_ends_the_watch() {
        let mut watch = new_watch();
        let merged = snapshot(pull(PrState::Merged, "a", true), vec![], vec![]);
        assert_eq!(evaluate(&mut watch, &merged), vec![PrEvent::Ended {
            merged: true
        }]);
        assert_eq!(watch.status, WatchStatus::Merged);
        let mut other = new_watch();
        evaluate(
            &mut other,
            &snapshot(pull(PrState::Closed, "a", false), vec![], vec![]),
        );
        assert_eq!(other.status, WatchStatus::Closed);
        let (title, text) = wrap_up(&watch, true);
        assert_eq!(title, "Pull request #7 merged");
        assert!(text.contains("archive this session"));
    }

    #[test]
    fn the_wake_prompt_says_what_failed_and_forbids_merging() {
        let watch = new_watch();
        let events = vec![
            PrEvent::ChecksFailed {
                sha: "abcdef123".into(),
                failed: vec![("test".into(), Some("https://ci/test".into()))],
            },
            PrEvent::Comments(vec![comment(3, CommentKind::Inline, "rename\nthis")]),
        ];
        let prompt = wake_prompt(&watch, &events);
        assert!(prompt.starts_with("[Auto-fix] Pull request #7 (o/r)"));
        assert!(prompt.contains("CI failed on abcdef1:\n- test (https://ci/test)"));
        assert!(prompt.contains("- rev on src/lib.rs:3, comment_id 3:\n  > rename\n  > this"));
        assert!(prompt.contains("git_push"));
        assert!(prompt.contains("Never merge"));
        assert!(!prompt.contains("force_with_lease"));
        let (title, text) = notice(&watch, &events);
        assert_eq!(title, "Pull request #7");
        assert!(text.contains("Turn on auto-fix"));
    }
}
