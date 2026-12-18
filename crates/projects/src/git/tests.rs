#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;

use {
    super::{command::Git, *},
    crate::WorktreeManager,
};

async fn git(dir: &Path, args: &[&str]) -> String {
    Git::new(args.iter().copied())
        .output(dir, "test git")
        .await
        .unwrap()
}

async fn init_repo(dir: &Path) {
    git(dir, &["init", "-q", "-b", "main"]).await;
    for (key, value) in [
        ("user.email", "test@example.com"),
        ("user.name", "Test"),
        ("commit.gpgsign", "false"),
        ("core.hooksPath", "/nonexistent-hooks"),
    ] {
        git(dir, &["config", key, value]).await;
    }
}

/// A repository on `main` with one commit, cloned from a bare `origin`.
async fn repo_with_origin() -> (tempfile::TempDir, std::path::PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let origin = root.path().join("origin.git");
    let work = root.path().join("work");
    std::fs::create_dir_all(&work).unwrap();
    git(root.path(), &[
        "init",
        "-q",
        "--bare",
        "-b",
        "main",
        "origin.git",
    ])
    .await;
    init_repo(&work).await;
    std::fs::write(work.join("a.txt"), "one\ntwo\nthree\n").unwrap();
    git(&work, &["add", "a.txt"]).await;
    git(&work, &["commit", "-q", "-m", "init"]).await;
    git(&work, &[
        "remote",
        "add",
        "origin",
        origin.to_str().unwrap(),
    ])
    .await;
    git(&work, &["push", "-q", "origin", "main"]).await;
    (root, work)
}

fn paths(raw: &[&str]) -> Vec<RepoPath> {
    raw.iter()
        .map(|path| RepoPath::parse(path).unwrap())
        .collect()
}

#[tokio::test]
async fn files_are_staged_and_unstaged() {
    let (_root, work) = repo_with_origin().await;
    std::fs::write(work.join("a.txt"), "one\nTWO\nthree\n").unwrap();
    std::fs::write(work.join("new file.txt"), "hello\n").unwrap();

    let before = status(&work).await.unwrap();
    assert_eq!(before.branch.as_deref(), Some("main"));
    assert_eq!(before.files.len(), 2);
    assert!(!before.has_staged());

    stage(&work, &paths(&["a.txt", "new file.txt"]))
        .await
        .unwrap();
    let staged = status(&work).await.unwrap();
    assert!(staged.files.iter().all(|file| file.staged.is_some()));

    unstage(&work, &paths(&["new file.txt"])).await.unwrap();
    let after = status(&work).await.unwrap();
    let new_file = after
        .files
        .iter()
        .find(|file| file.path == "new file.txt")
        .unwrap();
    assert!(new_file.untracked);
}

#[tokio::test]
async fn discard_restores_tracked_files_keeps_staged_and_deletes_new_ones() {
    let (_root, work) = repo_with_origin().await;
    std::fs::write(work.join("a.txt"), "staged\n").unwrap();
    stage(&work, &paths(&["a.txt"])).await.unwrap();
    std::fs::write(work.join("a.txt"), "staged\nthen edited\n").unwrap();
    std::fs::write(work.join("new file.txt"), "hello\n").unwrap();
    std::fs::write(work.join("kept.txt"), "kept\n").unwrap();

    discard(&work, &paths(&["a.txt", "new file.txt"]))
        .await
        .unwrap();

    assert_eq!(
        std::fs::read_to_string(work.join("a.txt")).unwrap(),
        "staged\n"
    );
    assert!(!work.join("new file.txt").exists());
    assert!(work.join("kept.txt").exists());
    let after = status(&work).await.unwrap();
    let edited = after
        .files
        .iter()
        .find(|file| file.path == "a.txt")
        .unwrap();
    assert!(edited.staged.is_some() && edited.unstaged.is_none());
}

