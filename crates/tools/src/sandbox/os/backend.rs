//! [`OsSandbox`]: runs commands on the host under a kernel-enforced policy
//! (Seatbelt on macOS, bubblewrap on Linux, bubblewrap inside WSL 2 or an
//! AppContainer on Windows) instead of inside a container.

use std::path::{Path, PathBuf};

use {async_trait::async_trait, tracing::debug};

#[cfg(target_os = "linux")]
use super::bwrap::{RealHostFs, linux_system_read_roots};
#[cfg(target_os = "macos")]
use super::seatbelt::{SANDBOX_EXEC_PATH, build_profile, macos_system_read_roots};
use {
    super::{
        appcontainer,
        bwrap::{build_args, scan_denied_suffixes},
        policy::{OsNetworkAccess, OsPolicyInputs, OsSandboxPolicy, canonicalize_lossy},
        proxy_relay::RelayProgram,
        wsl::{self, WslFs, WslTarget},
    },
    crate::{
        error::{Error, Result},
        exec::{ExecOpts, ExecResult},
        sandbox::{
            platform::ulimit_wrapped_command,
            types::{
                HomePersistence, Sandbox, SandboxConfig, SandboxId, sanitize_path_component,
                truncate_output_for_display,
            },
        },
    },
};

/// Which kernel mechanism enforces the policy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OsSandboxKind {
    /// macOS `sandbox-exec` with a generated SBPL profile.
    Seatbelt,
    /// Linux bubblewrap (user + mount + pid namespaces). `relay` carries
    /// `trusted` traffic to the egress proxy; without it that mode fails
    /// closed to no network.
    Bubblewrap {
        bwrap: PathBuf,
        relay: Option<RelayProgram>,
    },
    /// Windows: bubblewrap inside a WSL 2 distribution, reached through
    /// `wsl.exe`.
    Wsl(WslTarget),
    /// Windows: an AppContainer inside a Job Object, started by `launcher`
    /// (the Antre binary, see [`appcontainer::LAUNCH_SUBCOMMAND`]).
    AppContainer { launcher: PathBuf },
}

