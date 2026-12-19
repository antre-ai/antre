//! RPCs of the session git workflow (`git.*`). Reads and local changes need
//! the read and write scopes; `git.push`, `git.pr.create`, `git.discard`
//! and `git.worktree.remove` are left out of both lists so only an admin
//! login, a person clicking in the UI, can run them.

use {
    antre_projects::{
        WorktreeManager,
        git::{self as repo_git, DiffSide, HunkAction, RemoteRepo, RepoPath},
    },
    secrecy::SecretString,
    serde::Deserialize,
};

use {
    super::{
        side_panes::{invalid, session_key},
        *,
    },
    crate::{
        git_workflow::{
            github::{GithubClient, NewPullRequest},
            repo::{SessionRepo, origin, origin_url, push_session_branch, session_repo},
            suggest::{self, DraftInput, DraftKind},
            token,
            watch::Snapshot,
            watcher,
        },
        session_rows::PrRow,
    },
};

/// Commit subjects shown to the model for the repository's style.
const STYLE_SUBJECTS: usize = 15;
const BRANCH_COMMITS: usize = 50;
/// Latest review comments sent to the Git view.
const SHOWN_COMMENTS: usize = 30;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Params {
    session_key: Option<String>,
    path: String,
    paths: Vec<String>,
    staged: bool,
    index: usize,
    header: String,
    action: Option<HunkAction>,
    message: String,
    kind: DraftKind,
    force_with_lease: bool,
    title: String,
    body: String,
    base: Option<String>,
    draft: bool,
    delete_branch: bool,
    force: bool,
    enabled: bool,
}

struct Call {
    key: String,
    params: Params,
}

async fn call(ctx: &MethodContext) -> Result<Call, ErrorShape> {
    let mut params: Params = serde_json::from_value(ctx.params.clone())
        .map_err(|error| invalid(format!("invalid params: {error}")))?;
    let key = session_key(ctx, params.session_key.take()).await?;
    Ok(Call { key, params })
}

async fn require_repo(ctx: &MethodContext, key: &str) -> Result<SessionRepo, ErrorShape> {
    session_repo(&ctx.state, key)
        .await
        .ok_or_else(|| invalid("this session has no git repository"))
}

fn git_error(error: antre_projects::Error, token: Option<&SecretString>) -> ErrorShape {
    invalid(token::redact(&error.to_string(), token))
}

fn internal(error: impl std::fmt::Display) -> ErrorShape {
    ErrorShape::new(error_codes::UNAVAILABLE, error.to_string())
}

fn repo_paths(raw: &[String]) -> Result<Vec<RepoPath>, ErrorShape> {
    raw.iter()
        .map(|path| RepoPath::parse(path).map_err(|error| git_error(error, None)))
        .collect()
}

async fn base_branch(repo: &SessionRepo) -> String {
    WorktreeManager::resolve_base_branch(&repo.project_dir)
        .await
        .unwrap_or_else(|_| "main".into())
}

async fn changed(ctx: &MethodContext, key: &str, kind: &str) {
    broadcast(
        &ctx.state,
        "git",
        serde_json::json!({ "sessionKey": key, "kind": kind }),
        BroadcastOpts::default(),
    )
    .await;
}

async fn status(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, .. } = call(&ctx).await?;
    let Some(repo) = session_repo(&ctx.state, &key).await else {
        return Ok(serde_json::json!({ "sessionKey": key, "repo": null }));
    };
    let status = repo_git::status(&repo.dir)
        .await
        .map_err(|error| git_error(error, None))?;
    let shared = status
        .branch
        .as_deref()
        .is_some_and(|branch| repo_git::SHARED_BRANCHES.contains(&branch));
    Ok(serde_json::json!({
        "sessionKey": key,
        "repo": {
            "root": repo.dir,
            "worktree": repo.is_worktree(),
            "base": base_branch(&repo).await,
            "shared": shared,
            "hasOrigin": origin_url(&repo).await.is_some(),
            "remote": origin(&repo).await,
            "branch": status.branch,
            "head": status.head,
            "upstream": status.upstream,
            "ahead": status.ahead,
            "behind": status.behind,
            "files": status.files,
        },
    }))
}

async fn diff(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let path = RepoPath::parse(&params.path).map_err(|error| git_error(error, None))?;
    let side = if params.staged {
        DiffSide::Staged
    } else {
        DiffSide::Unstaged
    };
    let diff = repo_git::file_diff(&repo.dir, &path, side)
        .await
        .map_err(|error| git_error(error, None))?;
    serde_json::to_value(diff).map_err(internal)
}

