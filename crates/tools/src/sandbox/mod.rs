//! Tool implementations and policy enforcement — sandbox subsystem.
//!
//! Split into submodules by domain for maintainability.

#[cfg(target_os = "macos")]
pub(crate) mod apple;
pub(crate) mod container_name;
pub(crate) mod containers;
pub(crate) mod daytona;
pub(crate) mod disk_usage;
pub(crate) mod docker;
pub(crate) mod file_system;
#[cfg(target_os = "linux")]
pub(crate) mod firecracker;
pub(crate) mod host;
pub mod host_share;
pub(crate) mod no_sandbox;
pub(crate) mod oci_host;
#[cfg(feature = "os-sandbox")]
pub mod os;
pub(crate) mod paths;
pub(crate) mod platform;
pub mod recovery;
pub mod router;
pub(crate) mod sync;
pub(crate) mod types;
#[cfg(feature = "vercel-sandbox")]
pub(crate) mod vercel;
pub(crate) mod wasm;
pub(crate) mod workspace_entries;
pub(crate) mod workspace_write;

#[cfg(test)]
mod tests;

// ── Re-exports (preserves the existing public API) ───────────────────────────

#[cfg(target_os = "macos")]
pub use apple::{AppleContainerSandbox, ensure_apple_container_service};
#[cfg(target_os = "linux")]
pub use firecracker::{
    FirecrackerSandbox, FirecrackerSandboxConfig, firecracker_bin_available,
    resolve_firecracker_bin,
};
#[cfg(feature = "os-sandbox")]
pub use os::{OsSandbox, OsSandboxKind};
#[cfg(target_os = "linux")]
pub use platform::CgroupSandbox;
#[cfg(feature = "vercel-sandbox")]
pub use vercel::{VercelSandbox, VercelSandboxConfig};
#[cfg(feature = "wasm")]
pub use wasm::WasmSandbox;
pub use {
    container_name::{apple_container_name, has_container_prefix},
    containers::{
        ContainerBackend, ContainerRunState, RunningContainer, SandboxImage, clean_all_containers,
        clean_sandbox_images, container_cli, is_cli_available, list_antre_images,
        list_running_containers_for_prefixes, list_sandbox_images, remove_container,
        remove_sandbox_image, restart_container_daemon, running_container_cli, sandbox_image_tag,
        stop_container,
    },
    daytona::{DaytonaSandbox, DaytonaSandboxConfig},
    disk_usage::{ContainerDiskUsage, container_disk_usage},
    docker::DockerSandbox,
    host::{HostProvisionResult, is_debian_host, provision_host_packages},
    no_sandbox::NoSandbox,
    paths::shared_home_dir_path,
    platform::{RestrictedHostSandbox, is_wasm_sandbox_available},
    router::{
        FailoverSandbox, SandboxEvent, SandboxRouter, auto_detect_backend, create_sandbox,
        os_sandbox_backend_name,
    },
    types::{
        BuildImageResult, DEFAULT_SANDBOX_IMAGE, HomePersistence, ManagedFilesMount, NetworkPolicy,
        ResourceLimits, SANDBOX_FILES_DIR, Sandbox, SandboxBackendId, SandboxConfig, SandboxId,
        SandboxMode, SandboxRuntimeInfo, SandboxScope, WorkspaceMount,
    },
};