impl OsSandboxKind {
    #[must_use]
    pub fn backend_name(&self) -> &'static str {
        match self {
            Self::Seatbelt => "seatbelt",
            Self::Bubblewrap { .. } => "bubblewrap",
            Self::Wsl(_) => "wsl",
            Self::AppContainer { .. } => "appcontainer",
        }
    }

    /// Network access this mechanism can actually enforce for `requested`.
    /// A bubblewrap sandbox lives in its own network namespace: it reaches
    /// the egress proxy only through the relay, and without one proxy mode
    /// fails closed to no network.
    #[must_use]
    pub fn effective_network(&self, requested: OsNetworkAccess) -> OsNetworkAccess {
        match (self, requested) {
            (Self::Bubblewrap { relay: None, .. }, OsNetworkAccess::Proxy { .. }) => {
                OsNetworkAccess::Blocked
            },
            (Self::Wsl(_), requested) => wsl::effective_network(requested),
            (Self::AppContainer { .. }, requested) => appcontainer::effective_network(requested),
            (_, other) => other,
        }
    }

    /// Operator-facing description of what this backend protects.
    #[must_use]
    pub fn protection_summary(&self, requested: OsNetworkAccess) -> String {
        let mechanism = match self {
            Self::Seatbelt => "macOS Seatbelt",
            Self::Bubblewrap { .. } => "Linux bubblewrap",
            Self::Wsl(_) => "bubblewrap in WSL 2",
            Self::AppContainer { .. } => "Windows AppContainer and Job Object",
        };
        let network = match (requested, self.effective_network(requested)) {
            (_, OsNetworkAccess::Open) => "network unrestricted".to_string(),
            (_, OsNetworkAccess::Proxy { port }) => match self {
                Self::Seatbelt => {
                    format!("network only through the egress proxy on 127.0.0.1:{port}")
                },
                Self::Bubblewrap { .. } | Self::Wsl(_) | Self::AppContainer { .. } => format!(
                    "network only through the egress proxy, relayed to 127.0.0.1:{port} \
                     inside the sandbox's own network namespace"
                ),
            },
            (OsNetworkAccess::Proxy { .. }, OsNetworkAccess::Blocked) => match self {
                Self::Wsl(_) => {
                    "network blocked (the egress proxy is not reachable from WSL)".to_string()
                },
                Self::AppContainer { .. } => "network blocked (an AppContainer cannot reach the \
                                              egress proxy on the host loopback)"
                    .to_string(),
                _ => "network blocked (no proxy relay: this process cannot start one)".to_string(),
            },
            (_, OsNetworkAccess::Blocked) => "network blocked".to_string(),
        };
        format!(
            "{mechanism}: system read-only, writes limited to the sandbox home, temp and \
             writable workspace, user home and Antre secrets hidden, {network}"
        )
    }

    /// Detect a usable OS sandbox on this host by running a trivial command
    /// under it. Fails when the mechanism is missing or cannot nest (Antre
    /// already running inside a sandbox, user namespaces disabled).
    #[must_use]
    pub fn detect() -> Option<Self> {
        Self::detect_named(None)
    }

    /// [`Self::detect`], restricted to the mechanism named `requested`
    /// (a [`Self::backend_name`]) where a platform has more than one.
    #[cfg_attr(not(windows), allow(unused_variables))]
    #[must_use]
    pub fn detect_named(requested: Option<&str>) -> Option<Self> {
        #[cfg(target_os = "macos")]
        {
            if !Path::new(SANDBOX_EXEC_PATH).is_file() {
                debug!("seatbelt unavailable: {SANDBOX_EXEC_PATH} missing");
                return None;
            }
            let ok = std::process::Command::new(SANDBOX_EXEC_PATH)
                .args(["-p", "(version 1)(allow default)", "/usr/bin/true"])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok_and(|status| status.success());
            if !ok {
                debug!("seatbelt unavailable: sandbox-exec probe failed");
                return None;
            }
            Some(Self::Seatbelt)
        }
        #[cfg(target_os = "linux")]
        {
            let bwrap = find_bwrap()?;
            let ok = std::process::Command::new(&bwrap)
                .args([
                    "--ro-bind",
                    "/",
                    "/",
                    "--proc",
                    "/proc",
                    "--dev",
                    "/dev",
                    "--unshare-user",
                    "--unshare-pid",
                    "--unshare-net",
                    "--die-with-parent",
                    "--",
                    "true",
                ])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok_and(|status| status.success());
            if !ok {
                debug!(bwrap = %bwrap.display(), "bubblewrap probe failed (user namespaces disabled?)");
                return None;
            }
            Some(Self::Bubblewrap {
                bwrap,
                relay: super::proxy_relay::relay_program().cloned(),
            })
        }
        #[cfg(windows)]
        {
            let wsl = || wsl::probe().map(Self::Wsl);
            let app_container = || {
                let launcher = super::proxy_relay::relay_program()?.program.clone();
                let profile = appcontainer::profile_name(&antre_config::data_dir());
                if !super::appcontainer_win::probe(&profile) {
                    debug!("appcontainer unavailable: probe failed");
                    return None;
                }
                Some(Self::AppContainer { launcher })
            };
            // WSL 2 first: bubblewrap there enforces the policy without
            // touching the ACLs of the user's files.
            match requested {
                Some("wsl") => wsl(),
                Some("appcontainer") => app_container(),
                _ => wsl().or_else(app_container),
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        {
            None
        }
    }
}

#[cfg(target_os = "linux")]
fn find_bwrap() -> Option<PathBuf> {
    // Fixed system locations first: a `bwrap` earlier in PATH could be a shim.
    [
        "/usr/bin/bwrap",
        "/usr/local/bin/bwrap",
        "/run/current-system/sw/bin/bwrap",
    ]
    .into_iter()
    .map(PathBuf::from)
    .find(|path| path.is_file())
    .or_else(|| which::which("bwrap").ok())
}

/// Keep only roots that exist. Seatbelt needs them resolved; bubblewrap
/// keeps symlinks (merged `/usr`) so they can be recreated inside.
#[must_use]
pub fn existing_roots(candidates: Vec<PathBuf>, resolve: bool) -> Vec<PathBuf> {
    candidates
        .into_iter()
        .filter(|path| std::fs::symlink_metadata(path).is_ok())
        .map(|path| {
            if resolve {
                canonicalize_lossy(&path)
            } else {
                path
            }
        })
        .collect()
}

/// Environment keys never forwarded to the launcher: they would run code in
/// `bwrap`/`sandbox-exec` before the policy applies.
fn is_loader_env(key: &str) -> bool {
    key.starts_with("LD_") || key.starts_with("DYLD_")
}

/// Host directories the policy is built from.
#[derive(Debug, Clone)]
pub struct OsSandboxDirs {
    pub data_dir: PathBuf,
    pub config_dir: Option<PathBuf>,
    pub user_home: Option<PathBuf>,
}

impl OsSandboxDirs {
    /// The running Antre instance's directories.
    #[must_use]
    pub fn from_antre_config() -> Self {
        Self {
            data_dir: antre_config::data_dir(),
            config_dir: antre_config::config_dir(),
            user_home: antre_config::home_dir(),
        }
    }
}

/// A launcher invocation: `program args…` with `env` added to the base
/// environment, and `stdin` written to its standard input.
#[derive(Debug)]
pub(crate) struct Launcher {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub stdin: Option<Vec<u8>>,
}

/// OS-level sandbox backend.
pub struct OsSandbox {
    config: SandboxConfig,
    kind: OsSandboxKind,
    proxy_port: u16,
    dirs: OsSandboxDirs,
}

impl OsSandbox {
    #[must_use]
    pub fn new(config: SandboxConfig, kind: OsSandboxKind) -> Self {
        Self::with_dirs(config, kind, OsSandboxDirs::from_antre_config())
    }

    #[must_use]
    pub fn with_dirs(config: SandboxConfig, kind: OsSandboxKind, dirs: OsSandboxDirs) -> Self {
        Self {
            proxy_port: config.proxy_port,
            config,
            kind,
            dirs,
        }
    }

    /// Port of the egress proxy reachable in `trusted` network mode.
    #[must_use]
    pub fn with_proxy_port(mut self, port: u16) -> Self {
        self.proxy_port = port;
        self
    }

    #[must_use]
    pub fn kind(&self) -> &OsSandboxKind {
        &self.kind
    }

    fn requested_network(&self) -> OsNetworkAccess {
        OsNetworkAccess::from_policy(&self.config.network, self.proxy_port)
    }

    #[must_use]
    pub fn protection_summary(&self) -> String {
        self.kind.protection_summary(self.requested_network())
    }

    fn session_dir(&self, id: &SandboxId) -> PathBuf {
        self.dirs
            .data_dir
            .join("sandbox")
            .join("os")
            .join(sanitize_path_component(&id.key))
    }

    fn home_dir(&self, id: &SandboxId) -> PathBuf {
        let base = self.dirs.data_dir.join("sandbox").join("home");
        match self.config.home_persistence {
            HomePersistence::Off => self.session_dir(id).join("home"),
            HomePersistence::Session => base.join("session").join(sanitize_path_component(&id.key)),
            HomePersistence::Shared => match self.config.shared_home_dir.as_ref() {
                Some(path) if path.is_absolute() => path.clone(),
                Some(path) if !path.as_os_str().is_empty() => self.dirs.data_dir.join(path),
                _ => base.join("shared"),
            },
        }
    }

    fn resolve_extra(&self, paths: &[PathBuf]) -> Vec<PathBuf> {
        let data_dir = &self.dirs.data_dir;
        paths
            .iter()
            .map(|path| {
                let absolute = if path.is_absolute() {
                    path.clone()
                } else {
                    data_dir.join(path)
                };
                canonicalize_lossy(&absolute)
            })
            .collect()
    }

    fn system_roots(&self) -> Vec<PathBuf> {
        match self.kind {
            #[cfg(target_os = "macos")]
            OsSandboxKind::Seatbelt => existing_roots(macos_system_read_roots(), true),
            #[cfg(target_os = "linux")]
            OsSandboxKind::Bubblewrap { .. } => existing_roots(linux_system_read_roots(), false),
            // Added after translation, from the distribution's own probe.
            OsSandboxKind::Wsl(_) => Vec::new(),
            // System directories already grant `ALL APPLICATION PACKAGES`.
            OsSandboxKind::AppContainer { .. } => Vec::new(),
            #[allow(unreachable_patterns)]
            _ => Vec::new(),
        }
    }

    /// Create the per-session directories and build the policy for `id`.
    pub(crate) fn prepare_policy(&self, id: &SandboxId) -> Result<OsSandboxPolicy> {
        let home = self.home_dir(id);
        let tmp = self.session_dir(id).join("tmp");
        std::fs::create_dir_all(&home)?;
        std::fs::create_dir_all(&tmp)?;
        crate::sandbox::workspace_entries::create_writable_dirs(
            &self.dirs.data_dir,
            self.config.workspace_mount,
        )?;
        let data_dir = canonicalize_lossy(&self.dirs.data_dir);
        OsSandboxPolicy::build(&OsPolicyInputs {
            managed_files_dir: data_dir.join("files"),
            data_dir,
            config_dir: self.dirs.config_dir.as_deref().map(canonicalize_lossy),
            user_home: self.dirs.user_home.as_deref().map(canonicalize_lossy),
            home: canonicalize_lossy(&home),
            tmp: canonicalize_lossy(&tmp),
            workspace_mount: self.config.workspace_mount,
            managed_files_mount: self.config.managed_files_mount,
            network: self.kind.effective_network(self.requested_network()),
            system_read_roots: self.system_roots(),
            extra_read: self.resolve_extra(&self.config.os_read_paths),
            extra_write: self.resolve_extra(&self.config.os_write_paths),
        })
    }

    fn working_dir(policy: &OsSandboxPolicy, requested: Option<&Path>) -> PathBuf {
        requested
            .filter(|dir| dir.is_dir())
            .map(canonicalize_lossy)
            .filter(|dir| policy.allows_read(dir))
            .unwrap_or_else(|| policy.home.clone())
    }

    /// Build the launcher command for `command`. `proxy_socket` is the host
    /// socket of the running [`HostProxyBridge`](super::proxy_relay::HostProxyBridge),
    /// required for bubblewrap in proxy mode.
    /// `caller_env` only reaches the AppContainer launcher here; the other
    /// mechanisms take it through [`Self::command_env`].
    #[cfg_attr(not(target_os = "linux"), allow(unused_variables))]
    pub(crate) fn launcher(
        &self,
        policy: &OsSandboxPolicy,
        cwd: &Path,
        command: &str,
        proxy_socket: Option<&Path>,
        caller_env: &[(String, String)],
    ) -> Result<Launcher> {
        let wrapped = ulimit_wrapped_command(&self.config.resource_limits, command);
        let shell = vec!["/bin/sh".to_string(), "-c".to_string(), wrapped.clone()];
        match &self.kind {
            #[cfg(target_os = "macos")]
            OsSandboxKind::Seatbelt => Ok(Launcher {
                program: PathBuf::from(SANDBOX_EXEC_PATH),
                args: build_profile(policy).sandbox_exec_args(&shell),
                env: Vec::new(),
                stdin: None,
            }),
            #[cfg(target_os = "linux")]
            OsSandboxKind::Bubblewrap { bwrap, relay } => {
                use super::proxy_relay::RelayLaunch;

                let databases = scan_denied_suffixes(policy, 4);
                let launch = match (policy.network, relay, proxy_socket) {
                    (OsNetworkAccess::Proxy { port }, Some(relay), Some(host_socket)) => {
                        Some(RelayLaunch {
                            relay,
                            host_socket,
                            port,
                        })
                    },
                    (OsNetworkAccess::Proxy { .. }, ..) => {
                        return Err(Error::message(
                            "bubblewrap proxy mode needs the egress proxy relay",
                        ));
                    },
                    _ => None,
                };
                let Some(launch) = launch else {
                    return Ok(Launcher {
                        program: bwrap.clone(),
                        args: build_args(policy, &RealHostFs, &databases, None, cwd, &shell),
                        env: Vec::new(),
                        stdin: None,
                    });
                };
                let mut relay_command = vec![launch.relay.program.display().to_string()];
                relay_command.extend(launch.relay.args.iter().cloned());
                Ok(Launcher {
                    program: bwrap.clone(),
                    args: build_args(
                        policy,
                        &RealHostFs,
                        &databases,
                        Some(&launch),
                        cwd,
                        &relay_command,
                    ),
                    env: launch.env(&wrapped),
                    stdin: None,
                })
            },
            OsSandboxKind::Wsl(target) => {
                let found = target.translate_found(&scan_denied_suffixes(policy, 4));
                let linux = target.translate_policy(policy)?;
                let linux_cwd = target.translate(cwd)?;
                let bwrap_args =
                    build_args(&linux, &WslFs { target }, &found, None, &linux_cwd, &shell);
                Ok(Launcher {
                    program: target.wsl.clone(),
                    args: target.wsl_args(&wsl::base_env(&linux), bwrap_args),
                    env: Vec::new(),
                    stdin: None,
                })
            },
            OsSandboxKind::AppContainer { launcher } => {
                for dir in appcontainer::profile_dirs(policy) {
                    std::fs::create_dir_all(dir)?;
                }
                let spec = self.app_container_spec(policy, cwd, command, caller_env)?;
                Ok(Launcher {
                    program: launcher.clone(),
                    args: vec![appcontainer::LAUNCH_SUBCOMMAND.to_string()],
                    env: Vec::new(),
                    stdin: Some(serde_json::to_vec(&spec)?),
                })
            },
            #[allow(unreachable_patterns)]
            other => {
                let _ = (policy, shell, wrapped, caller_env);
                Err(Error::message(format!(
                    "{} sandbox is not supported on this platform",
                    other.backend_name()
                )))
            },
        }
    }
}

impl OsSandbox {
    /// What the AppContainer launcher needs to run `command`. The shell is
    /// the host's ([`HostShell::current`](antre_common::shell::HostShell)),
    /// resolved here because the sandboxed process cannot search `PATH`
    /// outside its grants.
    fn app_container_spec(
        &self,
        policy: &OsSandboxPolicy,
        cwd: &Path,
        command: &str,
        caller_env: &[(String, String)],
    ) -> Result<appcontainer::LaunchSpec> {
        let shell = antre_common::shell::HostShell::current();
        let program = which::which(shell.program())
            .map_err(|error| Error::message(format!("{} not found: {error}", shell.program())))?;
        let program = appcontainer::plain_path(&program);
        let (grants, denies) = appcontainer::access_plan(policy, &scan_denied_suffixes(policy, 4));
        let caller: Vec<(String, String)> = caller_env
            .iter()
            .filter(|(key, _)| !is_loader_env(key))
            .cloned()
            .collect();
        let cpus = std::thread::available_parallelism().map_or(1, std::num::NonZero::get);
        Ok(appcontainer::LaunchSpec {
            profile: appcontainer::profile_name(&self.dirs.data_dir),
            grants,
            denies,
            network: policy.network == OsNetworkAccess::Open,
            command_line: appcontainer::command_line(
                &program,
                shell.leading_args().iter().copied().chain(Some(command)),
            ),
            program,
            cwd: appcontainer::plain_path(cwd),
            env: appcontainer::child_env(policy, |key| std::env::var(key).ok(), &caller),
            limits: appcontainer::JobLimits::from_resource_limits(
                &self.config.resource_limits,
                cpus,
            ),
        })
    }

    /// Environment of the launcher process, which starts empty. Under WSL
    /// the sandbox environment is passed on the `bwrap` command line (see
    /// [`WslTarget::wsl_args`]); `wsl.exe` gets the few Windows variables it
    /// needs, and caller variables cross into Linux through `WSLENV`.
    fn command_env(
        &self,
        policy: &OsSandboxPolicy,
        caller: &[(String, String)],
        launcher: Vec<(String, String)>,
    ) -> Vec<(String, String)> {
        let caller = caller
            .iter()
            .filter(|(key, _)| !is_loader_env(key))
            .cloned();
        let mut env = match self.kind {
            OsSandboxKind::Seatbelt => policy.base_env(super::seatbelt::MACOS_SANDBOX_PATH),
            OsSandboxKind::Bubblewrap { .. } => policy.base_env(super::bwrap::LINUX_SANDBOX_PATH),
            // The command's environment travels in the launch spec.
            OsSandboxKind::AppContainer { .. } => {
                return std::env::var("SystemRoot")
                    .map(|value| vec![("SystemRoot".to_string(), value)])
                    .unwrap_or_default();
            },
            OsSandboxKind::Wsl(_) => wsl::WSL_HOST_ENV
                .iter()
                .filter_map(|key| {
                    std::env::var(key)
                        .ok()
                        .map(|value| ((*key).to_string(), value))
                })
                .collect(),
        };
        let caller: Vec<(String, String)> = caller.collect();
        if matches!(self.kind, OsSandboxKind::Wsl(_)) {
            env.push((
                "WSLENV".to_string(),
                wsl::wslenv(caller.iter().map(|(key, _)| key)),
            ));
        }
        env.extend(caller);
        env.extend(launcher);
        env
    }
}

#[async_trait]
impl Sandbox for OsSandbox {
    fn backend_name(&self) -> &'static str {
        self.kind.backend_name()
    }

    fn provides_fs_isolation(&self) -> bool {
        true
    }

    fn runs_on_host(&self) -> bool {
        true
    }

    fn exposes_managed_files(&self) -> bool {
        false
    }

    async fn workspace_dir_for(&self, id: &SandboxId) -> String {
        canonicalize_lossy(&self.home_dir(id)).display().to_string()
    }

    async fn ensure_ready(&self, id: &SandboxId, _image_override: Option<&str>) -> Result<()> {
        self.prepare_policy(id).map(|_| ())
    }

    async fn exec(&self, id: &SandboxId, command: &str, opts: &ExecOpts) -> Result<ExecResult> {
        let policy = self.prepare_policy(id)?;
        let cwd = Self::working_dir(&policy, opts.working_dir.as_deref());
        // Lives until the command exits: it carries the sandbox's proxy traffic.
        #[cfg(target_os = "linux")]
        let bridge = match (&self.kind, policy.network) {
            (OsSandboxKind::Bubblewrap { relay: Some(_), .. }, OsNetworkAccess::Proxy { port }) => {
                Some(super::proxy_relay::HostProxyBridge::start(port)?)
            },
            _ => None,
        };
        #[cfg(target_os = "linux")]
        let proxy_socket = bridge.as_ref().map(|bridge| bridge.socket_path());
        #[cfg(not(target_os = "linux"))]
        let proxy_socket: Option<PathBuf> = None;
        let Launcher {
            program,
            args,
            env,
            stdin,
        } = self.launcher(&policy, &cwd, command, proxy_socket.as_deref(), &opts.env)?;

        let mut cmd = tokio::process::Command::new(&program);
        cmd.args(&args)
            .env_clear()
            .current_dir(&cwd)
            .stdin(if stdin.is_some() {
                std::process::Stdio::piped()
            } else {
                std::process::Stdio::null()
            })
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        for (key, value) in self.command_env(&policy, &opts.env, env) {
            cmd.env(key, value);
        }

        debug!(
            backend = self.backend_name(),
            sandbox_id = %id,
            cwd = %cwd.display(),
            "os sandbox exec"
        );
        let mut child = cmd.spawn().map_err(|error| {
            Error::message(format!(
                "{} sandbox failed to start {}: {error}",
                self.backend_name(),
                program.display()
            ))
        })?;
        if let (Some(input), Some(mut pipe)) = (stdin, child.stdin.take()) {
            use tokio::io::AsyncWriteExt;
            // The launcher reads all of it before starting the command;
            // dropping the pipe closes it.
            pipe.write_all(&input).await?;
        }
        match tokio::time::timeout(opts.timeout, child.wait_with_output()).await {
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
            Ok(Err(error)) => Err(Error::message(format!(
                "{} sandbox exec failed: {error}",
                self.backend_name()
            ))),
            Err(_) => Err(Error::message(format!(
                "{} sandbox exec timed out after {}s",
                self.backend_name(),
                opts.timeout.as_secs()
            ))),
        }
    }

    async fn cleanup(&self, id: &SandboxId) -> Result<()> {
        let dir = self.session_dir(id);
        match tokio::fs::remove_dir_all(&dir).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn bubblewrap() -> OsSandboxKind {
        OsSandboxKind::Bubblewrap {
            bwrap: PathBuf::from("/usr/bin/bwrap"),
            relay: None,
        }
    }

    fn bubblewrap_with_relay() -> OsSandboxKind {
        OsSandboxKind::Bubblewrap {
            bwrap: PathBuf::from("/usr/bin/bwrap"),
            relay: Some(RelayProgram {
                program: PathBuf::from("/usr/bin/antre"),
                args: vec![super::super::proxy_relay::RELAY_SUBCOMMAND.into()],
            }),
        }
    }

    #[test]
    fn os_sandbox_routes_through_the_configured_proxy_port() {
        let config = SandboxConfig {
            network: antre_network_filter::NetworkPolicy::Trusted,
            proxy_port: 45678,
            ..Default::default()
        };
        let dirs = OsSandboxDirs {
            data_dir: PathBuf::from("/tmp/antre-data"),
            config_dir: None,
            user_home: None,
        };
        let sandbox = OsSandbox::with_dirs(config, OsSandboxKind::Seatbelt, dirs);
        assert_eq!(sandbox.requested_network(), OsNetworkAccess::Proxy {
            port: 45678
        });
    }

    #[test]
    fn backend_names() {
        assert_eq!(OsSandboxKind::Seatbelt.backend_name(), "seatbelt");
        assert_eq!(bubblewrap().backend_name(), "bubblewrap");
    }

    #[test]
    fn bubblewrap_proxy_goes_through_the_relay() {
        let proxy = OsNetworkAccess::Proxy { port: 18791 };
        assert_eq!(bubblewrap_with_relay().effective_network(proxy), proxy);
        assert!(
            bubblewrap_with_relay()
                .protection_summary(proxy)
                .contains("only through the egress proxy, relayed to 127.0.0.1:18791")
        );
    }

    #[test]
    fn bubblewrap_proxy_without_relay_fails_closed() {
        let proxy = OsNetworkAccess::Proxy { port: 18791 };
        assert_eq!(
            bubblewrap().effective_network(proxy),
            OsNetworkAccess::Blocked
        );
        assert_eq!(OsSandboxKind::Seatbelt.effective_network(proxy), proxy);
        assert_eq!(
            bubblewrap().effective_network(OsNetworkAccess::Open),
            OsNetworkAccess::Open
        );
    }

    #[test]
    fn protection_summary_names_network_mode() {
        let proxy = OsNetworkAccess::Proxy { port: 18791 };
        assert!(
            OsSandboxKind::Seatbelt
                .protection_summary(proxy)
                .contains("egress proxy on 127.0.0.1:18791")
        );
        assert!(
            bubblewrap()
                .protection_summary(proxy)
                .contains("network blocked (no proxy relay")
        );
        assert!(
            OsSandboxKind::Seatbelt
                .protection_summary(OsNetworkAccess::Blocked)
                .ends_with("network blocked")
        );
    }

    #[test]
    fn loader_env_is_filtered() {
        assert!(is_loader_env("LD_PRELOAD"));
        assert!(is_loader_env("DYLD_INSERT_LIBRARIES"));
        assert!(!is_loader_env("OPENAI_API_KEY"));
    }

    #[test]
    fn existing_roots_drops_missing() {
        let dir = tempfile::tempdir().unwrap();
        let roots = existing_roots(
            vec![dir.path().to_path_buf(), dir.path().join("missing")],
            true,
        );
        assert_eq!(roots, vec![std::fs::canonicalize(dir.path()).unwrap()]);
    }

    #[test]
    fn working_dir_falls_back_to_home() {
        let dir = tempfile::tempdir().unwrap();
        let base = std::fs::canonicalize(dir.path()).unwrap();
        let policy = OsSandboxPolicy::build(&OsPolicyInputs {
            data_dir: base.join("data"),
            config_dir: None,
            user_home: None,
            home: base.join("data/home"),
            tmp: base.join("data/tmp"),
            workspace_mount: crate::sandbox::types::WorkspaceMount::Ro,
            managed_files_dir: base.join("data/files"),
            managed_files_mount: crate::sandbox::types::ManagedFilesMount::Ro,
            network: OsNetworkAccess::Blocked,
            system_read_roots: Vec::new(),
            extra_read: Vec::new(),
            extra_write: Vec::new(),
        })
        .unwrap();
        std::fs::create_dir_all(base.join("data/notes")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        assert_eq!(
            OsSandbox::working_dir(&policy, Some(&base.join("data/notes"))),
            base.join("data/notes")
        );
        assert_eq!(
            OsSandbox::working_dir(&policy, Some(&base.join("outside"))),
            base.join("data/home")
        );
        assert_eq!(
            OsSandbox::working_dir(&policy, Some(Path::new("/home/sandbox/nope"))),
            base.join("data/home")
        );
        assert_eq!(
            OsSandbox::working_dir(&policy, None),
            base.join("data/home")
        );
    }
}
