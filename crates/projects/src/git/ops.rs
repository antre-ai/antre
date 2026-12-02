use std::path::Path;

use serde::{Deserialize, Serialize};

use {
    super::{
        command::Git,
        diff::{DiffSide, file_diff, hunk_patch},
        path::RepoPath,
        status::status,
    },
    crate::{Error, Result},
};

/// Branches others build on: never pushed or rebased from a session.
pub const SHARED_BRANCHES: &[&str] = &["main", "master", "develop", "trunk"];

const REMOTE: &str = "origin";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HunkAction {
    Stage,
    Unstage,
}

pub async fn stage(dir: &Path, paths: &[RepoPath]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut args = vec!["add".to_string(), "--all".to_string(), "--".to_string()];
    args.extend(paths.iter().map(RepoPath::pathspec));
    Git::new(args).output(dir, "git add").await?;
    Ok(())
}

pub async fn unstage(dir: &Path, paths: &[RepoPath]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let born = status(dir).await?.head.is_some();
    // Before the first commit there is no HEAD to restore from.
    let mut args: Vec<String> = if born {
        vec!["restore".into(), "--staged".into(), "--".into()]
    } else {
        vec![
            "rm".into(),
            "--cached".into(),
            "-r".into(),
            "-q".into(),
            "--".into(),
        ]
    };
    args.extend(paths.iter().map(RepoPath::pathspec));
    Git::new(args).output(dir, "git restore --staged").await?;
    Ok(())
}

/// Throw away the working-tree changes of these files: tracked files go
/// back to their staged (or committed) content, untracked files are
/// deleted. Staged changes are kept.
pub async fn discard(dir: &Path, paths: &[RepoPath]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let files = status(dir).await?.files;
    let untracked = |path: &RepoPath| {
        files
            .iter()
            .any(|file| file.untracked && file.path == path.as_str())
    };
    let (new, tracked): (Vec<&RepoPath>, Vec<&RepoPath>) =
        paths.iter().partition(|path| untracked(path));
    if !tracked.is_empty() {
        let mut args = vec!["restore".to_string(), "--worktree".into(), "--".into()];
        args.extend(tracked.iter().map(|path| path.pathspec()));
        Git::new(args).output(dir, "git restore").await?;
    }
    if !new.is_empty() {
        let mut args = vec!["clean".to_string(), "-f".into(), "-q".into(), "--".into()];
        args.extend(new.iter().map(|path| path.pathspec()));
        Git::new(args).output(dir, "git clean").await?;
    }
    Ok(())
}

/// Stage one hunk of the working-tree diff, or unstage one of the index diff.
pub async fn apply_hunk(
    dir: &Path,
    path: &RepoPath,
    index: usize,
    header: &str,
    action: HunkAction,
) -> Result<()> {
    let side = match action {
        HunkAction::Stage => DiffSide::Unstaged,
        HunkAction::Unstage => DiffSide::Staged,
    };
    let diff = file_diff(dir, path, side).await?;
    let patch = hunk_patch(&diff, index, header)?;
    let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
    if action == HunkAction::Unstage {
        args.push("--reverse");
    }
    args.push("-");
    Git::new(args)
        .stdin(patch.as_bytes())
        .output(dir, "git apply --cached")
        .await?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub sha: String,
    pub subject: String,
}

pub async fn commit(dir: &Path, message: &str) -> Result<Commit> {
    let message = message.trim();
    if message.is_empty() {
        return Err(Error::command_failed(
            "git commit",
            "the commit message is empty",
        ));
    }
    if !status(dir).await?.has_staged() {
        return Err(Error::command_failed("git commit", "nothing is staged"));
    }
    Git::new(["commit", "--quiet", "--file=-"])
        .stdin(message.as_bytes())
        .output(dir, "git commit")
        .await?;
    let sha = Git::new(["rev-parse", "HEAD"])
        .output(dir, "git rev-parse")
        .await?
        .trim()
        .to_string();
    let subject = message.lines().next().unwrap_or_default().to_string();
    Ok(Commit { sha, subject })
}

