//! WSL 2 backend for Windows: the Linux bubblewrap sandbox, run inside a
//! WSL 2 distribution through `wsl.exe`.
//!
//! The policy is built from Windows paths like on the other platforms, then
//! translated to the distribution's view of the drives (`C:\x` becomes
//! `/mnt/c/x`), and the distribution's own system roots are added read-only.
//! WSL 1 has no user namespaces, so the detection probe fails there and the
//! router falls back to restricted-host.

use std::path::{Path, PathBuf};

use {
    super::{
        bwrap::{HostEntry, HostFs, LINUX_SANDBOX_PATH, RealHostFs, linux_system_read_roots},
        policy::{OsNetworkAccess, OsSandboxPolicy},
    },
    crate::error::{Error, Result},
};

/// Fixed bubblewrap locations probed inside the distribution. `PATH` is not
/// searched: a `bwrap` earlier in it could be a shim.
const BWRAP_CANDIDATES: [&str; 2] = ["/usr/bin/bwrap", "/usr/local/bin/bwrap"];

/// Mount root used when `wslpath` is missing (the WSL default).
const DEFAULT_MOUNT_ROOT: &str = "/mnt/";

/// Variables WSL adds to every Linux process. They are removed inside the
/// sandbox: `WSL_INTEROP` names the socket that starts Windows programs, and
/// the display variables point at host services.
const WSL_ENV_UNSET: [&str; 9] = [
    "WSLENV",
    "WSL_INTEROP",
    "WSL_DISTRO_NAME",
    "WSL2_GUI_APPS_ENABLED",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "PULSE_SERVER",
    "XDG_RUNTIME_DIR",
    "NAME",
];

/// Windows variables `wsl.exe` itself needs. They reach `wsl.exe` only: none
/// is listed in `WSLENV`, so none crosses into Linux.
pub const WSL_HOST_ENV: [&str; 4] = ["SystemRoot", "windir", "SystemDrive", "LOCALAPPDATA"];

/// A WSL 2 distribution where bubblewrap works, found by [`probe`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WslTarget {
    /// `wsl.exe` on the host.
    pub wsl: PathBuf,
    /// Distribution name; empty means the default distribution.
    pub distro: String,
    /// `bwrap` inside the distribution.
    pub bwrap: String,
    /// Where drives are mounted, with a trailing slash (`/mnt/`).
    pub mount_root: String,
    /// The distribution's system roots and how each exists there.
    pub roots: Vec<(PathBuf, HostEntry)>,
}

/// Shell script run inside the distribution to detect a usable sandbox.
/// Prints `key=value` lines that [`parse_probe`] reads.
#[must_use]
pub fn probe_script() -> String {
    let candidates = BWRAP_CANDIDATES.join(" ");
    let roots = linux_system_read_roots()
        .iter()
        .map(|root| root.display().to_string())
        .collect::<Vec<_>>()
        .join(" ");
    format!(
        r#"printf 'distro=%s\n' "${{WSL_DISTRO_NAME:-}}"
printf 'mount=%s\n' "$(wslpath -u 'C:\' 2>/dev/null)"
for b in {candidates}; do
  if [ -x "$b" ]; then
    printf 'bwrap=%s\n' "$b"
    "$b" --ro-bind / / --proc /proc --dev /dev --unshare-user --unshare-pid --unshare-net --die-with-parent -- true >/dev/null 2>&1 && printf 'bwrap_ok=1\n'
    break
  fi
done
for p in {roots}; do
  if [ -L "$p" ]; then printf 'root=%s symlink %s\n' "$p" "$(readlink "$p")"
  elif [ -d "$p" ]; then printf 'root=%s dir\n' "$p"
  elif [ -e "$p" ]; then printf 'root=%s file\n' "$p"
  fi
done
"#
    )
}

