//! Host-side probes and argument builders shared by the Docker and Podman
//! backends: runtime error classification, sysfs masking, daemon
//! architecture, Podman host-gateway resolution and workspace mounts.

use {
    super::{docker::BackendKind, types::WorkspaceMount, workspace_entries::visible_entries},
    std::{path::Path, sync::OnceLock},
    tracing::warn,
};

pub(crate) fn is_container_name_conflict(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("already in use")
        && (lower.contains("container name")
            || lower.contains("the name \"")
            || lower.contains("the name '"))
}

pub(crate) fn is_podman_rootless_reexec_restricted(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("cannot clone") && lower.contains("cannot re-exec process")
}

pub(crate) fn format_container_run_stderr(kind: BackendKind, stderr: &str) -> String {
    let trimmed = stderr.trim();
    if kind != BackendKind::Podman || !is_podman_rootless_reexec_restricted(trimmed) {
        return trimmed.to_string();
    }

    format!(
        "{trimmed}\n\nRootless Podman cannot start from a process restricted by systemd NoNewPrivileges=true or equivalent namespace/privilege hardening. If Antre uses the bundled system service, install deploy/antre-podman.conf as a systemd drop-in; custom units must also provide writable Podman home and runtime directories. Running podman inside an already sandboxed Antre container requires an explicit escape hatch: allow_host_podman=true for host socket passthrough or allow_nested_podman=true for a privileged nested-Podman sandbox."
    )
}

/// Sysfs paths to mask with empty read-only tmpfs overlays.
///
/// On Linux, Docker shares the host kernel's sysfs.  Paths that don't exist
/// on the host (ARM devices without DMI, WSL2, etc.) would cause Docker to
/// fail with "mkdirat: read-only file system" when it tries to create
/// mountpoints on the read-only sysfs.  We probe each path and only mount
/// the ones that actually exist.
///
/// On non-Linux hosts (macOS), Docker Desktop runs in a Linux VM and the host
/// `/sys` layout is irrelevant — but the VM's sysfs is not guaranteed to have
/// every path either.  `/sys/class/dmi` and `/sys/devices/virtual/dmi` are
/// x86 SMBIOS-only: an arm64 VM (the default on Apple Silicon) doesn't have
/// them, and the mkdirat failure above happens there too (#1085).  We ask the
/// daemon for its actual architecture and drop the DMI paths when it isn't
/// x86_64.
pub(crate) const SYSFS_MASK_PATHS: &[&str] = &[
    "/sys/firmware",
    "/sys/class/dmi",
    "/sys/devices/virtual/dmi",
    "/sys/class/block",
];

/// Architecture of the Docker daemon actually running containers — not the
/// host's, since Docker Desktop runs a VM that can differ (and on macOS the
/// host has no `/sys` to probe at all).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum DaemonArch {
    X86_64,
    Arm64,
    /// `docker info` failed or returned something unrecognized. Treated the
    /// same as Arm64: masking fewer paths only weakens isolation slightly,
    /// while assuming x86_64 on an arm64 daemon breaks sandbox startup
    /// outright, which is the worse failure mode.
    Unknown,
}

/// Parse the trimmed stdout of `docker info --format {{.Architecture}}`.
/// Split out from `docker_daemon_arch` so the parsing logic is unit-testable
/// without shelling out to a real `docker` binary.
pub(crate) fn parse_docker_daemon_arch(output: &str) -> DaemonArch {
    match output.trim().to_lowercase().as_str() {
        "x86_64" | "amd64" => DaemonArch::X86_64,
        "aarch64" | "arm64" => DaemonArch::Arm64,
        _ => DaemonArch::Unknown,
    }
}

/// Query the Docker daemon's architecture via `docker info`. Never panics;
/// returns `Unknown` on any failure (docker missing, daemon unresponsive past
/// the probe deadline, non-UTF8 output, etc.).
pub(crate) fn docker_daemon_arch() -> DaemonArch {
    use antre_config::process_probe::{RUNTIME_COMMAND_TIMEOUT, output_within};

    let Some(output) = output_within(
        "docker",
        &["info", "--format", "{{.Architecture}}"],
        RUNTIME_COMMAND_TIMEOUT,
    ) else {
        return DaemonArch::Unknown;
    };
    parse_docker_daemon_arch(&String::from_utf8_lossy(&output.stdout))
}

/// Cached daemon architecture. `Unknown` is deliberately never cached: it
/// usually means the daemon wasn't reachable yet (e.g. Docker Desktop still
/// starting), and caching it would permanently downgrade masking for every
/// later sandbox even after the daemon comes up as a confirmed x86_64 host.
/// A confirmed X86_64/Arm64 result is cached forever — the daemon's
/// architecture cannot change during the process's lifetime.
fn cached_docker_daemon_arch() -> DaemonArch {
    static ARCH: OnceLock<DaemonArch> = OnceLock::new();
    if let Some(arch) = ARCH.get() {
        return *arch;
    }
    let arch = docker_daemon_arch();
    if arch != DaemonArch::Unknown {
        let _ = ARCH.set(arch);
    }
    arch
}

