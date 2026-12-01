//! The repository a session works in.

use std::path::{Path, PathBuf};

use antre_projects::git::{self as repo_git, PushOptions, RemoteRepo};

use {
    super::token,
    crate::{side_panes::workspace::project_root, state::GatewayState},
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRepo {
    /// Where git runs: the session worktree, or the project directory.
    pub dir: PathBuf,
    pub project_dir: PathBuf,
}

impl SessionRepo {
    #[must_use]
    pub fn is_worktree(&self) -> bool {
        self.dir != self.project_dir
    }
}

/// `None` when the session has no project or the project is not a git
/// repository.
pub async fn session_repo(state: &GatewayState, session_key: &str) -> Option<SessionRepo> {
    let metadata = state.services.session_metadata.as_ref()?;
    let entry = metadata.get(session_key).await?;
    let project_id = entry.project_id.as_deref()?;
    let project = state
        .services
        .project
        .get(serde_json::json!({ "id": project_id }))
        .await
        .ok()?;
    let project_dir = PathBuf::from(project.get("directory")?.as_str()?);
    let dir = project_root(&project_dir, session_key, entry.worktree_branch.is_some());
    is_repository(&dir).then_some(SessionRepo { dir, project_dir })
}

fn is_repository(dir: &Path) -> bool {
    // A worktree has a `.git` file, a clone a `.git` directory.
    dir.join(".git").exists()
}

pub async fn origin_url(repo: &SessionRepo) -> Option<String> {
    repo_git::remote_url(&repo.dir, "origin")
        .await
        .ok()
        .flatten()
}

/// `origin` when it is on a forge; a local or unusual remote can still be
/// pushed to, without a token.
pub async fn origin(repo: &SessionRepo) -> Option<RemoteRepo> {
    origin_url(repo)
        .await
        .as_deref()
        .and_then(repo_git::parse_remote)
}

/// Push the session branch to `origin` with the user's token when the
/// remote is on a forge. The error is safe to show: the token is removed.
pub async fn push_session_branch(
    state: &GatewayState,
    repo: &SessionRepo,
    force_with_lease: bool,
) -> Result<String, String> {
    if origin_url(repo).await.is_none() {
        return Err("the repository has no 'origin' remote".into());
    }
    let remote = origin(repo).await;
    let token = match remote.as_ref() {
        Some(remote) => token::resolve(state, &remote.host).await,
        None => None,
    };
    let env = remote
        .as_ref()
        .map(|remote| token::git_auth_env(remote, token.as_ref()))
        .unwrap_or_default();
    repo_git::push(&repo.dir, PushOptions { force_with_lease }, env)
        .await
        .map_err(|error| token::redact(&error.to_string(), token.as_ref()))
}
