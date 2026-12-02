//! Lightweight platform-specific sandbox backends.

use std::ffi::OsString;

#[cfg(target_os = "linux")]
use tracing::debug;
use {antre_common::shell::HostShell, async_trait::async_trait};

use {
    super::types::{
        ResourceLimits, Sandbox, SandboxConfig, SandboxId, truncate_output_for_display,
    },
    crate::{
        error::{Error, Result},
        exec::{ExecOpts, ExecResult},
        sandbox::file_system::{
            SandboxGrepOptions, SandboxListFilesResult, SandboxReadResult, command_grep,
            native_host_list_files, native_host_read_file, native_host_write_file,
        },
    },
};

/// Cgroup v2 sandbox using `systemd-run --user --scope` (Linux only, no root required).
#[cfg(target_os = "linux")]
pub struct CgroupSandbox {
    pub config: SandboxConfig,
}

#[cfg(target_os = "linux")]
impl CgroupSandbox {
    pub fn new(config: SandboxConfig) -> Self {
        Self { config }
    }

    pub(crate) fn scope_name(&self, id: &SandboxId) -> String {
        let prefix = self
            .config
            .container_prefix
            .as_deref()
            .unwrap_or("antre-sandbox");
        format!("{}-{}", prefix, id.key)
    }

    pub(crate) fn property_args(&self) -> Vec<String> {
        let mut args = Vec::new();
        let limits = &self.config.resource_limits;
        if let Some(ref mem) = limits.memory_limit {
            args.extend(["--property".to_string(), format!("MemoryMax={mem}")]);
        }
        if let Some(cpu) = limits.cpu_quota {
            let pct = (cpu * 100.0) as u64;
            args.extend(["--property".to_string(), format!("CPUQuota={pct}%")]);
        }
        if let Some(pids) = limits.pids_max {
            args.extend(["--property".to_string(), format!("TasksMax={pids}")]);
        }
        args
    }
}

#[cfg(target_os = "linux")]
#[async_trait]
impl Sandbox for CgroupSandbox {
    fn backend_name(&self) -> &'static str {
        "cgroup"
    }

    fn provides_fs_isolation(&self) -> bool {
        false
    }

    async fn ensure_ready(&self, _id: &SandboxId, _image_override: Option<&str>) -> Result<()> {
        let output = tokio::process::Command::new("systemd-run")
            .arg("--version")
            .output()
            .await;
        match output {
            Ok(o) if o.status.success() => {
                debug!("systemd-run available");
                Ok(())
            },
            _ => {
                return Err(Error::message(
                    "systemd-run not found; cgroup sandbox requires systemd",
                ));
            },
        }
    }

    async fn exec(&self, id: &SandboxId, command: &str, opts: &ExecOpts) -> Result<ExecResult> {
        let scope = self.scope_name(id);

        let mut args = vec![
            "--user".to_string(),
            "--scope".to_string(),
            "--unit".to_string(),
            scope,
        ];
        args.extend(self.property_args());
        args.extend(["sh".to_string(), "-c".to_string(), command.to_string()]);

        let mut cmd = tokio::process::Command::new("systemd-run");
        cmd.args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .stdin(std::process::Stdio::null());

        if let Some(ref dir) = opts.working_dir {
            cmd.current_dir(dir);
        }
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }

        let child = cmd.spawn()?;
        let result = tokio::time::timeout(opts.timeout, child.wait_with_output()).await;

        match result {
            Ok(Ok(output)) => {
                let mut stdout = String::from_utf8_lossy(&output.stdout).into_owned();
                let mut stderr = String::from_utf8_lossy(&output.stderr).into_owned();

                truncate_output_for_display(&mut stdout, opts.max_output_bytes);
                truncate_output_for_display(&mut stderr, opts.max_output_bytes);

                Ok(ExecResult {
                    stdout,
                    stderr,
                    exit_code: output.status.code().unwrap_or(-1),
                })
            },
            Ok(Err(e)) => {
                return Err(Error::message(format!("systemd-run exec failed: {e}")));
            },
            Err(_) => {
                return Err(Error::message(format!(
                    "systemd-run exec timed out after {}s",
                    opts.timeout.as_secs()
                )));
            },
        }
    }

    async fn read_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        max_bytes: u64,
    ) -> Result<SandboxReadResult> {
        check_restricted_host_path(file_path)?;
        native_host_read_file(file_path, max_bytes).await
    }

    async fn write_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        content: &[u8],
    ) -> Result<Option<serde_json::Value>> {
        check_restricted_host_path(file_path)?;
        native_host_write_file(file_path, content).await
    }

    async fn list_files(&self, _id: &SandboxId, root: &str) -> Result<SandboxListFilesResult> {
        check_restricted_host_path(root)?;
        native_host_list_files(root).await
    }

    async fn grep(&self, id: &SandboxId, opts: SandboxGrepOptions) -> Result<serde_json::Value> {
        check_restricted_host_path(&opts.path)?;
        command_grep(self, id, opts).await
    }

    async fn cleanup(&self, id: &SandboxId) -> Result<()> {
        let scope = self.scope_name(id);
        let _ = tokio::process::Command::new("systemctl")
            .args(["--user", "stop", &format!("{scope}.scope")])
            .output()
            .await;
        Ok(())
    }
}

