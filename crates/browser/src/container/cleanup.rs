use std::{
    collections::HashSet,
    path::Path,
    process::Command,
    sync::{LazyLock, Mutex, OnceLock, PoisonError},
};

use tracing::{debug, warn};

use super::{
    ContainerBackend, ContextExt as _, Error, Result, browser_container_name_prefix,
    is_cli_available, profile_lock::ProfileLock,
};

/// The containers that this process started and has not stopped. Each browser
/// manager deletes those of the previous runs when it is created, which can be
/// after another manager has started some under the same prefix.
static STARTED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

pub(super) fn remember_started(name: &str) {
    STARTED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(name.to_string());
}

fn forget_started(name: &str) {
    STARTED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(name);
}

fn started_by_this_process(name: &str) -> bool {
    STARTED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .contains(name)
}

pub(super) fn cleanup_was_confirmed(stop_succeeded: bool, remove_succeeded: bool) -> bool {
    stop_succeeded || remove_succeeded
}

pub(super) fn profile_lock_to_quarantine(
    profile_lock: Option<ProfileLock>,
    cleanup_confirmed: bool,
) -> Option<ProfileLock> {
    if cleanup_confirmed {
        None
    } else {
        profile_lock
    }
}

pub(super) fn quarantine_profile_lock(
    profile_lock: ProfileLock,
    backend: ContainerBackend,
    container_id: &str,
    profile_dir: Option<&Path>,
) {
    static QUARANTINED_PROFILE_LOCKS: OnceLock<Mutex<Vec<ProfileLock>>> = OnceLock::new();

    warn!(
        container_id,
        backend = backend.cli(),
        profile_dir = profile_dir.map(|path| path.display().to_string()),
        "browser container cleanup could not be confirmed; retaining profile lock until Antre exits"
    );
    QUARANTINED_PROFILE_LOCKS
        .get_or_init(|| Mutex::new(Vec::new()))
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push(profile_lock);
}

/// Stop and remove a browser container.
///
/// Returns `true` only when at least one backend command confirms the
/// container is no longer running. A successful `stop` is sufficient because
/// browser containers have no restart policy; a successful `rm` confirms the
/// container no longer exists. Both fail on a container deleted from outside,
/// by the Sandboxes page for instance: the list of the backend then confirms
/// it. Otherwise, callers must assume the container may still be using its
/// mounted browser profile.
pub(super) fn stop_container_by_id(backend: ContainerBackend, container_id: &str) -> bool {
    stop_container_with(backend.cli(), backend, container_id)
}

pub(super) fn stop_container_with(
    cli: &str,
    backend: ContainerBackend,
    container_id: &str,
) -> bool {
    let result = Command::new(cli).args(["stop", container_id]).output();

    let stop_succeeded = match result {
        Ok(output) if output.status.success() => {
            debug!(container_id, backend = cli, "browser container stopped");
            true
        },
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            warn!(
                container_id,
                backend = cli,
                error = %stderr.trim(),
                "failed to stop browser container"
            );
            false
        },
        Err(e) => {
            warn!(
                container_id,
                backend = cli,
                error = %e,
                "failed to run {} stop",
                cli
            );
            false
        },
    };

    // Containers are started without --rm so that logs and status remain
    // available for diagnostics after a crash. Explicitly remove the
    // container after stopping it.
    let remove_succeeded = match Command::new(cli).args(["rm", container_id]).output() {
        Ok(output) if output.status.success() => {
            debug!(container_id, backend = cli, "browser container removed");
            true
        },
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            warn!(
                container_id,
                backend = cli,
                error = %stderr.trim(),
                "failed to remove browser container"
            );
            false
        },
        Err(e) => {
            warn!(
                container_id,
                backend = cli,
                error = %e,
                "failed to run {} rm",
                cli
            );
            false
        },
    };

    let confirmed = cleanup_was_confirmed(stop_succeeded, remove_succeeded)
        || is_gone(cli, backend, container_id);
    if confirmed {
        forget_started(container_id);
    }
    confirmed
}