/// Read the output of [`probe_script`]. `None` unless bubblewrap was found
/// and could create its namespaces.
#[must_use]
pub fn parse_probe(wsl: PathBuf, output: &str) -> Option<WslTarget> {
    let mut distro = String::new();
    let mut bwrap = None;
    let mut bwrap_ok = false;
    let mut mount_root = DEFAULT_MOUNT_ROOT.to_string();
    let mut roots = Vec::new();
    for line in output.lines().map(str::trim_end) {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        match key {
            "distro" => distro = value.to_string(),
            "bwrap" => bwrap = Some(value.to_string()),
            "bwrap_ok" => bwrap_ok = value == "1",
            "mount" => {
                if let Some(root) = mount_root_from_drive_c(value) {
                    mount_root = root;
                }
            },
            "root" => roots.extend(parse_root(value)),
            _ => {},
        }
    }
    let bwrap = bwrap.filter(|_| bwrap_ok)?;
    Some(WslTarget {
        wsl,
        distro,
        bwrap,
        mount_root,
        roots,
    })
}

/// `/mnt/c/` (what `wslpath -u 'C:\'` prints) to `/mnt/`.
fn mount_root_from_drive_c(path: &str) -> Option<String> {
    let trimmed = path.trim_end_matches('/');
    let root = trimmed.strip_suffix("/c")?;
    root.starts_with('/')
        .then(|| format!("{root}/"))
        .or_else(|| root.is_empty().then(|| "/".to_string()))
}

fn parse_root(value: &str) -> Option<(PathBuf, HostEntry)> {
    let mut parts = value.splitn(3, ' ');
    let path = PathBuf::from(parts.next()?);
    let entry = match (parts.next()?, parts.next()) {
        ("dir", None) => HostEntry::Dir,
        ("file", None) => HostEntry::File,
        ("symlink", Some(target)) if !target.is_empty() => HostEntry::Symlink(target.into()),
        _ => return None,
    };
    Some((path, entry))
}

