//! Checkpoints of files that live in a session's sandbox container.
//!
//! In a sandboxed session the file tools read and write through the sandbox,
//! so a path such as `/home/sandbox/project/main.py` may exist only inside the
//! container. These checkpoints copy the file out through the same layer and
//! put it back through it.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
};

use {time::OffsetDateTime, uuid::Uuid};

use {
    super::{
        CheckpointManager, CheckpointRecord, CheckpointSourceKind, read_manifest, write_manifest,
    },
    crate::{
        Error, Result,
        exec::ExecOpts,
        sandbox::{
            SandboxRouter,
            file_system::{
                MAX_SANDBOX_WRITE_BYTES, SandboxReadResult, sandbox_file_system_for_session,
                shell_single_quote,
            },
        },
    },
};

static ROUTER: OnceLock<Arc<SandboxRouter>> = OnceLock::new();

/// Let checkpoints reach session sandboxes. Called once at startup; without
/// it sandboxed edits are checkpointed on the host only.
pub fn set_sandbox_router(router: Arc<SandboxRouter>) {
    let _ = ROUTER.set(router);
}

/// The router set at startup.
#[must_use]
pub fn sandbox_router() -> Option<&'static Arc<SandboxRouter>> {
    ROUTER.get()
}

/// Larger files could not be written back through the sandbox.
const MAX_SNAPSHOT_BYTES: usize = MAX_SANDBOX_WRITE_BYTES;
const SNAPSHOT_FILE: &str = "snapshot/file";

impl CheckpointManager {
    /// Checkpoint `file_path` as the session's sandbox sees it.
    pub async fn checkpoint_sandboxed(
        &self,
        router: &SandboxRouter,
        session_key: &str,
        file_path: &str,
        reason: &str,
    ) -> Result<CheckpointRecord> {
        let sandbox_fs = sandbox_file_system_for_session(router, session_key).await?;
        let content = match sandbox_fs
            .read_file(file_path, MAX_SNAPSHOT_BYTES as u64)
            .await?
        {
            SandboxReadResult::Ok(bytes) => Some(bytes),
            SandboxReadResult::NotFound => None,
            SandboxReadResult::PermissionDenied => {
                return Err(Error::message(format!(
                    "cannot read '{file_path}' in the sandbox to checkpoint it"
                )));
            },
            SandboxReadResult::NotRegularFile => {
                return Err(Error::message(format!(
                    "'{file_path}' in the sandbox is not a regular file"
                )));
            },
            SandboxReadResult::TooLarge(size) => {
                return Err(Error::message(format!(
                    "'{file_path}' in the sandbox is too large to checkpoint ({size} bytes, at most {MAX_SNAPSHOT_BYTES})"
                )));
            },
        };
        let base_dir = self.base_dir.clone();
        let record = CheckpointRecord {
            id: Uuid::new_v4().simple().to_string(),
            created_at: OffsetDateTime::now_utc().unix_timestamp(),
            reason: reason.to_string(),
            source_path: file_path.to_string(),
            source_kind: content.as_ref().map(|_| CheckpointSourceKind::File),
            existed: content.is_some(),
            backup_path: content.as_ref().map(|_| SNAPSHOT_FILE.to_string()),
            sandbox_session: Some(session_key.to_string()),
        };
        tokio::task::spawn_blocking(move || {
            let checkpoint_dir = base_dir.join(&record.id);
            if let Some(bytes) = content {
                let snapshot = checkpoint_dir.join(SNAPSHOT_FILE);
                if let Some(parent) = snapshot.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::write(snapshot, bytes)?;
            } else {
                std::fs::create_dir_all(&checkpoint_dir)?;
            }
            write_manifest(&checkpoint_dir, &record)?;
            Ok(record)
        })
        .await
        .map_err(|error| Error::message(format!("checkpoint task failed: {error}")))?
    }
}

/// Put a sandbox checkpoint back in the session's sandbox.
pub(super) async fn restore(
    checkpoint_dir: PathBuf,
    record: CheckpointRecord,
    session_key: &str,
) -> Result<CheckpointRecord> {
    let router = sandbox_router().ok_or_else(|| {
        Error::message(format!(
            "'{}' was checkpointed in a sandbox, which is not available",
            record.source_path
        ))
    })?;
    if !record.existed {
        remove_in_sandbox(router, session_key, &record.source_path).await?;
        return Ok(record);
    }
    let snapshot = snapshot_path(&checkpoint_dir, &record)?;
    let bytes = tokio::fs::read(&snapshot).await?;
    let sandbox_fs = sandbox_file_system_for_session(router, session_key).await?;
    if let Some(problem) = sandbox_fs.write_file(&record.source_path, &bytes).await? {
        return Err(Error::message(format!(
            "could not restore '{}' in the sandbox: {problem}",
            record.source_path
        )));
    }
    Ok(record)
}

fn snapshot_path(checkpoint_dir: &Path, record: &CheckpointRecord) -> Result<PathBuf> {
    let relative = record
        .backup_path
        .as_deref()
        .ok_or_else(|| Error::message("checkpoint is missing backup data"))?;
    if relative != SNAPSHOT_FILE {
        return Err(Error::message(format!(
            "unexpected sandbox snapshot path '{relative}'"
        )));
    }
    Ok(checkpoint_dir.join(relative))
}