async fn stage_files(ctx: MethodContext, unstage: bool) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let paths = repo_paths(&params.paths)?;
    let result = if unstage {
        repo_git::unstage(&repo.dir, &paths).await
    } else {
        repo_git::stage(&repo.dir, &paths).await
    };
    result.map_err(|error| git_error(error, None))?;
    changed(&ctx, &key, "index").await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn discard(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let paths = repo_paths(&params.paths)?;
    repo_git::discard(&repo.dir, &paths)
        .await
        .map_err(|error| git_error(error, None))?;
    changed(&ctx, &key, "index").await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn hunk(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let path = RepoPath::parse(&params.path).map_err(|error| git_error(error, None))?;
    let action = params
        .action
        .ok_or_else(|| invalid("missing 'action' parameter"))?;
    repo_git::apply_hunk(&repo.dir, &path, params.index, &params.header, action)
        .await
        .map_err(|error| git_error(error, None))?;
    changed(&ctx, &key, "index").await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn commit(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let commit = repo_git::commit(&repo.dir, &params.message)
        .await
        .map_err(|error| git_error(error, None))?;
    changed(&ctx, &key, "commit").await;
    serde_json::to_value(commit).map_err(internal)
}

async fn draft(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let kind = params.kind;
    let base = base_branch(&repo).await;
    let range = match kind {
        DraftKind::Commit => None,
        DraftKind::PullRequest => Some(format!("{base}...HEAD")),
    };
    let diff = repo_git::ops::diff_text(&repo.dir, range.as_deref(), suggest::MAX_DIFF_BYTES)
        .await
        .map_err(|error| git_error(error, None))?;
    if diff.trim().is_empty() {
        return Err(invalid(match kind {
            DraftKind::Commit => "nothing is staged",
            DraftKind::PullRequest => "the branch has no commits of its own",
        }));
    }
    let commits = match kind {
        DraftKind::Commit => String::new(),
        DraftKind::PullRequest => repo_git::ops::log_since(&repo.dir, &base, BRANCH_COMMITS)
            .await
            .unwrap_or_default(),
    };
    let input = DraftInput {
        requests: suggest::recent_requests(&ctx.state, &key).await,
        recent_subjects: repo_git::ops::recent_subjects(&repo.dir, STYLE_SUBJECTS)
            .await
            .unwrap_or_default(),
        commits,
        diff,
    };
    let draft = suggest::draft(&ctx.state, &key, kind, &input)
        .await
        .map_err(internal)?;
    serde_json::to_value(draft).map_err(internal)
}

async fn rebase(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, .. } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let remote = origin(&repo).await;
    let token = match remote.as_ref() {
        Some(remote) => token::resolve(&ctx.state, &remote.host).await,
        None => None,
    };
    let env = remote
        .as_ref()
        .map(|remote| token::git_auth_env(remote, token.as_ref()))
        .unwrap_or_default();
    let outcome = repo_git::rebase(&repo.dir, &base_branch(&repo).await, env)
        .await
        .map_err(|error| git_error(error, token.as_ref()))?;
    changed(&ctx, &key, "rebase").await;
    serde_json::to_value(outcome).map_err(internal)
}

async fn push(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let branch = push_session_branch(&ctx.state, &repo, params.force_with_lease)
        .await
        .map_err(invalid)?;
    tracing::info!(session = %key, %branch, "pushed the session branch");
    changed(&ctx, &key, "push").await;
    Ok(serde_json::json!({ "branch": branch }))
}

struct Forge {
    remote: RemoteRepo,
    client: GithubClient,
}

/// Why the pull request of a branch cannot be looked up.
#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum Unavailable {
    Detached,
    NoRemote,
    NoToken,
    NoClient,
}

impl Unavailable {
    fn message(self) -> &'static str {
        match self {
            Self::Detached => "HEAD is detached",
            Self::NoRemote => "the repository has no GitHub 'origin' remote",
            Self::NoToken => {
                "no GitHub token: set GH_TOKEN in Settings › Environment variables, or run `gh auth login`"
            },
            Self::NoClient => "GitHub is unreachable",
        }
    }
}

async fn forge(ctx: &MethodContext, repo: &SessionRepo) -> Result<Forge, Unavailable> {
    let remote = origin(repo).await.ok_or(Unavailable::NoRemote)?;
    let token = token::resolve(&ctx.state, &remote.host)
        .await
        .ok_or(Unavailable::NoToken)?;
    let client = GithubClient::new(&remote.host, token).map_err(|_| Unavailable::NoClient)?;
    Ok(Forge { remote, client })
}

