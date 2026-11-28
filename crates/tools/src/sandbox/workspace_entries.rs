//! The entries of the Antre data directory a sandboxed command may see.
//!
//! This is an allow-list: everything else in the data directory (databases,
//! credentials, tokens, logs, push keys, channel state, hooks, plugins…)
//! stays invisible, including files Antre adds in the future. Every backend
//! applies it: the OS sandbox policy, the container mounts and the host-path
//! shortcut sandbox file tools use. See `docs/src/sandbox.md`.

use std::path::{Component, Path};

use super::types::WorkspaceMount;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EntryKind {
    File,
    Dir,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EntryAccess {
    /// Read-only or writable, following `workspace_mount`.
    Workspace,
    /// Never writable: Antre installs these and the agent runs them.
    ReadOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WorkspaceEntry {
    pub name: &'static str,
    pub kind: EntryKind,
    pub access: EntryAccess,
}

const fn file(name: &'static str) -> WorkspaceEntry {
    WorkspaceEntry {
        name,
        kind: EntryKind::File,
        access: EntryAccess::Workspace,
    }
}

const fn dir(name: &'static str, access: EntryAccess) -> WorkspaceEntry {
    WorkspaceEntry {
        name,
        kind: EntryKind::Dir,
        access,
    }
}

/// Workspace prompt files, memory, notes, agent workspaces and skills.
pub(crate) const WORKSPACE_ENTRIES: &[WorkspaceEntry] = &[
    file("AGENTS.md"),
    file("BOOT.md"),
    file("HEARTBEAT.md"),
    file("IDENTITY.md"),
    file("MEMORY.md"),
    file("memory.md"),
    file("SOUL.md"),
    file("TOOLS.md"),
    file("USER.md"),
    dir("memory", EntryAccess::Workspace),
    dir("notes", EntryAccess::Workspace),
    dir("agents", EntryAccess::Workspace),
    dir("skills", EntryAccess::Workspace),
    dir("installed-skills", EntryAccess::ReadOnly),
];

impl WorkspaceEntry {
    /// Whether the sandbox may write this entry under `mount`.
    #[must_use]
    pub(crate) fn writable(&self, mount: WorkspaceMount) -> bool {
        mount == WorkspaceMount::Rw && self.access == EntryAccess::Workspace
    }
}

/// Entries visible under `mount` (none when the workspace is not mounted).
pub(crate) fn visible_entries(mount: WorkspaceMount) -> &'static [WorkspaceEntry] {
    match mount {
        WorkspaceMount::None => &[],
        WorkspaceMount::Ro | WorkspaceMount::Rw => WORKSPACE_ENTRIES,
    }
}

/// Create the writable directory entries that do not exist yet, so a
/// sandbox whose backend only exposes existing paths (bubblewrap binds,
/// container mounts) can still write into them. Files are never created:
/// an empty `MEMORY.md` is not the same as no `MEMORY.md`.
pub(crate) fn create_writable_dirs(data_dir: &Path, mount: WorkspaceMount) -> std::io::Result<()> {
    for entry in visible_entries(mount) {
        if entry.kind == EntryKind::Dir && entry.writable(mount) {
            std::fs::create_dir_all(data_dir.join(entry.name))?;
        }
    }
    Ok(())
}

/// The allow-listed entry a path relative to the data directory falls in.
/// `..` components are refused rather than resolved.
#[must_use]
pub(crate) fn entry_for(relative: &Path) -> Option<&'static WorkspaceEntry> {
    let mut components = relative.components();
    let Some(Component::Normal(first)) = components.next() else {
        return None;
    };
    let rest: Vec<Component<'_>> = components.collect();
    if rest
        .iter()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return None;
    }
    let entry = WORKSPACE_ENTRIES
        .iter()
        .find(|entry| first.to_str() == Some(entry.name))?;
    (entry.kind == EntryKind::Dir || rest.is_empty()).then_some(entry)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, std::path::PathBuf};

    #[test]
    fn entries_match_whole_names_only() {
        assert!(entry_for(Path::new("MEMORY.md")).is_some());
        assert!(entry_for(Path::new("memory/2026-11-28.md")).is_some());
        assert!(entry_for(Path::new("agents/main/IDENTITY.md")).is_some());
        assert!(entry_for(Path::new("MEMORY.md/child")).is_none());
        assert!(entry_for(Path::new("memory-old/x.md")).is_none());
        assert!(entry_for(Path::new("memory/../antre.db")).is_none());
        assert!(entry_for(Path::new("")).is_none());
    }

    #[test]
    fn secrets_and_state_are_not_listed() {
        for name in [
            "antre.db",
            "credentials.json",
            "provider_keys.json",
            "oauth_tokens.json",
            "google_token.json",
            "push.json",
            "mcp-servers.json",
            "mcp-servers.toml",
            "oauth_providers.toml",
            "antre.toml",
            ".env",
            "logs",
            "sessions",
            "whatsapp",
            "matrix",
            "connectors",
            "hooks",
            "plugins",
            "installed-plugins",
            "browser",
            "sandbox",
            "files",
        ] {
            assert!(
                entry_for(&PathBuf::from(name)).is_none(),
                "{name} must not be visible to sandboxes"
            );
        }
    }

    #[test]
    fn writable_dirs_are_created_only_for_rw() {
        let dir = tempfile::tempdir().unwrap();
        create_writable_dirs(dir.path(), WorkspaceMount::Ro).unwrap();
        assert!(!dir.path().join("memory").exists());
        create_writable_dirs(dir.path(), WorkspaceMount::Rw).unwrap();
        assert!(dir.path().join("memory").is_dir());
        assert!(dir.path().join("notes").is_dir());
        assert!(!dir.path().join("installed-skills").exists());
        assert!(!dir.path().join("MEMORY.md").exists());
    }

    #[test]
    fn access_follows_the_mount_except_for_installed_skills() {
        let memory = entry_for(Path::new("memory")).unwrap();
        let installed = entry_for(Path::new("installed-skills/repo")).unwrap();
        assert!(memory.writable(WorkspaceMount::Rw));
        assert!(!memory.writable(WorkspaceMount::Ro));
        assert!(!installed.writable(WorkspaceMount::Rw));
        assert!(visible_entries(WorkspaceMount::None).is_empty());
        assert_eq!(
            visible_entries(WorkspaceMount::Ro).len(),
            WORKSPACE_ENTRIES.len()
        );
    }
}