#[tokio::test]
async fn a_single_hunk_is_staged_then_unstaged() {
    let (_root, work) = repo_with_origin().await;
    let lines: Vec<String> = (1..=30).map(|n| format!("line {n}")).collect();
    std::fs::write(work.join("long.txt"), lines.join("\n") + "\n").unwrap();
    git(&work, &["add", "long.txt"]).await;
    git(&work, &["commit", "-q", "-m", "long"]).await;
    let mut edited = lines.clone();
    edited[1] = "line 2 edited".into();
    edited[27] = "line 28 edited".into();
    std::fs::write(work.join("long.txt"), edited.join("\n") + "\n").unwrap();

    let path = RepoPath::parse("long.txt").unwrap();
    let FileDiff::Text { hunks, .. } = file_diff(&work, &path, DiffSide::Unstaged).await.unwrap()
    else {
        panic!("expected a text diff");
    };
    assert_eq!(hunks.len(), 2);

    apply_hunk(&work, &path, 1, &hunks[1].header, HunkAction::Stage)
        .await
        .unwrap();
    let staged = git(&work, &["diff", "--cached"]).await;
    assert!(staged.contains("+line 28 edited"));
    assert!(!staged.contains("+line 2 edited"));

    let FileDiff::Text {
        hunks: index_hunks, ..
    } = file_diff(&work, &path, DiffSide::Staged).await.unwrap()
    else {
        panic!("expected a text diff");
    };
    apply_hunk(&work, &path, 0, &index_hunks[0].header, HunkAction::Unstage)
        .await
        .unwrap();
    assert!(git(&work, &["diff", "--cached"]).await.is_empty());

    let stale = apply_hunk(&work, &path, 0, "@@ -1 +1 @@", HunkAction::Stage).await;
    assert!(stale.is_err());
}

#[tokio::test]
async fn commit_push_and_shared_branch_refusal() {
    let (root, work) = repo_with_origin().await;
    std::fs::write(work.join("a.txt"), "changed\n").unwrap();

    assert!(commit(&work, "msg").await.is_err(), "nothing staged");
    stage(&work, &paths(&["a.txt"])).await.unwrap();
    assert!(commit(&work, "  ").await.is_err(), "empty message");

    let pushed_main = push(&work, PushOptions::default(), Vec::new()).await;
    assert!(pushed_main.is_err(), "main must never be pushed");

    git(&work, &["switch", "-q", "-c", "antre/s1"]).await;
    let done = commit(&work, "feat: change a\n\nbody").await.unwrap();
    assert_eq!(done.subject, "feat: change a");
    assert_eq!(done.sha.len(), 40);

    let branch = push(&work, PushOptions::default(), Vec::new())
        .await
        .unwrap();
    assert_eq!(branch, "antre/s1");
    let remote = git(&root.path().join("origin.git"), &["rev-parse", "antre/s1"]).await;
    assert_eq!(remote.trim(), done.sha);
    let tracked = status(&work).await.unwrap();
    assert_eq!(tracked.upstream.as_deref(), Some("origin/antre/s1"));
    assert_eq!((tracked.ahead, tracked.behind), (0, 0));
}

#[tokio::test]
async fn rebase_moves_the_branch_or_reports_conflicts() {
    let (root, work) = repo_with_origin().await;
    git(&work, &["switch", "-q", "-c", "antre/s1"]).await;
    std::fs::write(work.join("b.txt"), "mine\n").unwrap();
    git(&work, &["add", "b.txt"]).await;
    git(&work, &["commit", "-q", "-m", "b"]).await;

    // Someone else moves main on origin.
    let other = root.path().join("other");
    git(root.path(), &["clone", "-q", "origin.git", "other"]).await;
    init_repo(&other).await;
    std::fs::write(other.join("c.txt"), "theirs\n").unwrap();
    git(&other, &["add", "c.txt"]).await;
    git(&other, &["commit", "-q", "-m", "c"]).await;
    git(&other, &["push", "-q", "origin", "main"]).await;

    let outcome = rebase(&work, "main", Vec::new()).await.unwrap();
    assert_eq!(outcome, RebaseOutcome::Rebased {
        onto: "origin/main".into()
    });
    assert!(work.join("c.txt").exists());

    std::fs::write(other.join("b.txt"), "conflicting\n").unwrap();
    git(&other, &["add", "b.txt"]).await;
    git(&other, &["commit", "-q", "-m", "b too"]).await;
    git(&other, &["push", "-q", "origin", "main"]).await;
    let head_before = git(&work, &["rev-parse", "HEAD"]).await;
    let RebaseOutcome::Conflicts { files, .. } = rebase(&work, "main", Vec::new()).await.unwrap()
    else {
        panic!("expected conflicts");
    };
    assert_eq!(files, vec!["b.txt".to_string()]);
    assert_eq!(git(&work, &["rev-parse", "HEAD"]).await, head_before);

    std::fs::write(work.join("a.txt"), "dirty\n").unwrap();
    assert!(
        rebase(&work, "main", Vec::new()).await.is_err(),
        "dirty tree"
    );
}

