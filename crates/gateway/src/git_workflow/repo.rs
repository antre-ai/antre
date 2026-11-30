//! The repository a session works in.

use std::path::{Path, PathBuf};

use crate::{side_panes::workspace::project_root, state::GatewayState};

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