/// Remove a file the checkpointed edit created.
async fn remove_in_sandbox(
    router: &SandboxRouter,
    session_key: &str,
    file_path: &str,
) -> Result<()> {
    // Readies the sandbox the same way a file tool would.
    sandbox_file_system_for_session(router, session_key).await?;
    let id = router.sandbox_id_for(session_key);
    let backend = router.resolve_backend(session_key).await;
    let script = format!("rm -f -- {}", shell_single_quote(file_path));
    let result = backend.exec(&id, &script, &ExecOpts::default()).await?;
    if result.exit_code != 0 {
        return Err(Error::message(format!(
            "could not remove '{file_path}' in the sandbox: {}",
            result.stderr.trim()
        )));
    }
    Ok(())
}

/// Read a checkpoint's manifest; `None` when it is a host checkpoint.
pub(super) async fn sandbox_record(
    checkpoint_dir: &Path,
) -> Result<Option<(CheckpointRecord, String)>> {
    let dir = checkpoint_dir.to_path_buf();
    let record = tokio::task::spawn_blocking(move || read_manifest(&dir))
        .await
        .map_err(|error| Error::message(format!("checkpoint lookup task failed: {error}")))??;
    Ok(record
        .sandbox_session
        .clone()
        .map(|session_key| (record, session_key)))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn record(existed: bool, backup: Option<&str>) -> CheckpointRecord {
        CheckpointRecord {
            id: "0123456789abcdef0123456789abcdef".into(),
            created_at: 0,
            reason: "Edit".into(),
            source_path: "/home/sandbox/app.py".into(),
            source_kind: existed.then_some(CheckpointSourceKind::File),
            existed,
            backup_path: backup.map(String::from),
            sandbox_session: Some("main".into()),
        }
    }

    #[test]
    fn snapshots_stay_inside_the_checkpoint() {
        let dir = Path::new("/data/checkpoints/x");
        assert_eq!(
            snapshot_path(dir, &record(true, Some(SNAPSHOT_FILE))).unwrap(),
            dir.join(SNAPSHOT_FILE)
        );
        assert!(snapshot_path(dir, &record(true, Some("../../etc/passwd"))).is_err());
        assert!(snapshot_path(dir, &record(true, None)).is_err());
    }

    #[test]
    fn manifests_keep_the_sandbox_session() {
        let tmp = tempfile::tempdir().unwrap();
        let sandboxed = record(true, Some(SNAPSHOT_FILE));
        write_manifest(tmp.path(), &sandboxed).unwrap();
        let read = read_manifest(tmp.path()).unwrap();
        assert_eq!(read.sandbox_session.as_deref(), Some("main"));

        let mut host = sandboxed.clone();
        host.sandbox_session = None;
        let json = serde_json::to_value(&host).unwrap();
        assert!(json.get("sandbox_session").is_none());
    }

    #[tokio::test]
    async fn host_checkpoints_are_not_sandbox_records() {
        let tmp = tempfile::tempdir().unwrap();
        let mut host = record(true, Some(SNAPSHOT_FILE));
        host.sandbox_session = None;
        write_manifest(tmp.path(), &host).unwrap();
        assert!(sandbox_record(tmp.path()).await.unwrap().is_none());
        write_manifest(tmp.path(), &record(true, Some(SNAPSHOT_FILE))).unwrap();
        let (_, session) = sandbox_record(tmp.path()).await.unwrap().unwrap();
        assert_eq!(session, "main");
    }

    #[tokio::test]
    async fn sandbox_files_are_copied_out_and_put_back_through_the_sandbox() {
        use {
            crate::{
                exec::ExecResult,
                sandbox::{SandboxConfig, file_system::test_helpers::MockSandbox},
            },
            base64::Engine,
        };

        let encoded = base64::engine::general_purpose::STANDARD.encode(b"original");
        let mock = MockSandbox::new(vec![
            ExecResult {
                stdout: encoded.clone(),
                stderr: String::new(),
                exit_code: 0,
            },
            ExecResult {
                stdout: String::new(),
                stderr: String::new(),
                exit_code: 10,
            },
        ]);
        let router = Arc::new(SandboxRouter::with_backend(
            SandboxConfig::default(),
            mock.clone(),
        ));
        set_sandbox_router(Arc::clone(&router));
        let data = tempfile::tempdir().unwrap();
        let manager = CheckpointManager::new(data.path().to_path_buf());

        let edited = manager
            .checkpoint_sandboxed(&router, "main", "/home/sandbox/app.py", "Edit")
            .await
            .unwrap();
        assert!(edited.existed);
        assert_eq!(edited.sandbox_session.as_deref(), Some("main"));
        let created = manager
            .checkpoint_sandboxed(&router, "main", "/home/sandbox/new.py", "Write")
            .await
            .unwrap();
        assert!(!created.existed);

        manager.restore(&edited.id).await.unwrap();
        let write = mock.last_command().unwrap();
        assert!(write.contains(&encoded), "{write}");
        assert!(write.contains("/home/sandbox/app.py"), "{write}");

        manager.restore(&created.id).await.unwrap();
        assert_eq!(
            mock.last_command().unwrap(),
            "rm -f -- '/home/sandbox/new.py'"
        );
    }
}