/// Whether the backend answers, and does not have the container.
fn is_gone(cli: &str, backend: ContainerBackend, container_id: &str) -> bool {
    container_names(cli, backend).is_ok_and(|names| !names.iter().any(|name| name == container_id))
}

/// Names of every container of the backend, those of other programs included.
fn container_names(cli: &str, backend: ContainerBackend) -> Result<Vec<String>> {
    let args: &[&str] = match backend {
        ContainerBackend::Docker | ContainerBackend::Podman => {
            &["ps", "-a", "--format", "{{.Names}}"]
        },
        #[cfg(target_os = "macos")]
        ContainerBackend::AppleContainer => &["list", "--all", "--format", "json"],
    };
    let output = Command::new(cli)
        .args(args)
        .output()
        .with_context(|| format!("failed to run {cli} to list its containers"))?;
    if !output.status.success() {
        return Err(Error::LaunchFailed(format!(
            "{cli} could not list its containers: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    match backend {
        ContainerBackend::Docker | ContainerBackend::Podman => {
            Ok(String::from_utf8_lossy(&output.stdout)
                .lines()
                .map(|name| name.trim().to_string())
                .collect())
        },
        #[cfg(target_os = "macos")]
        ContainerBackend::AppleContainer => parse_apple_container_names(&output.stdout),
    }
}

#[cfg(target_os = "macos")]
fn parse_apple_container_names(output: &[u8]) -> Result<Vec<String>> {
    #[derive(serde::Deserialize)]
    struct Entry {
        configuration: Configuration,
    }

    #[derive(serde::Deserialize)]
    struct Configuration {
        id: String,
    }

    let entries: Vec<Entry> =
        serde_json::from_slice(output).context("failed to parse apple container list JSON")?;
    Ok(entries
        .into_iter()
        .map(|entry| entry.configuration.id)
        .collect())
}

/// Remove the browser containers that previous runs left behind, on every
/// installed engine, and return how many were removed.
///
/// `container_prefix` must be the one of this Antre instance: the browsers of
/// another instance may be in use.
pub fn cleanup_stale_browser_containers(container_prefix: &str) -> usize {
    let engines: Vec<_> = ContainerBackend::ALL
        .iter()
        .map(|backend| (backend.cli(), *backend))
        .collect();
    remove_stale_containers_on(&engines, container_prefix)
}

pub(super) fn remove_stale_containers_on(
    engines: &[(&str, ContainerBackend)],
    container_prefix: &str,
) -> usize {
    engines
        .iter()
        .filter(|(cli, _)| is_cli_available(cli))
        .map(|(cli, backend)| {
            remove_stale_containers(cli, *backend, container_prefix).unwrap_or_else(|error| {
                warn!(backend = cli, %error, "failed to clean stale browser containers");
                0
            })
        })
        .sum()
}

fn remove_stale_containers(
    cli: &str,
    backend: ContainerBackend,
    container_prefix: &str,
) -> Result<usize> {
    let name_prefix = browser_container_name_prefix(container_prefix);
    let remove: &[&str] = match backend {
        ContainerBackend::Docker | ContainerBackend::Podman => &["rm", "-f"],
        #[cfg(target_os = "macos")]
        ContainerBackend::AppleContainer => &["delete", "--force"],
    };
    let mut removed = 0;
    for name in container_names(cli, backend)? {
        if !name.starts_with(&name_prefix) || started_by_this_process(&name) {
            continue;
        }
        let output = Command::new(cli)
            .args(remove)
            .arg(&name)
            .output()
            .with_context(|| format!("failed to run {cli} to remove {name}"))?;
        if output.status.success() {
            removed += 1;
        } else {
            warn!(
                container_name = %name,
                backend = cli,
                error = %String::from_utf8_lossy(&output.stderr).trim(),
                "failed to remove stale browser container"
            );
        }
    }
    Ok(removed)
}