/// Restricted host sandbox providing OS-level isolation (env clearing,
/// restricted PATH, rlimits) without containers or WASM. Commands run on the
/// host shell with a sanitised environment, plus ulimit wrappers on Unix.
pub struct RestrictedHostSandbox {
    config: SandboxConfig,
}

impl RestrictedHostSandbox {
    pub fn new(config: SandboxConfig) -> Self {
        Self { config }
    }
}

/// Wrap a command with shell `ulimit` calls for resource isolation.
///
/// `RLIMIT_NPROC` counts every process of the real user, not just the
/// sandboxed tree, so a default cap made fork fail on a busy desktop; the
/// process limit is applied only when `pids_max` is set.
pub(crate) fn ulimit_wrapped_command(limits: &ResourceLimits, command: &str) -> String {
    let mut preamble = Vec::new();

    // Max user processes: `-u` in bash, ksh and busybox; dash (`sh` on
    // Debian and Ubuntu) has no `-u` and calls it `-p`, which bash uses for
    // the read-only pipe size.
    if let Some(nproc) = limits.pids_max {
        preamble.push(format!(
            "{{ ulimit -u {nproc} || ulimit -p {nproc}; }} 2>/dev/null"
        ));
    }

    // Max open file descriptors.
    preamble.push("ulimit -n 1024 2>/dev/null".to_string());

    // CPU time in seconds.
    let cpu_secs = limits
        .cpu_quota
        .map(|q| q.ceil() as u64 * 60)
        .unwrap_or(300);
    preamble.push(format!("ulimit -t {cpu_secs} 2>/dev/null"));

    // Virtual memory (in KB for ulimit -v).
    let mem_bytes = limits
        .memory_limit
        .as_deref()
        .and_then(parse_memory_limit)
        .unwrap_or(512 * 1024 * 1024);
    let mem_kb = mem_bytes / 1024;
    preamble.push(format!("ulimit -v {mem_kb} 2>/dev/null"));

    format!("{}; {command}", preamble.join("; "))
}

/// Variables Windows programs need to start (system paths, executable lookup,
/// temp and profile directories). Everything else, API keys included, is
/// cleared as on Unix.
pub(crate) const WINDOWS_RESTRICTED_ENV: &[&str] = &[
    "APPDATA",
    "ComSpec",
    "LOCALAPPDATA",
    "NUMBER_OF_PROCESSORS",
    "OS",
    "PATH",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "SystemDrive",
    "SystemRoot",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "windir",
];

/// The restricted-host command for `shell`, with a scrubbed environment.
///
/// Unix: `ulimit` caps and a fixed `PATH`/`HOME`. Windows has no `ulimit`
/// equivalent reachable from a shell, so commands run without resource caps,
/// with only [`WINDOWS_RESTRICTED_ENV`] copied from `inherited`.
pub(crate) fn restricted_host_command(
    shell: HostShell,
    limits: &ResourceLimits,
    command: &str,
    inherited: impl Fn(&str) -> Option<OsString>,
) -> tokio::process::Command {
    match shell {
        HostShell::Posix => {
            let mut cmd = shell.tokio_command(&ulimit_wrapped_command(limits, command));
            cmd.env_clear();
            cmd.env("PATH", "/usr/local/bin:/usr/bin:/bin");
            cmd.env("HOME", "/tmp");
            cmd.env("LANG", "C.UTF-8");
            cmd
        },
        HostShell::Pwsh | HostShell::WindowsPowerShell => {
            let mut cmd = shell.tokio_command(command);
            cmd.env_clear();
            for name in WINDOWS_RESTRICTED_ENV {
                if let Some(value) = inherited(name) {
                    cmd.env(name, value);
                }
            }
            cmd
        },
    }
}

/// Parse a human-readable memory limit like "512M" or "1G" into bytes.
pub(crate) fn parse_memory_limit(s: &str) -> Option<u64> {
    let s = s.trim();
    let (num_part, multiplier) =
        if let Some(n) = s.strip_suffix('G').or_else(|| s.strip_suffix('g')) {
            (n, 1024 * 1024 * 1024)
        } else if let Some(n) = s.strip_suffix('M').or_else(|| s.strip_suffix('m')) {
            (n, 1024 * 1024)
        } else if let Some(n) = s.strip_suffix('K').or_else(|| s.strip_suffix('k')) {
            (n, 1024)
        } else {
            (s, 1)
        };
    num_part.trim().parse::<u64>().ok().map(|n| n * multiplier)
}