/// The branch HEAD is on, refused when detached or shared.
pub async fn session_branch(dir: &Path) -> Result<String> {
    let branch = status(dir)
        .await?
        .branch
        .ok_or_else(|| Error::command_failed("branch", "HEAD is detached"))?;
    if SHARED_BRANCHES.contains(&branch.as_str()) {
        return Err(Error::command_failed(
            "branch",
            format!("{branch} is a shared branch; work on a session branch instead"),
        ));
    }
    Ok(branch)
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PushOptions {
    /// Replace the remote branch after a rebase, only if it is still where
    /// this clone last saw it.
    pub force_with_lease: bool,
}

/// Push the session branch to `origin` and track it. `auth_env` carries
/// credentials as git config entries, never on the command line.
pub async fn push(
    dir: &Path,
    options: PushOptions,
    auth_env: Vec<(String, String)>,
) -> Result<String> {
    let branch = session_branch(dir).await?;
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut args = vec!["push", "--porcelain", "-u"];
    if options.force_with_lease {
        args.push("--force-with-lease");
    }
    args.extend([REMOTE, refspec.as_str()]);
    Git::new(args)
        .envs(auth_env)
        .output(dir, "git push")
        .await?;
    Ok(branch)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RebaseOutcome {
    Rebased {
        onto: String,
    },
    /// The rebase stopped; it was aborted and the branch is unchanged.
    Conflicts {
        onto: String,
        files: Vec<String>,
    },
}

/// Rebase the session branch on `base`, fetched from `origin` first when
/// the repository has one. Never merges.
pub async fn rebase(
    dir: &Path,
    base: &str,
    auth_env: Vec<(String, String)>,
) -> Result<RebaseOutcome> {
    let branch = session_branch(dir).await?;
    if branch == base {
        return Err(Error::command_failed(
            "git rebase",
            "the branch is its own base",
        ));
    }
    if !status(dir).await?.files.iter().all(|file| file.untracked) {
        return Err(Error::command_failed(
            "git rebase",
            "commit or discard the changes first",
        ));
    }
    let onto = if super::remote::remote_url(dir, REMOTE).await?.is_some() {
        let refspec = format!("+refs/heads/{base}:refs/remotes/{REMOTE}/{base}");
        Git::new(["fetch", "--quiet", REMOTE, refspec.as_str()])
            .envs(auth_env)
            .output(dir, "git fetch")
            .await?;
        format!("{REMOTE}/{base}")
    } else {
        base.to_string()
    };
    let output = Git::new(["rebase", onto.as_str()])
        .env("GIT_EDITOR", "true")
        .run(dir, "git rebase")
        .await?;
    if output.success {
        return Ok(RebaseOutcome::Rebased { onto });
    }
    let files = Git::new(["diff", "--name-only", "--diff-filter=U", "-z"])
        .output(dir, "git diff")
        .await
        .map(|raw| {
            raw.split('\0')
                .filter(|name| !name.is_empty())
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let abort = Git::new(["rebase", "--abort"])
        .run(dir, "git rebase --abort")
        .await?;
    if files.is_empty() || !abort.success {
        return Err(Error::command_failed(
            "git rebase",
            output.stderr.trim().to_string(),
        ));
    }
    Ok(RebaseOutcome::Conflicts { onto, files })
}

/// Commit subjects and bodies on the branch since `base`, oldest first.
pub async fn log_since(dir: &Path, base: &str, limit: usize) -> Result<String> {
    let range = format!("{base}..HEAD");
    let max = format!("--max-count={limit}");
    Git::new([
        "log",
        "--reverse",
        "--format=%s%n%n%b",
        max.as_str(),
        range.as_str(),
    ])
    .output(dir, "git log")
    .await
}

/// The last commit subjects, to match the repository's style.
pub async fn recent_subjects(dir: &Path, limit: usize) -> Result<String> {
    let max = format!("--max-count={limit}");
    let output = Git::new(["log", "--format=%s", max.as_str()])
        .run(dir, "git log")
        .await?;
    Ok(if output.success {
        output.stdout
    } else {
        String::new()
    })
}

/// The staged diff, or `base...HEAD` for a pull request, cut at `max_bytes`.
pub async fn diff_text(dir: &Path, range: Option<&str>, max_bytes: usize) -> Result<String> {
    let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--stat", "--patch"];
    match range {
        Some(range) => args.push(range),
        None => args.push("--cached"),
    }
    let mut text = Git::new(args).output(dir, "git diff").await?;
    if text.len() > max_bytes {
        let cut = (0..=max_bytes)
            .rev()
            .find(|index| text.is_char_boundary(*index))
            .unwrap_or(0);
        text.truncate(cut);
        text.push_str("\n[diff truncated]\n");
    }
    Ok(text)
}
