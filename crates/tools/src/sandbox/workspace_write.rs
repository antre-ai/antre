//! Writes to allow-listed workspace entries that file tools make on the host
//! for a container sandbox, following the mount the container got.

use std::{
    io::Write,
    path::{Path, PathBuf},
};

use serde_json::Value;

use {
    super::{
        file_system::permission_denied_payload,
        paths::host_visible_data_dir,
        types::{SandboxConfig, WorkspaceMount},
        workspace_entries::{EntryKind, entry_for},
    },
    crate::error::{Error, Result},
};

/// How a file tool may write a guest path of the workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum WorkspaceWrite {
    /// The sandbox sees this entry read-only.
    ReadOnly { installed: bool },
    /// Write on the host. A top-level file is bind-mounted on its own, so it
    /// is rewritten in place: replacing it (temp file + rename) would leave
    /// the container on the old inode, still reading the old content.
    Host { path: PathBuf, in_place: bool },
}

/// `None` when `guest_path` is not a workspace entry the sandbox mounts.
pub(crate) fn workspace_write_on_host(
    config: &SandboxConfig,
    cli: Option<&str>,
    guest_path: &Path,
) -> Option<WorkspaceWrite> {
    if config.workspace_mount == WorkspaceMount::None {
        return None;
    }
    let relative = guest_path.strip_prefix(antre_config::data_dir()).ok()?;
    let entry = entry_for(relative)?;
    if !entry.writable(config.workspace_mount) {
        return Some(WorkspaceWrite::ReadOnly {
            installed: config.workspace_mount == WorkspaceMount::Rw,
        });
    }
    Some(WorkspaceWrite::Host {
        path: host_visible_data_dir(config, cli).join(relative),
        in_place: entry.kind == EntryKind::File,
    })
}

/// The answer a file tool gets for a write the sandbox may not make.
pub(crate) fn read_only_payload(file_path: &str, installed: bool) -> Value {
    let detail = if installed {
        "installed skills are read-only in the sandbox"
    } else {
        "the Antre workspace is mounted read-only in this sandbox (workspace_mount = \"ro\"); \
         the file was not changed. The user can edit it from the host or the settings, or set \
         workspace_mount = \"rw\""
    };
    permission_denied_payload(file_path, detail)
}

/// Rewrite `host_path` keeping its inode, so a bind mount of the file sees
/// the new content. Refuses symlinks.
pub(crate) async fn overwrite_in_place(host_path: PathBuf, content: &[u8]) -> Result<()> {
    let bytes = content.to_vec();
    tokio::task::spawn_blocking(move || -> Result<()> {
        if std::fs::symlink_metadata(&host_path).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err(Error::message(format!(
                "'{}' is a symlink; workspace writes do not follow symlinks",
                host_path.display()
            )));
        }
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = options.open(&host_path).map_err(|error| {
            Error::message(format!("failed to open '{}': {error}", host_path.display()))
        })?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|error| {
                Error::message(format!(
                    "failed to write '{}': {error}",
                    host_path.display()
                ))
            })
    })
    .await
    .map_err(|error| Error::message(format!("blocking write task failed: {error}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn config(mount: WorkspaceMount, host: &Path) -> SandboxConfig {
        SandboxConfig {
            workspace_mount: mount,
            host_data_dir: Some(host.to_path_buf()),
            ..Default::default()
        }
    }

    #[test]
    fn a_read_only_workspace_is_not_written() {
        let host = tempfile::tempdir().unwrap();
        let config = config(WorkspaceMount::Ro, host.path());
        for name in [
            "AGENTS.md",
            "USER.md",
            "memory/notes.md",
            "agents/main/MEMORY.md",
        ] {
            let guest = antre_config::data_dir().join(name);
            assert_eq!(
                workspace_write_on_host(&config, Some("podman"), &guest),
                Some(WorkspaceWrite::ReadOnly { installed: false }),
                "{name}"
            );
        }
        let payload = read_only_payload("/data/AGENTS.md", false);
        assert_eq!(payload["kind"], "permission_denied");
        assert!(payload["detail"].as_str().unwrap().contains("read-only"));
    }

    #[test]
    fn a_writable_workspace_rewrites_top_level_files_in_place() {
        let host = tempfile::tempdir().unwrap();
        let config = config(WorkspaceMount::Rw, host.path());
        let write = |name: &str| {
            workspace_write_on_host(
                &config,
                Some("podman"),
                &antre_config::data_dir().join(name),
            )
        };
        assert_eq!(
            write("AGENTS.md"),
            Some(WorkspaceWrite::Host {
                path: host.path().join("AGENTS.md"),
                in_place: true
            })
        );
        assert_eq!(
            write("memory/notes.md"),
            Some(WorkspaceWrite::Host {
                path: host.path().join("memory/notes.md"),
                in_place: false
            })
        );
        assert_eq!(
            write("installed-skills/x/SKILL.md"),
            Some(WorkspaceWrite::ReadOnly { installed: true })
        );
        assert_eq!(write("antre.db"), None);
        assert_eq!(
            workspace_write_on_host(
                &SandboxConfig {
                    workspace_mount: WorkspaceMount::None,
                    ..Default::default()
                },
                Some("podman"),
                &antre_config::data_dir().join("AGENTS.md")
            ),
            None
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_in_place_write_keeps_the_inode() {
        use std::os::unix::fs::MetadataExt;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("AGENTS.md");
        std::fs::write(&path, "old rules, longer than the new ones\n").unwrap();
        let inode = std::fs::metadata(&path).unwrap().ino();

        overwrite_in_place(path.clone(), b"new rules\n")
            .await
            .unwrap();

        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new rules\n");
        assert_eq!(std::fs::metadata(&path).unwrap().ino(), inode);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_in_place_write_refuses_a_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("secret");
        std::fs::write(&target, "keep").unwrap();
        let link = dir.path().join("AGENTS.md");
        std::os::unix::fs::symlink(&target, &link).unwrap();

        assert!(overwrite_in_place(link, b"x").await.is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
    }
}
