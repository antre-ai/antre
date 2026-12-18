#![allow(clippy::unwrap_used)]

use {
    super::*,
    crate::git_workflow::{
        github::{Check, summarize},
        github_review::{AGENT_MARKER, CommentKind},
    },
};

fn comment(id: u64, body: &str) -> PrComment {
    PrComment {
        id,
        kind: CommentKind::Conversation,
        author: "rev".into(),
        body: body.into(),
        path: None,
        line: None,
        url: String::new(),
        created_at: format!("t{id}"),
        changes_requested: false,
    }
}

fn pull(state: PrState) -> PullRequest {
    PullRequest {
        number: 214,
        url: "https://github.com/o/r/pull/214".into(),
        title: "t".into(),
        state,
        base: "main".into(),
        head_sha: "abc".into(),
        conflicted: false,
    }
}

#[test]
fn only_comments_since_the_agents_last_answer_wait() {
    assert_eq!(waiting_comments(&[]), 0);
    assert_eq!(waiting_comments(&[comment(1, "a"), comment(2, "b")]), 2);
    let answered = [
        comment(1, "a"),
        comment(2, &format!("fixed {AGENT_MARKER}")),
        comment(3, "c"),
    ];
    assert_eq!(waiting_comments(&answered), 1);
}

#[test]
fn a_polled_pull_request_carries_ci_review_and_comments() {
    let snapshot = Snapshot {
        pull: pull(PrState::Open),
        checks: summarize(vec![Check {
            name: "test".into(),
            state: CheckState::Failure,
            url: None,
        }]),
        comments: vec![comment(1, "nit"), comment(2, "why?")],
        review: Some(ReviewDecision::ChangesRequested),
    };
    let row = PrRow::from_snapshot(&snapshot);
    assert_eq!(row.number, 214);
    assert_eq!(row.ci, Some(CheckState::Failure));
    assert_eq!(row.review, Some(ReviewDecision::ChangesRequested));
    assert_eq!(row.comments, 2);
}

#[test]
fn a_fixed_pull_request_replaces_the_blocked_one() {
    let rows = GitRows::default();
    let blocked = PrRow {
        ci: Some(CheckState::Failure),
        comments: 2,
        ..PrRow::from_pull(&pull(PrState::Open))
    };
    assert!(rows.set_pull("s", blocked.clone()).is_some());
    assert!(rows.set_pull("s", blocked).is_none(), "same poll, no event");
    let green = PrRow {
        ci: Some(CheckState::Success),
        review: Some(ReviewDecision::Approved),
        ..PrRow::from_pull(&pull(PrState::Open))
    };
    let row = rows.set_pull("s", green).unwrap();
    assert_eq!(row.pr.unwrap().ci, Some(CheckState::Success));
}

#[test]
fn a_watch_seeds_the_pull_request_without_losing_polled_details() {
    let rows = GitRows::default();
    let polled = PrRow {
        ci: Some(CheckState::Pending),
        ..PrRow::from_pull(&pull(PrState::Open))
    };
    rows.set_pull("s", polled.clone());
    let watch = PrWatch {
        session_key: "s".into(),
        host: "github.com".into(),
        owner: "o".into(),
        repo: "r".into(),
        number: 214,
        url: polled.url.clone(),
        autofix: false,
        status: WatchStatus::Open,
        last_inline_id: 0,
        last_conversation_id: 0,
        last_review_id: 0,
        reported_failure: None,
        reported_conflict: None,
        wakes: 0,
    };
    rows.seed_pull("s", PrRow::from_watch(&watch));
    assert_eq!(rows.get("s").pr, Some(polled));

    let merged = PrWatch {
        status: WatchStatus::Merged,
        ..watch
    };
    rows.seed_pull("s", PrRow::from_watch(&merged));
    assert_eq!(rows.get("s").pr.unwrap().state, PrState::Merged);
}

#[test]
fn branches_are_read_once_per_burst_and_empty_rows_stay_out() {
    let rows = GitRows::default();
    assert!(rows.claim_refresh("s", Duration::from_secs(60)));
    assert!(!rows.claim_refresh("s", Duration::from_secs(60)));
    assert!(rows.claim_refresh("s", Duration::ZERO));
    assert!(rows.snapshot().is_empty());

    let branch = BranchRow::new("antre/s".into(), BranchSummary {
        added: 412,
        removed: 380,
        files: 23,
        commits: 3,
        unpushed: 3,
        has_upstream: false,
    });
    assert!(rows.set_branch("s", Some(branch.clone())).is_some());
    assert!(rows.set_branch("s", Some(branch)).is_none());
    assert_eq!(rows.snapshot().len(), 1);
    assert!(rows.claim_lookup("s", Duration::from_secs(600)));
    assert!(!rows.claim_lookup("s", Duration::from_secs(600)));
    rows.forget("s");
    assert!(rows.snapshot().is_empty());
}