async fn pull_request(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, .. } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let status = repo_git::status(&repo.dir)
        .await
        .map_err(|error| git_error(error, None))?;
    let Some(branch) = status.branch else {
        return Ok(
            serde_json::json!({ "pr": null, "checks": null, "unavailable": Unavailable::Detached }),
        );
    };
    let Forge { remote, client } = match forge(&ctx, &repo).await {
        Ok(forge) => forge,
        Err(reason) => {
            return Ok(serde_json::json!({ "pr": null, "checks": null, "unavailable": reason }));
        },
    };
    let pull = client
        .find_pull(&remote.owner, &remote.repo, &branch)
        .await
        .map_err(internal)?;
    let Some(pull) = pull else {
        return Ok(serde_json::json!({
            "pr": null, "checks": null, "comments": [], "watch": null, "unavailable": null,
        }));
    };
    let (checks, comments, watch) = tokio::join!(
        client.checks(&remote.owner, &remote.repo, &pull.head_sha),
        client.comments_and_review(&remote.owner, &remote.repo, pull.number),
        watcher::ensure_watch(&client, &key, &remote, &pull),
    );
    let (comments, review) = comments.map_err(internal)?;
    let snapshot = Snapshot {
        pull,
        checks: checks.map_err(internal)?,
        comments,
        review,
    };
    crate::session_rows::record_pull(&ctx.state, &key, PrRow::from_snapshot(&snapshot)).await;
    let Snapshot {
        pull,
        checks,
        mut comments,
        ..
    } = snapshot;
    let keep = comments.len().saturating_sub(SHOWN_COMMENTS);
    comments.drain(..keep);
    Ok(serde_json::json!({
        "pr": pull,
        "checks": checks,
        "comments": comments,
        "watch": watch.map_err(internal)?,
        "unavailable": null,
    }))
}

async fn set_autofix(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let watch = watcher::set_autofix(&key, params.enabled)
        .await
        .map_err(|error| invalid(error.to_string()))?;
    tracing::info!(session = %key, number = watch.number, enabled = params.enabled, "auto-fix toggled");
    changed(&ctx, &key, "pullRequest").await;
    serde_json::to_value(watch).map_err(internal)
}

async fn create_pull_request(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    let title = params.title.trim();
    if title.is_empty() {
        return Err(invalid("the pull request needs a title"));
    }
    let branch = repo_git::session_branch(&repo.dir)
        .await
        .map_err(|error| git_error(error, None))?;
    let status = repo_git::status(&repo.dir)
        .await
        .map_err(|error| git_error(error, None))?;
    if status.upstream.is_none() || status.ahead > 0 {
        return Err(invalid("push the branch before opening a pull request"));
    }
    let Forge { remote, client } = forge(&ctx, &repo)
        .await
        .map_err(|reason| invalid(reason.message()))?;
    let base = match params.base.filter(|base| !base.trim().is_empty()) {
        Some(base) => base,
        None => base_branch(&repo).await,
    };
    let new = NewPullRequest {
        title,
        body: params.body.trim(),
        head: &branch,
        base: &base,
        draft: params.draft,
    };
    let pull = client
        .create_pull(&remote.owner, &remote.repo, &new)
        .await
        .map_err(internal)?;
    tracing::info!(session = %key, number = pull.number, "opened a pull request");
    if let Err(error) = watcher::ensure_watch(&client, &key, &remote, &pull).await {
        tracing::warn!(session = %key, %error, "could not watch the new pull request");
    }
    changed(&ctx, &key, "pullRequest").await;
    serde_json::to_value(pull).map_err(internal)
}

async fn remove_worktree(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let Call { key, params } = call(&ctx).await?;
    let repo = require_repo(&ctx, &key).await?;
    if !repo.is_worktree() {
        return Err(invalid("this session has no worktree"));
    }
    let branch =
        WorktreeManager::remove(&repo.project_dir, &key, params.delete_branch, params.force)
            .await
            .map_err(|error| git_error(error, None))?;
    ctx.state
        .services
        .session
        .patch(serde_json::json!({ "key": key, "worktree_branch": null }))
        .await
        .map_err(internal)?;
    changed(&ctx, &key, "worktree").await;
    Ok(serde_json::json!({ "branch": branch, "branchDeleted": params.delete_branch }))
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register("git.status", Box::new(|ctx| Box::pin(status(ctx))));
    reg.register("git.diff", Box::new(|ctx| Box::pin(diff(ctx))));
    reg.register("git.pr", Box::new(|ctx| Box::pin(pull_request(ctx))));
    reg.register(
        "git.stage",
        Box::new(|ctx| Box::pin(stage_files(ctx, false))),
    );
    reg.register(
        "git.unstage",
        Box::new(|ctx| Box::pin(stage_files(ctx, true))),
    );
    reg.register("git.discard", Box::new(|ctx| Box::pin(discard(ctx))));
    reg.register("git.hunk", Box::new(|ctx| Box::pin(hunk(ctx))));
    reg.register("git.commit", Box::new(|ctx| Box::pin(commit(ctx))));
    reg.register("git.draft", Box::new(|ctx| Box::pin(draft(ctx))));
    reg.register("git.rebase", Box::new(|ctx| Box::pin(rebase(ctx))));
    reg.register("git.push", Box::new(|ctx| Box::pin(push(ctx))));
    reg.register(
        "git.pr.create",
        Box::new(|ctx| Box::pin(create_pull_request(ctx))),
    );
    reg.register("git.pr.autofix", Box::new(|ctx| Box::pin(set_autofix(ctx))));
    reg.register(
        "git.worktree.remove",
        Box::new(|ctx| Box::pin(remove_worktree(ctx))),
    );
}
