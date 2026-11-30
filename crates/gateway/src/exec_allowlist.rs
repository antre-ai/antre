//! Exec "always allow" entries live in `tools.exec.allowlist` of
//! `antre.toml`. This module writes them there and migrates the entries a
//! previous version kept in `exec-approved-commands.json`.

use std::path::{Path, PathBuf};

use {
    async_trait::async_trait,
    tracing::{info, warn},
};

use antre_tools::approval::{AllowlistStore, ApprovalManager, ApprovalMode, always_options};

/// Legacy file of exactly-matched "always allow" commands.
pub const LEGACY_APPROVALS_FILE: &str = "exec-approved-commands.json";

/// Writes allowlist changes to the user's `antre.toml`, keeping its comments.
pub struct ConfigAllowlistStore;

impl ConfigAllowlistStore {
    async fn update(
        change: impl FnOnce(&mut Vec<String>) + Send + 'static,
    ) -> antre_tools::Result<()> {
        tokio::task::spawn_blocking(move || {
            antre_config::update_config(|config| change(&mut config.tools.exec.allowlist))
        })
        .await
        .map_err(|error| antre_tools::Error::external("allowlist write task", error))?
        .map_err(|error| antre_tools::Error::external("write tools.exec.allowlist", error))?;
        Ok(())
    }
}

#[async_trait]
impl AllowlistStore for ConfigAllowlistStore {
    async fn add(&self, entry: &str) -> antre_tools::Result<()> {
        let entry = entry.to_string();
        Self::update(move |allowlist| {
            if !allowlist.contains(&entry) {
                allowlist.push(entry);
            }
        })
        .await
    }

    async fn remove(&self, entry: &str) -> antre_tools::Result<()> {
        let entry = entry.to_string();
        Self::update(move |allowlist| allowlist.retain(|existing| *existing != entry)).await
    }
}

/// What a migration of the legacy file did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct MigrationReport {
    pub migrated: Vec<String>,
    /// Entries that would now bypass the safety floor or read as a pattern,
    /// so they are asked again instead.
    pub skipped: Vec<String>,
}

/// Move the entries of `data_dir/exec-approved-commands.json` into the
/// allowlist once, then rename the file to `*.migrated`.
///
/// Off mode is left alone: a non-empty allowlist would turn its unrestricted
/// default into an enforced list.
pub async fn migrate_legacy_approvals(
    data_dir: &Path,
    manager: &ApprovalManager,
) -> Option<MigrationReport> {
    let path = data_dir.join(LEGACY_APPROVALS_FILE);
    let raw = tokio::fs::read_to_string(&path).await.ok()?;
    if manager.mode == ApprovalMode::Off {
        info!(path = %path.display(), "approval_mode is off; legacy approved commands not migrated");
        return None;
    }
    let commands: Vec<String> = match serde_json::from_str(&raw) {
        Ok(commands) => commands,
        Err(error) => {
            warn!(%error, path = %path.display(), "unreadable legacy approved commands; left in place");
            return None;
        },
    };
    let mut report = MigrationReport::default();
    for command in commands {
        let exact = command.trim();
        if always_options(exact).first().map(String::as_str) != Some(exact) {
            report.skipped.push(command);
            continue;
        }
        if let Err(error) = manager.allow_always(exact).await {
            warn!(%error, path = %path.display(), "failed to migrate legacy approved commands; will retry next start");
            return None;
        }
        report.migrated.push(exact.to_string());
    }
    let done = migrated_path(&path);
    if let Err(error) = tokio::fs::rename(&path, &done).await {
        warn!(%error, path = %path.display(), "failed to rename migrated approved commands");
    }
    info!(
        migrated = report.migrated.len(),
        skipped = report.skipped.len(),
        "moved always-allowed commands to tools.exec.allowlist"
    );
    Some(report)
}

fn migrated_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".migrated");
    PathBuf::from(name)
}

#[cfg(test)]
#[path = "exec_allowlist_tests.rs"]
mod tests;
