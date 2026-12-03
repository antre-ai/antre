//! Restart a session's container when a call finds it gone, then retry once.
//!
//! A container can die behind the backend's back: on optilab, restarting the
//! gateway service makes systemd kill every process in its cgroup, sandbox
//! containers included, while Podman's database still lists them as running.
//! The next call into such a container fails with an OCI runtime error.

use std::future::Future;

use tracing::warn;

use crate::{
    Result,
    error::Error,
    exec::{ExecOpts, ExecResult},
    sandbox::{Sandbox, SandboxId},
};

/// Whether a backend error or a command's stderr says the container is not
/// running or no longer exists (Docker, Podman/crun/runc, Apple Container).
#[must_use]
pub fn is_container_gone_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let mentions_container = lower.contains("container");
    lower.contains("no such container")
        || lower.contains("container is stopped")
        || lower.contains("container state improper")
        || (mentions_container && lower.contains("is not running"))
        || (mentions_container && lower.contains("not running") && lower.contains("oci runtime"))
        || (mentions_container
            && lower.contains("not running")
            && lower.contains("failed to create process"))
        || (lower.contains("invalidstate") && mentions_container && lower.contains("not running"))
        || lower.contains("notfound")
        || (mentions_container && lower.contains("not found"))
}

fn gone_after_restart(error: impl std::fmt::Display) -> Error {
    Error::message(format!(
        "the session's sandbox container had stopped; it was restarted, \
         but the call failed again: {error}"
    ))
}

async fn restart(
    backend: &dyn Sandbox,
    id: &SandboxId,
    image: Option<&str>,
    reason: &str,
) -> Result<()> {
    warn!(
        sandbox_id = %id,
        backend = backend.backend_name(),
        reason,
        "sandbox container is gone, restarting it and retrying once"
    );
    backend.recover(id, image).await
}

/// Run `op`, and when it fails because the container is gone, restart the
/// container and run it once more.
pub async fn with_container_recovery<T, F, Fut>(
    backend: &dyn Sandbox,
    id: &SandboxId,
    image: Option<&str>,
    op: F,
) -> Result<T>
where
    F: Fn() -> Fut,
    Fut: Future<Output = Result<T>>,
{
    match op().await {
        Err(error) if is_container_gone_error(&error.to_string()) => {
            restart(backend, id, image, &error.to_string()).await?;
            op().await.map_err(|retry_error| {
                if is_container_gone_error(&retry_error.to_string()) {
                    gone_after_restart(retry_error)
                } else {
                    retry_error
                }
            })
        },
        other => other,
    }
}

/// [`Sandbox::exec`] that restarts a gone container and runs the command once
/// more. Backends report a dead container either as an error or as a failed
/// command whose stderr comes from the runtime, so both are checked.
pub async fn exec_with_recovery(
    backend: &dyn Sandbox,
    id: &SandboxId,
    image: Option<&str>,
    command: &str,
    opts: &ExecOpts,
) -> Result<ExecResult> {
    let first = backend.exec(id, command, opts).await;
    let reason = match &first {
        Ok(result) if result.exit_code != 0 && is_container_gone_error(&result.stderr) => {
            result.stderr.clone()
        },
        Err(error) if is_container_gone_error(&error.to_string()) => error.to_string(),
        _ => return first,
    };
    restart(backend, id, image, &reason).await?;
    match backend.exec(id, command, opts).await {
        Ok(result) if result.exit_code != 0 && is_container_gone_error(&result.stderr) => {
            Err(gone_after_restart(result.stderr.trim()))
        },
        Err(error) if is_container_gone_error(&error.to_string()) => Err(gone_after_restart(error)),
        other => other,
    }
}