/// `C:\Users\u` (or `\\?\C:\Users\u`) as the distribution sees it under
/// `mount_root`. `None` for paths WSL does not mount: UNC shares, device
/// paths, relative paths.
#[must_use]
pub fn to_wsl_path(host: &Path, mount_root: &str) -> Option<PathBuf> {
    let text = host.to_str()?;
    let text = text.strip_prefix(r"\\?\").unwrap_or(text);
    let mut chars = text.chars();
    let drive = chars.next().filter(char::is_ascii_alphabetic)?;
    if chars.next() != Some(':') {
        return None;
    }
    let rest = chars.as_str();
    if !(rest.is_empty() || rest.starts_with(['\\', '/'])) {
        return None;
    }
    let rest = rest.replace('\\', "/");
    let rest = rest.trim_end_matches('/');
    Some(PathBuf::from(format!(
        "{mount_root}{}{rest}",
        drive.to_ascii_lowercase()
    )))
}

/// Inverse of [`to_wsl_path`]: `/mnt/c/Users/u` to `C:\Users\u`. `None` for
/// paths that only exist inside the distribution.
#[must_use]
pub fn to_host_path(linux: &Path, mount_root: &str) -> Option<PathBuf> {
    let rest = linux.to_str()?.strip_prefix(mount_root)?;
    let mut chars = rest.chars();
    let drive = chars.next().filter(char::is_ascii_alphabetic)?;
    let tail = chars.as_str();
    if !(tail.is_empty() || tail.starts_with('/')) {
        return None;
    }
    let tail = tail.trim_start_matches('/').replace('/', "\\");
    Some(PathBuf::from(format!(
        "{}:\\{tail}",
        drive.to_ascii_uppercase()
    )))
}

impl WslTarget {
    /// `path` as the distribution sees it, or an error when WSL does not mount it.
    pub fn translate(&self, path: &Path) -> Result<PathBuf> {
        to_wsl_path(path, &self.mount_root).ok_or_else(|| {
            Error::message(format!(
                "wsl sandbox: '{}' is not on a drive WSL mounts",
                path.display()
            ))
        })
    }

    fn translate_all(&self, paths: &[PathBuf]) -> Result<Vec<PathBuf>> {
        paths.iter().map(|path| self.translate(path)).collect()
    }

    /// The Windows-path `policy` as the distribution sees it, with the
    /// distribution's system roots added read-only. Fails closed when a path
    /// cannot be expressed inside WSL.
    pub fn translate_policy(&self, policy: &OsSandboxPolicy) -> Result<OsSandboxPolicy> {
        let mut read_only: Vec<PathBuf> = self.roots.iter().map(|(root, _)| root.clone()).collect();
        read_only.extend(self.translate_all(&policy.read_only)?);
        Ok(OsSandboxPolicy {
            read_only,
            read_write: self.translate_all(&policy.read_write)?,
            denied: self.translate_all(&policy.denied)?,
            masked: self.translate_all(&policy.masked)?,
            denied_suffix_roots: self.translate_all(&policy.denied_suffix_roots)?,
            denied_suffixes: policy.denied_suffixes.clone(),
            home: self.translate(&policy.home)?,
            tmp: self.translate(&policy.tmp)?,
            network: policy.network,
        })
    }

    /// Translate host paths found by a denied-suffix scan, dropping those
    /// WSL cannot reach (they are not visible inside either).
    #[must_use]
    pub fn translate_found(&self, paths: &[PathBuf]) -> Vec<PathBuf> {
        paths
            .iter()
            .filter_map(|path| to_wsl_path(path, &self.mount_root))
            .collect()
    }

    /// `wsl.exe` arguments that run `bwrap bwrap_args…` in the distribution.
    ///
    /// The sandbox environment is set with `--setenv` (paths and proxy
    /// settings only, nothing secret); caller variables cross through
    /// `WSLENV` so their values never appear on a command line.
    #[must_use]
    pub fn wsl_args(&self, base_env: &[(String, String)], bwrap_args: Vec<String>) -> Vec<String> {
        let mut args = Vec::new();
        if !self.distro.is_empty() {
            args.extend(["--distribution".to_string(), self.distro.clone()]);
        }
        args.extend(["--cd", "/", "--exec"].map(String::from));
        args.push(self.bwrap.clone());
        for key in WSL_ENV_UNSET {
            args.extend(["--unsetenv".to_string(), key.to_string()]);
        }
        for (key, value) in base_env {
            args.extend(["--setenv".to_string(), key.clone(), value.clone()]);
        }
        args.extend(bwrap_args);
        args
    }
}

/// `WSLENV` value forwarding `keys` unchanged (no path translation flags:
/// paths are translated before they get here).
#[must_use]
pub fn wslenv(keys: impl IntoIterator<Item = impl AsRef<str>>) -> String {
    keys.into_iter()
        .map(|key| key.as_ref().to_string())
        .filter(|key| is_forwardable_key(key))
        .collect::<Vec<_>>()
        .join(":")
}

/// `WSLENV` separates entries with `:` and flags with `/`.
fn is_forwardable_key(key: &str) -> bool {
    !key.is_empty() && !key.contains([':', '/', '=']) && !key.eq_ignore_ascii_case("WSLENV")
}

/// The sandbox environment for WSL: [`OsSandboxPolicy::base_env`] with the
/// Linux `PATH`.
#[must_use]
pub fn base_env(policy: &OsSandboxPolicy) -> Vec<(String, String)> {
    policy.base_env(LINUX_SANDBOX_PATH)
}

/// [`HostFs`] for a translated policy: drive paths are checked on the
/// Windows side, the distribution's own paths come from the probe.
pub struct WslFs<'a> {
    pub target: &'a WslTarget,
}

impl HostFs for WslFs<'_> {
    fn entry(&self, path: &Path) -> HostEntry {
        if let Some(host) = to_host_path(path, &self.target.mount_root) {
            // A Windows symlink target is a Windows path, meaningless inside
            // Linux; such entries are left out rather than recreated.
            return match RealHostFs.entry(&host) {
                HostEntry::Symlink(_) => HostEntry::Missing,
                other => other,
            };
        }
        self.target
            .roots
            .iter()
            .find(|(root, _)| root == path)
            .map(|(_, entry)| entry.clone())
            .unwrap_or(HostEntry::Missing)
    }
}