/// Not cached as a whole: the Linux branch is a cheap local-filesystem probe
/// (safe and fine to repeat), and the non-Linux branch defers to
/// `cached_docker_daemon_arch`, which already caches the one part that's
/// actually expensive (the `docker info` subprocess) — see its doc comment
/// for why a failed probe must not be cached.
pub(crate) fn sysfs_paths_to_mask() -> Vec<&'static str> {
    let paths = sysfs_paths_to_mask_from("/sys", cached_docker_daemon_arch);
    let skipped = SYSFS_MASK_PATHS.len() - paths.len();
    if skipped > 0 {
        warn!(
            skipped,
            "some sysfs mask paths do not exist on this host/daemon and will be skipped"
        );
    }
    paths
}

/// Testable inner helper: probes each `SYSFS_MASK_PATHS` entry and returns
/// only those that exist under `sysfs_root`.  If `sysfs_root` itself doesn't
/// exist (macOS), `detect_arch` decides which paths the Docker VM actually
/// has: DMI paths are dropped unless the daemon is confirmed x86_64.
pub(crate) fn sysfs_paths_to_mask_from(
    sysfs_root: &str,
    detect_arch: impl FnOnce() -> DaemonArch,
) -> Vec<&'static str> {
    let root = Path::new(sysfs_root);
    if !root.exists() {
        // Non-Linux host (macOS): Docker runs in a VM, so probe the daemon's
        // reported architecture instead of a host sysfs that doesn't exist.
        let is_x86 = detect_arch() == DaemonArch::X86_64;
        return SYSFS_MASK_PATHS
            .iter()
            .copied()
            .filter(|p| is_x86 || !p.contains("dmi"))
            .collect();
    }
    SYSFS_MASK_PATHS
        .iter()
        .copied()
        .filter(|p| {
            // Strip the canonical "/sys/" prefix so the path is relative,
            // then probe under the supplied root (real or test tempdir).
            let rel = p.strip_prefix("/sys/").unwrap_or(p);
            root.join(rel).exists()
        })
        .collect()
}

/// Return `true` when the installed Podman version supports `host-gateway`
/// in `--add-host` (added in Podman 5.0).
pub(crate) fn podman_supports_host_gateway() -> bool {
    let Ok(output) = std::process::Command::new("podman")
        .args(["version", "--format", "{{.Client.Version}}"])
        .output()
    else {
        return false;
    };
    let version_str = String::from_utf8_lossy(&output.stdout);
    let major: u32 = version_str
        .trim()
        .split('.')
        .next()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    major >= 5
}

/// Resolve the host IP that a Podman container (< 5.0) can use to reach the
/// host.  Rootless Podman defaults to slirp4netns where the host is always
/// `10.0.2.2`.  Rootful Podman uses a bridge network whose gateway we query
/// with `podman network inspect`.
pub(crate) fn podman_resolve_host_ip() -> Option<String> {
    let rootless = std::process::Command::new("podman")
        .args(["info", "--format", "{{.Host.Security.Rootless}}"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());

    if rootless.as_deref() == Some("true") {
        // slirp4netns (default rootless network before Podman 5.0) maps the
        // host to 10.0.2.2.
        return Some("10.0.2.2".to_string());
    }

    // Rootful — ask for the gateway of the default "podman" network.
    let output = std::process::Command::new("podman")
        .args([
            "network",
            "inspect",
            "podman",
            "--format",
            "{{(index .Subnets 0).Gateway}}",
        ])
        .output()
        .ok()?;
    let gateway = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if gateway.is_empty() {
        None
    } else {
        Some(gateway)
    }
}

/// `-v` arguments for the workspace entries of `guest_dir` that exist
/// (checked from this process's view), mounted from `host_dir`.
pub(crate) fn workspace_mount_args(
    mount: WorkspaceMount,
    guest_dir: &Path,
    host_dir: &Path,
    exists: impl Fn(&Path) -> bool,
) -> Vec<String> {
    visible_entries(mount)
        .iter()
        .filter(|entry| exists(&guest_dir.join(entry.name)))
        .flat_map(|entry| {
            let mode = if entry.writable(mount) {
                "rw"
            } else {
                "ro"
            };
            [
                "-v".to_string(),
                format!(
                    "{}:{}:{mode}",
                    host_dir.join(entry.name).display(),
                    guest_dir.join(entry.name).display()
                ),
            ]
        })
        .collect()
}
