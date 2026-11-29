//! Where a session works: the directory its Files, Changes and Terminal
//! panes open on, and whether its shell runs in a sandbox container.

use std::path::{Path, PathBuf};

use crate::state::GatewayState;

/// The directory a session's panes show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkspaceRoot {
    /// The session worktree, or the bound project's directory.
    Project(PathBuf),
    /// `tools.fs.workspace_root`, for sessions without a project.
    Configured(PathBuf),
    /// No project and no configured root: the panes ask for a project
    /// rather than showing the data directory, which holds keys and databases.
    None,
}

impl WorkspaceRoot {
    #[must_use]
    pub fn path(&self) -> Option<&Path> {
        match self {
            Self::Project(path) | Self::Configured(path) => Some(path),
            Self::None => None,
        }
    }
}

/// How the session's terminal is started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TerminalTarget {
    Host {
        cwd: Option<PathBuf>,
    },
    Container {
        cli: &'static str,
        name: String,
        workdir: String,
    },
    /// Sandboxed on a backend without an interactive shell: never fall back
    /// to a host shell the agent itself cannot see.
    Unavailable {
        reason: String,
    },
}

/// The worktree when the session has one inside the project, the project
/// directory otherwise.
#[must_use]
pub fn project_root(project_dir: &Path, session_key: &str, has_worktree: bool) -> PathBuf {
    if has_worktree && !session_key.contains(['/', '\\']) && !session_key.contains("..") {
        let worktree = project_dir.join(".antre-worktrees").join(session_key);
        if worktree.is_dir() {
            return worktree;
        }
    }
    project_dir.to_path_buf()
}

pub async fn resolve_root(state: &GatewayState, session_key: &str) -> WorkspaceRoot {
    let entry = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata.get(session_key).await,
        None => None,
    };
    if let Some(entry) = entry
        && let Some(project_id) = entry.project_id.as_deref()
        && let Ok(project) = state
            .services
            .project
            .get(serde_json::json!({ "id": project_id }))
            .await
        && let Some(dir) = project.get("directory").and_then(|value| value.as_str())
    {
        return WorkspaceRoot::Project(project_root(
            Path::new(dir),
            session_key,
            entry.worktree_branch.is_some(),
        ));
    }
    match state.config().tools.fs.workspace_root.as_deref() {
        Some(root) if Path::new(root).is_absolute() => WorkspaceRoot::Configured(root.into()),
        _ => WorkspaceRoot::None,
    }
}

/// The command-line tool that opens a shell in a backend's containers.
#[must_use]
pub fn container_cli(backend_name: &str) -> Option<&'static str> {
    match backend_name {
        "docker" => Some("docker"),
        "podman" => Some("podman"),
        "apple-container" => Some("container"),
        _ => None,
    }
}

pub async fn resolve_terminal(state: &GatewayState, session_key: &str) -> TerminalTarget {
    let root = resolve_root(state, session_key).await;
    let host = || TerminalTarget::Host {
        cwd: root.path().map(Path::to_path_buf),
    };
    let Some(router) = state.sandbox_router.as_ref() else {
        return host();
    };
    if !router.is_sandboxed(session_key).await {
        return host();
    }
    let backend = router.resolve_backend(session_key).await;
    if backend.runs_on_host() && !backend.provides_fs_isolation() {
        return host();
    }
    let Some(cli) = container_cli(backend.backend_name()) else {
        return TerminalTarget::Unavailable {
            reason: format!(
                "the {} sandbox has no interactive shell",
                backend.backend_name()
            ),
        };
    };
    let id = router.sandbox_id_for(session_key);
    let image = router.resolve_image(session_key, None).await;
    if let Err(error) = backend.ensure_ready(&id, Some(&image)).await {
        return TerminalTarget::Unavailable {
            reason: format!("the sandbox did not start: {error}"),
        };
    }
    match backend.runtime_name(&id).await {
        Some(name) => TerminalTarget::Container {
            cli,
            name,
            workdir: backend.workspace_dir_for(&id).await,
        },
        None => TerminalTarget::Unavailable {
            reason: "the sandbox container has no name".into(),
        },
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn worktrees_are_used_only_when_they_exist() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(project_root(dir.path(), "s1", true), dir.path());
        let worktree = dir.path().join(".antre-worktrees").join("s1");
        std::fs::create_dir_all(&worktree).unwrap();
        assert_eq!(project_root(dir.path(), "s1", true), worktree);
        assert_eq!(project_root(dir.path(), "s1", false), dir.path());
    }

    #[test]
    fn session_keys_cannot_walk_out_of_the_project() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("escape")).unwrap();
        assert_eq!(project_root(dir.path(), "../escape", true), dir.path());
        assert_eq!(project_root(dir.path(), "a/b", true), dir.path());
    }

    #[test]
    fn only_container_backends_get_a_shell() {
        assert_eq!(container_cli("docker"), Some("docker"));
        assert_eq!(container_cli("apple-container"), Some("container"));
        assert_eq!(container_cli("wasm"), None);
        assert_eq!(container_cli("firecracker"), None);
    }

    #[test]
    fn the_data_directory_is_never_a_fallback() {
        assert_eq!(WorkspaceRoot::None.path(), None);
        let root = WorkspaceRoot::Configured("/srv/work".into());
        assert_eq!(root.path(), Some(Path::new("/srv/work")));
    }
}