/// Network access a WSL sandbox can enforce. The egress proxy listens on
/// the Windows loopback, out of reach of the sandbox's network namespace,
/// and the relay is a Windows binary, so proxy mode fails closed.
#[must_use]
pub fn effective_network(requested: OsNetworkAccess) -> OsNetworkAccess {
    match requested {
        OsNetworkAccess::Proxy { .. } => OsNetworkAccess::Blocked,
        other => other,
    }
}

/// Find a WSL 2 distribution where bubblewrap works.
#[cfg(windows)]
#[must_use]
pub fn probe() -> Option<WslTarget> {
    use tracing::debug;

    let wsl = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32").join("wsl.exe"))
        .filter(|path| path.is_file())
        .or_else(|| which::which("wsl.exe").ok());
    let Some(wsl) = wsl else {
        debug!("wsl sandbox unavailable: wsl.exe not found");
        return None;
    };
    let output = std::process::Command::new(&wsl)
        .args(["--cd", "/", "--exec", "/bin/sh", "-c"])
        .arg(probe_script())
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    let output = match output {
        Ok(output) if output.status.success() => output,
        Ok(output) => {
            debug!(status = ?output.status.code(), "wsl sandbox unavailable: no working distribution");
            return None;
        },
        Err(error) => {
            debug!(%error, "wsl sandbox unavailable: wsl.exe failed to start");
            return None;
        },
    };
    let target = parse_probe(wsl, &String::from_utf8_lossy(&output.stdout));
    if target.is_none() {
        debug!(
            "wsl sandbox unavailable: bubblewrap missing or not working in the default \
             distribution (WSL 1, or `apt install bubblewrap` needed)"
        );
    }
    target
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::sandbox::os::bwrap::build_args};

    fn target() -> WslTarget {
        WslTarget {
            wsl: PathBuf::from(r"C:\Windows\System32\wsl.exe"),
            distro: "Ubuntu".into(),
            bwrap: "/usr/bin/bwrap".into(),
            mount_root: "/mnt/".into(),
            roots: vec![
                (PathBuf::from("/usr"), HostEntry::Dir),
                (PathBuf::from("/bin"), HostEntry::Symlink("usr/bin".into())),
                (PathBuf::from("/etc"), HostEntry::Dir),
            ],
        }
    }

    #[test]
    fn drive_paths_map_under_the_mount_root() {
        let cases = [
            (r"C:\Users\u\.antre", "/mnt/c/Users/u/.antre"),
            (r"\\?\D:\work\repo\", "/mnt/d/work/repo"),
            ("e:/data", "/mnt/e/data"),
            (r"C:\", "/mnt/c"),
        ];
        for (host, linux) in cases {
            assert_eq!(
                to_wsl_path(Path::new(host), "/mnt/"),
                Some(PathBuf::from(linux)),
                "{host}"
            );
        }
        assert_eq!(
            to_wsl_path(Path::new(r"C:\x"), "/"),
            Some(PathBuf::from("/c/x"))
        );
    }

    #[test]
    fn unmounted_paths_are_refused() {
        for host in [
            r"\\server\share\x",
            r"\\?\UNC\server\share",
            r"\\.\pipe\x",
            "relative",
            "C:relative",
            "/usr",
        ] {
            assert_eq!(to_wsl_path(Path::new(host), "/mnt/"), None, "{host}");
        }
    }

    #[test]
    fn host_paths_round_trip() {
        assert_eq!(
            to_host_path(Path::new("/mnt/c/Users/u"), "/mnt/"),
            Some(PathBuf::from(r"C:\Users\u"))
        );
        assert_eq!(
            to_host_path(Path::new("/mnt/d"), "/mnt/"),
            Some(PathBuf::from(r"D:\"))
        );
        assert_eq!(to_host_path(Path::new("/usr/bin"), "/mnt/"), None);
        assert_eq!(to_host_path(Path::new("/mnt/wsl/x"), "/mnt/"), None);
    }

    #[test]
    fn probe_output_is_parsed() {
        let output = "distro=Ubuntu\nmount=/mnt/c/\nbwrap=/usr/bin/bwrap\nbwrap_ok=1\n\
                      root=/usr dir\nroot=/bin symlink usr/bin\nroot=/etc/hosts file\nroot=bad\n";
        let target = parse_probe(PathBuf::from("wsl.exe"), output).unwrap();
        assert_eq!(target.distro, "Ubuntu");
        assert_eq!(target.bwrap, "/usr/bin/bwrap");
        assert_eq!(target.mount_root, "/mnt/");
        assert_eq!(target.roots, vec![
            (PathBuf::from("/usr"), HostEntry::Dir),
            (PathBuf::from("/bin"), HostEntry::Symlink("usr/bin".into())),
            (PathBuf::from("/etc/hosts"), HostEntry::File),
        ]);
    }

    #[test]
    fn custom_mount_root_is_detected() {
        let output = "mount=/c/\nbwrap=/usr/bin/bwrap\nbwrap_ok=1\n";
        let target = parse_probe(PathBuf::from("wsl.exe"), output).unwrap();
        assert_eq!(target.mount_root, "/");
        let output = "mount=/drives/c/\nbwrap=/usr/bin/bwrap\nbwrap_ok=1\n";
        let target = parse_probe(PathBuf::from("wsl.exe"), output).unwrap();
        assert_eq!(target.mount_root, "/drives/");
        let output = "mount=\nbwrap=/usr/bin/bwrap\nbwrap_ok=1\n";
        let target = parse_probe(PathBuf::from("wsl.exe"), output).unwrap();
        assert_eq!(target.mount_root, "/mnt/");
    }

    #[test]
    fn probe_without_working_bwrap_finds_nothing() {
        assert_eq!(
            parse_probe(PathBuf::from("wsl.exe"), "distro=Ubuntu\n"),
            None
        );
        assert_eq!(
            parse_probe(
                PathBuf::from("wsl.exe"),
                "distro=Ubuntu\nbwrap=/usr/bin/bwrap\n"
            ),
            None
        );
    }

    #[test]
    fn probe_script_checks_every_system_root() {
        let script = probe_script();
        for root in linux_system_read_roots() {
            assert!(script.contains(&root.display().to_string()));
        }
        assert!(script.contains("--unshare-user"));
        assert!(script.contains(r"wslpath -u 'C:\'"));
    }

    fn windows_policy(network: OsNetworkAccess) -> OsSandboxPolicy {
        OsSandboxPolicy {
            read_only: vec![PathBuf::from(r"C:\Users\u\.antre\notes")],
            read_write: vec![
                PathBuf::from(r"C:\Users\u\.antre\sandbox\home\shared"),
                PathBuf::from(r"C:\Users\u\.antre\sandbox\os\s1\tmp"),
            ],
            denied: vec![PathBuf::from(r"C:\Users\u\.ssh")],
            masked: Vec::new(),
            denied_suffix_roots: vec![PathBuf::from(r"C:\Users\u\.antre")],
            denied_suffixes: vec![".db".into()],
            home: PathBuf::from(r"C:\Users\u\.antre\sandbox\home\shared"),
            tmp: PathBuf::from(r"C:\Users\u\.antre\sandbox\os\s1\tmp"),
            network,
        }
    }

    #[test]
    fn policy_is_translated_with_distribution_roots() {
        let policy = target()
            .translate_policy(&windows_policy(OsNetworkAccess::Blocked))
            .unwrap();
        assert_eq!(policy.read_only, vec![
            PathBuf::from("/usr"),
            PathBuf::from("/bin"),
            PathBuf::from("/etc"),
            PathBuf::from("/mnt/c/Users/u/.antre/notes"),
        ]);
        assert_eq!(
            policy.home,
            PathBuf::from("/mnt/c/Users/u/.antre/sandbox/home/shared")
        );
        assert_eq!(policy.denied, vec![PathBuf::from("/mnt/c/Users/u/.ssh")]);
        assert_eq!(policy.denied_suffix_roots, vec![PathBuf::from(
            "/mnt/c/Users/u/.antre"
        )]);
        assert!(policy.allows_write(Path::new("/mnt/c/Users/u/.antre/sandbox/home/shared/x")));
        assert!(!policy.allows_read(Path::new("/mnt/c/Users/u/.ssh/id_ed25519")));
    }

    #[test]
    fn untranslatable_policy_fails_closed() {
        let mut policy = windows_policy(OsNetworkAccess::Blocked);
        policy.read_write.push(PathBuf::from(r"\\server\share"));
        assert!(target().translate_policy(&policy).is_err());
    }

    #[test]
    fn wsl_args_run_bwrap_with_a_clean_environment() {
        let target = target();
        let policy = target
            .translate_policy(&windows_policy(OsNetworkAccess::Blocked))
            .unwrap();
        let env = base_env(&policy);
        let args = target.wsl_args(&env, vec!["--".into(), "true".into()]);
        assert_eq!(&args[..6], [
            "--distribution",
            "Ubuntu",
            "--cd",
            "/",
            "--exec",
            "/usr/bin/bwrap"
        ]);
        let joined = args.join(" ");
        assert!(joined.contains("--unsetenv WSL_INTEROP"));
        assert!(joined.contains(&format!("--setenv PATH {LINUX_SANDBOX_PATH}")));
        assert!(joined.contains("--setenv HOME /mnt/c/Users/u/.antre/sandbox/home/shared"));
        assert!(joined.ends_with("-- true"));
    }

    #[test]
    fn default_distribution_is_not_named() {
        let target = WslTarget {
            distro: String::new(),
            ..target()
        };
        let args = target.wsl_args(&[], Vec::new());
        assert_eq!(args[0], "--cd");
    }

    #[test]
    fn wslenv_lists_safe_keys_only() {
        assert_eq!(
            wslenv(["API_KEY", "bad:key", "a/p", "WSLENV", "", "TOKEN"]),
            "API_KEY:TOKEN"
        );
    }

    #[test]
    fn proxy_mode_fails_closed() {
        assert_eq!(
            effective_network(OsNetworkAccess::Proxy { port: 1 }),
            OsNetworkAccess::Blocked
        );
        assert_eq!(
            effective_network(OsNetworkAccess::Open),
            OsNetworkAccess::Open
        );
    }

    #[test]
    fn wsl_fs_uses_probed_roots_and_host_drives() {
        let target = target();
        let fs = WslFs { target: &target };
        assert_eq!(fs.entry(Path::new("/usr")), HostEntry::Dir);
        assert_eq!(
            fs.entry(Path::new("/bin")),
            HostEntry::Symlink("usr/bin".into())
        );
        assert_eq!(fs.entry(Path::new("/opt")), HostEntry::Missing);
        assert_eq!(
            fs.entry(Path::new("/mnt/q/surely/missing")),
            HostEntry::Missing
        );
    }

    #[test]
    fn translated_policy_drives_bwrap_arguments() {
        let target = target();
        let policy = target
            .translate_policy(&windows_policy(OsNetworkAccess::Blocked))
            .unwrap();
        let args = build_args(
            &policy,
            &WslFs { target: &target },
            &[],
            None,
            Path::new("/mnt/c/Users/u/.antre/sandbox/home/shared"),
            &["/bin/sh".into(), "-c".into(), "true".into()],
        );
        let joined = args.join(" ");
        assert!(joined.contains("--ro-bind /usr /usr"));
        assert!(joined.contains("--symlink usr/bin /bin"));
        assert!(joined.contains("--unshare-net"));
        assert!(joined.contains("--chdir /mnt/c/Users/u/.antre/sandbox/home/shared"));
    }
}
