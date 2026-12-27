//! Which file edits of a sandboxed session reach the host.

use std::path::{Component, Path};

use super::{
    router::SandboxRouter,
    types::{ManagedFilesMount, SANDBOX_FILES_DIR, SandboxConfig, WorkspaceMount},
};

/// Whether a path inside a container is one of the host directories mounted
/// into it: the workspace entries of the data directory and the managed Files.
/// A relative path resolves under the sandbox home, which is not.
#[must_use]
pub fn container_path_reaches_host(config: &SandboxConfig, path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        // `..` could climb into a mount; treat it as shared.
        return path.is_absolute();
    }
    let workspace = config.workspace_mount != WorkspaceMount::None
        && path.starts_with(antre_config::data_dir());
    let files = config.managed_files_mount != ManagedFilesMount::None
        && (path.starts_with(SANDBOX_FILES_DIR)
            || path.starts_with(antre_config::managed_files_dir()));
    workspace || files
}

impl SandboxRouter {
    /// Whether an edit of `path` by this session stays inside its sandbox:
    /// the session is sandboxed in a container or VM with a filesystem of its
    /// own, and the path is not one mounted from the host.
    pub async fn edit_stays_in_sandbox(&self, session_key: &str, path: &Path) -> bool {
        if !self.is_sandboxed(session_key).await {
            return false;
        }
        let backend = self.resolve_backend(session_key).await;
        if !backend.provides_fs_isolation() || backend.runs_on_host() {
            return false;
        }
        !container_path_reaches_host(self.config(), path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(workspace: WorkspaceMount, files: ManagedFilesMount) -> SandboxConfig {
        SandboxConfig {
            workspace_mount: workspace,
            managed_files_mount: files,
            ..SandboxConfig::default()
        }
    }

    #[test]
    fn the_sandbox_home_stays_inside() {
        let config = config(WorkspaceMount::Rw, ManagedFilesMount::Rw);
        assert!(!container_path_reaches_host(
            &config,
            Path::new("/home/sandbox/project/main.rs")
        ));
        assert!(!container_path_reaches_host(
            &config,
            Path::new("/tmp/out.txt")
        ));
        assert!(!container_path_reaches_host(&config, Path::new("notes.md")));
    }

    #[test]
    fn mounted_host_directories_reach_the_host() {
        let config = config(WorkspaceMount::Rw, ManagedFilesMount::Rw);
        assert!(container_path_reaches_host(
            &config,
            &antre_config::data_dir().join("MEMORY.md")
        ));
        assert!(container_path_reaches_host(
            &config,
            &Path::new(SANDBOX_FILES_DIR).join("report.pdf")
        ));
        assert!(container_path_reaches_host(
            &config,
            Path::new("/home/sandbox/../../etc/passwd")
        ));
    }

    #[test]
    fn unmounted_directories_stay_inside() {
        let config = config(WorkspaceMount::None, ManagedFilesMount::None);
        assert!(!container_path_reaches_host(
            &config,
            &antre_config::data_dir().join("MEMORY.md")
        ));
        assert!(!container_path_reaches_host(
            &config,
            &Path::new(SANDBOX_FILES_DIR).join("report.pdf")
        ));
    }
}