#[tokio::test]
async fn a_session_worktree_is_removed_keeping_or_deleting_its_branch() {
    let (_root, work) = repo_with_origin().await;
    WorktreeManager::create(&work, "s1").await.unwrap();
    let wt = work.join(".antre-worktrees/s1");
    std::fs::write(wt.join("a.txt"), "dirty\n").unwrap();
    assert!(
        WorktreeManager::remove(&work, "s1", false, false)
            .await
            .is_err()
    );

    let branch = WorktreeManager::remove(&work, "s1", false, true)
        .await
        .unwrap();
    assert_eq!(branch.as_deref(), Some("antre/s1"));
    assert!(!wt.exists());
    assert!(
        git(&work, &["branch", "--list", "antre/s1"])
            .await
            .contains("antre/s1")
    );

    WorktreeManager::create(&work, "s2").await.unwrap();
    WorktreeManager::remove(&work, "s2", true, false)
        .await
        .unwrap();
    assert!(
        git(&work, &["branch", "--list", "antre/s2"])
            .await
            .is_empty()
    );
    assert!(
        WorktreeManager::remove(&work, "s2", true, false)
            .await
            .is_err()
    );
}

#[test]
fn remote_parsing_is_reexported() {
    assert!(parse_remote("git@github.com:o/r.git").is_some());
}

#[test]
fn shortstat_is_parsed_whatever_is_missing() {
    use super::summary::parse_shortstat;
    assert_eq!(
        parse_shortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)\n"),
        (3, 10, 2)
    );
    assert_eq!(
        parse_shortstat(" 1 file changed, 1 insertion(+)"),
        (1, 1, 0)
    );
    assert_eq!(
        parse_shortstat(" 1 file changed, 4 deletions(-)"),
        (1, 0, 4)
    );
    assert_eq!(parse_shortstat(""), (0, 0, 0));
}

#[tokio::test]
async fn branch_summary_counts_lines_commits_and_unpushed_work() {
    let (_root, work) = repo_with_origin().await;
    git(&work, &["switch", "-q", "-c", "antre/s1"]).await;
    std::fs::write(work.join("a.txt"), "one\nTWO\nthree\nfour\n").unwrap();
    git(&work, &["commit", "-q", "-am", "edit"]).await;
    std::fs::write(work.join("b.txt"), "new\n").unwrap();
    git(&work, &["add", "b.txt"]).await;
    git(&work, &["commit", "-q", "-m", "add b"]).await;

    let summary = branch_summary(&work, "main").await.unwrap();
    assert_eq!(summary, BranchSummary {
        added: 3,
        removed: 1,
        files: 2,
        commits: 2,
        unpushed: 2,
        has_upstream: false,
    });

    git(&work, &["push", "-q", "-u", "origin", "antre/s1"]).await;
    std::fs::write(work.join("c.txt"), "c\n").unwrap();
    git(&work, &["add", "c.txt"]).await;
    git(&work, &["commit", "-q", "-m", "add c"]).await;
    let summary = branch_summary(&work, "main").await.unwrap();
    assert_eq!(summary.commits, 3);
    assert_eq!(summary.unpushed, 1);
    assert!(summary.has_upstream);
}