#[async_trait]
impl Sandbox for RestrictedHostSandbox {
    fn backend_name(&self) -> &'static str {
        "restricted-host"
    }

    fn is_real(&self) -> bool {
        true
    }

    fn provides_fs_isolation(&self) -> bool {
        false
    }

    async fn ensure_ready(&self, _id: &SandboxId, _image_override: Option<&str>) -> Result<()> {
        Ok(())
    }

    async fn exec(&self, _id: &SandboxId, command: &str, opts: &ExecOpts) -> Result<ExecResult> {
        let mut cmd = restricted_host_command(
            HostShell::current(),
            &self.config.resource_limits,
            command,
            |name| std::env::var_os(name),
        );

        // Apply user-specified env vars.
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }

        if let Some(ref dir) = opts.working_dir {
            cmd.current_dir(dir);
        }

        cmd.stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .stdin(std::process::Stdio::null());

        let child = cmd.spawn()?;
        let result = tokio::time::timeout(opts.timeout, child.wait_with_output()).await;

        match result {
            Ok(Ok(output)) => {
                let mut stdout = String::from_utf8_lossy(&output.stdout).into_owned();
                let mut stderr = String::from_utf8_lossy(&output.stderr).into_owned();

                truncate_output_for_display(&mut stdout, opts.max_output_bytes);
                truncate_output_for_display(&mut stderr, opts.max_output_bytes);

                Ok(ExecResult {
                    stdout,
                    stderr,
                    exit_code: output.status.code().unwrap_or(-1),
                })
            },
            Ok(Err(e)) => {
                return Err(Error::message(format!(
                    "restricted-host sandbox exec failed: {e}"
                )));
            },
            Err(_) => {
                return Err(Error::message(format!(
                    "restricted-host sandbox exec timed out after {}s",
                    opts.timeout.as_secs()
                )));
            },
        }
    }

    async fn read_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        max_bytes: u64,
    ) -> Result<SandboxReadResult> {
        check_restricted_host_path(file_path)?;
        native_host_read_file(file_path, max_bytes).await
    }

    async fn write_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        content: &[u8],
    ) -> Result<Option<serde_json::Value>> {
        check_restricted_host_path(file_path)?;
        native_host_write_file(file_path, content).await
    }

    async fn list_files(&self, _id: &SandboxId, root: &str) -> Result<SandboxListFilesResult> {
        check_restricted_host_path(root)?;
        native_host_list_files(root).await
    }

    async fn grep(&self, id: &SandboxId, opts: SandboxGrepOptions) -> Result<serde_json::Value> {
        check_restricted_host_path(&opts.path)?;
        command_grep(self, id, opts).await
    }

    async fn cleanup(&self, _id: &SandboxId) -> Result<()> {
        Ok(())
    }
}

/// Windows temp directories, derived from the profile path rather than
/// `TEMP` for the same reason `TMPDIR` is not trusted on Unix.
pub(crate) fn windows_temp_dirs(home: &std::path::Path) -> [std::path::PathBuf; 2] {
    [
        home.join("AppData").join("Local").join("Temp"),
        std::path::PathBuf::from(r"C:\Windows\Temp"),
    ]
}

/// Validate that a file path is within the allowed set for the restricted-host
/// sandbox. Without container-level filesystem isolation, we restrict access
/// to the Antre data directory and temp directories to prevent sandbox escapes.
pub(crate) fn check_restricted_host_path(path: &str) -> Result<()> {
    let target = normalize_path(std::path::Path::new(path));

    let data_dir = antre_config::data_dir();
    if target.starts_with(&data_dir) {
        return Ok(());
    }

    // Allow hardcoded temp directory prefixes. Do NOT use std::env::temp_dir()
    // here — it reads TMPDIR which could be set to a sensitive directory,
    // bypassing the allowlist.
    if target.starts_with("/tmp")
        || target.starts_with("/private/tmp")
        || target.starts_with("/var/tmp")
        || target.starts_with("/var/folders/")
    {
        return Ok(());
    }

    if cfg!(windows)
        && let Some(home) = antre_config::home_dir()
        && windows_temp_dirs(&home)
            .iter()
            .any(|dir| target.starts_with(dir))
    {
        return Ok(());
    }

    // Allow access to Antre-specific config/data subdirectories under $HOME.
    if let Some(home) = antre_config::home_dir() {
        let antre_config_dir = home.join(".config").join("antre");
        let antre_home_dir = home.join(".antre");
        if target.starts_with(&antre_config_dir) || target.starts_with(&antre_home_dir) {
            return Ok(());
        }
    }

    Err(Error::message(format!(
        "restricted-host sandbox: path '{}' is outside the allowed directories \
         (Antre data directory and /tmp). Install a container runtime \
         (Docker, Podman, or Apple Container) for full filesystem isolation.",
        path
    )))
}

/// Normalize a path by resolving `.` and `..` components without hitting the
/// filesystem (no symlink resolution). This prevents path traversal attacks
/// like `/tmp/../etc/passwd` bypassing prefix checks.
fn normalize_path(path: &std::path::Path) -> std::path::PathBuf {
    use std::path::{Component, PathBuf};
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                out.pop();
            },
            Component::CurDir => {},
            other => out.push(other),
        }
    }
    out
}

/// Returns `true` when the WASM sandbox feature is compiled in.
#[cfg(feature = "wasm")]
pub fn is_wasm_sandbox_available() -> bool {
    true
}

#[cfg(not(feature = "wasm"))]
pub fn is_wasm_sandbox_available() -> bool {
    false
}
