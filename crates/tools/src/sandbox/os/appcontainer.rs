//! Windows AppContainer + Job Object sandbox.
//!
//! The command runs as a low-box process: an AppContainer token can only
//! open files whose ACL names its AppContainer SID, one of its capability
//! SIDs, or `ALL APPLICATION PACKAGES` (system directories). The policy is
//! expressed as ACEs:
//!
//! - each allowed root gets an inheritable allow ACE for a capability SID
//!   derived from the root and its access (`antre.sandbox.r.<hash>` /
//!   `.w.<hash>`); the process carries only the capabilities of its own
//!   policy, so another session's home stays closed and a root dropped from
//!   the config stops being reachable even though its ACE remains;
//! - denied paths inside an allowed root get a deny ACE for the profile's
//!   AppContainer SID, which every sandboxed process carries.
//!
//! A Job Object holds the process tree: closing it (the launcher exits or is
//! killed on timeout) kills every descendant, and it carries the memory,
//! process count and CPU limits.
//!
//! The Antre binary is the launcher (started with [`LAUNCH_SUBCOMMAND`]): it
//! reads a [`LaunchSpec`] as JSON on stdin, so caller variables never appear
//! in an environment block or on a command line outside the sandbox. The
//! Win32 side lives in `appcontainer_win`.

use std::{
    collections::BTreeMap,
    ffi::OsString,
    io::Read,
    path::{Path, PathBuf},
};

use {
    serde::{Deserialize, Serialize},
    sha2::{Digest, Sha256},
};

use {
    super::policy::{OsNetworkAccess, OsSandboxPolicy},
    crate::sandbox::{platform::parse_memory_limit, types::ResourceLimits},
};

/// First argument that makes the Antre binary run as the AppContainer
/// launcher.
pub const LAUNCH_SUBCOMMAND: &str = "__sandbox-appcontainer-launch";

/// Exit code of the launcher when it could not start the command.
pub const LAUNCH_FAILED: i32 = 126;

/// Host variables copied into the sandboxed environment. Profile
/// directories (`USERPROFILE`, `APPDATA`, `TEMP`, ...) are replaced by the
/// sandbox's own.
const HOST_ENV: &[&str] = &[
    "ComSpec",
    "CommonProgramFiles",
    "CommonProgramFiles(x86)",
    "CommonProgramW6432",
    "NUMBER_OF_PROCESSORS",
    "OS",
    "PATH",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
    "PROCESSOR_IDENTIFIER",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "SystemDrive",
    "SystemRoot",
    "windir",
];

/// Access an allow ACE grants.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrantAccess {
    /// Read and execute.
    Read,
    /// Read, execute, write and delete.
    Write,
}

/// Access a deny ACE removes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DenyAccess {
    All,
    Write,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathGrant {
    pub path: PathBuf,
    pub access: GrantAccess,
    /// Capability name the allow ACE is written for.
    pub capability: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathDeny {
    pub path: PathBuf,
    pub access: DenyAccess,
}

/// Job Object limits.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct JobLimits {
    pub memory_bytes: Option<u64>,
    pub max_processes: Option<u32>,
    /// Hard CPU cap in 1/100 of a percent of the whole machine (1..=10000).
    pub cpu_rate: Option<u32>,
}

impl JobLimits {
    #[must_use]
    pub fn from_resource_limits(limits: &ResourceLimits, cpus: usize) -> Self {
        let cpu_rate = limits.cpu_quota.filter(|quota| *quota > 0.0).map(|quota| {
            let share = quota / cpus.max(1) as f64;
            // Saturating float-to-int cast, clamped to the documented range.
            ((share * 10_000.0).round() as u32).clamp(1, 10_000)
        });
        Self {
            memory_bytes: limits.memory_limit.as_deref().and_then(parse_memory_limit),
            max_processes: limits.pids_max.filter(|max| *max > 0),
            cpu_rate,
        }
    }
}

/// Everything the launcher needs, sent as JSON on its stdin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchSpec {
    /// AppContainer profile name.
    pub profile: String,
    pub grants: Vec<PathGrant>,
    pub denies: Vec<PathDeny>,
    /// Grant the client and server network capabilities.
    pub network: bool,
    /// Absolute path of the program to start.
    pub program: PathBuf,
    /// Full command line, program included, already quoted.
    pub command_line: String,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub limits: JobLimits,
}

/// The proxy listens on the host loopback, which an AppContainer cannot
/// reach without an administrator-granted exemption: proxy mode fails closed.
#[must_use]
pub fn effective_network(requested: OsNetworkAccess) -> OsNetworkAccess {
    match requested {
        OsNetworkAccess::Open => OsNetworkAccess::Open,
        OsNetworkAccess::Proxy { .. } | OsNetworkAccess::Blocked => OsNetworkAccess::Blocked,
    }
}

/// `C:\x` for `\\?\C:\x`: the form shells and `CreateProcess` accept as a
/// working directory. Other paths are returned unchanged.
#[must_use]
pub fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

fn short_hash(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    hex::encode(&digest[..8])
}

/// Paths compare case-insensitively on Windows: hash one spelling.
fn path_key(path: &Path) -> String {
    plain_path(path).to_string_lossy().to_lowercase()
}

/// Profile name for the instance whose data lives in `data_dir`. Stable
/// across runs, at most 64 characters.
#[must_use]
pub fn profile_name(data_dir: &Path) -> String {
    format!("antre.sandbox.{}", short_hash(&path_key(data_dir)))
}

#[must_use]
pub fn capability_name(access: GrantAccess, path: &Path) -> String {
    let letter = match access {
        GrantAccess::Read => 'r',
        GrantAccess::Write => 'w',
    };
    format!("antre.sandbox.{letter}.{}", short_hash(&path_key(path)))
}

/// ACEs for `policy`. `found_denied` are the existing secret files found
/// under the data directory (see `bwrap::scan_denied_suffixes`). Denies
/// outside every allowed root are dropped: nothing grants access there.
#[must_use]
pub fn access_plan(
    policy: &OsSandboxPolicy,
    found_denied: &[PathBuf],
) -> (Vec<PathGrant>, Vec<PathDeny>) {
    let grant = |path: &PathBuf, access| PathGrant {
        path: path.clone(),
        access,
        capability: capability_name(access, path),
    };
    let grants: Vec<PathGrant> = policy
        .read_only
        .iter()
        .map(|path| grant(path, GrantAccess::Read))
        .chain(
            policy
                .read_write
                .iter()
                .map(|path| grant(path, GrantAccess::Write)),
        )
        .collect();
    let inside_grant = |path: &Path| grants.iter().any(|grant| path.starts_with(&grant.path));
    let mut denies: Vec<PathDeny> = policy
        .denied
        .iter()
        .chain(policy.masked.iter())
        .chain(found_denied.iter())
        .filter(|path| inside_grant(path))
        .map(|path| PathDeny {
            path: path.clone(),
            access: DenyAccess::All,
        })
        .collect();
    denies.extend(
        policy
            .read_only_inside_writable()
            .into_iter()
            .map(|path| PathDeny {
                path: path.clone(),
                access: DenyAccess::Write,
            }),
    );
    (grants, denies)
}

/// Quote one argument the way `CommandLineToArgvW` and the MSVC runtime
/// split it back.
pub fn push_quoted_arg(out: &mut String, arg: &str) {
    if !arg.is_empty() && !arg.contains([' ', '\t', '\n', '\u{b}', '"']) {
        out.push_str(arg);
        return;
    }
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.extend(std::iter::repeat_n('\\', backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            },
            other => {
                out.extend(std::iter::repeat_n('\\', backslashes));
                out.push(other);
                backslashes = 0;
            },
        }
    }
    out.extend(std::iter::repeat_n('\\', backslashes * 2));
    out.push('"');
}

#[must_use]
pub fn command_line<'a>(program: &Path, args: impl IntoIterator<Item = &'a str>) -> String {
    let mut line = String::new();
    push_quoted_arg(&mut line, &program.to_string_lossy());
    for arg in args {
        line.push(' ');
        push_quoted_arg(&mut line, arg);
    }
    line
}

/// Environment of the sandboxed command: the [`HOST_ENV`] system variables,
/// the sandbox's own profile directories, then `caller` (which wins).
/// Windows variable names are case-insensitive, so later entries replace
/// earlier ones whatever their case.
#[must_use]
pub fn child_env(
    policy: &OsSandboxPolicy,
    host: impl Fn(&str) -> Option<String>,
    caller: &[(String, String)],
) -> Vec<(String, String)> {
    let home = plain_path(&policy.home);
    let tmp = plain_path(&policy.tmp).display().to_string();
    let sandbox = [
        ("USERPROFILE", home.display().to_string()),
        ("HOME", home.display().to_string()),
        (
            "APPDATA",
            home.join("AppData").join("Roaming").display().to_string(),
        ),
        (
            "LOCALAPPDATA",
            home.join("AppData").join("Local").display().to_string(),
        ),
        ("TEMP", tmp.clone()),
        ("TMP", tmp),
        ("ANTRE_SANDBOX", "os".to_string()),
    ];
    let mut env: BTreeMap<String, (String, String)> = BTreeMap::new();
    let mut set = |key: &str, value: String| {
        env.insert(key.to_uppercase(), (key.to_string(), value));
    };
    for key in HOST_ENV {
        if let Some(value) = host(key) {
            set(key, value);
        }
    }
    for (key, value) in sandbox {
        set(key, value);
    }
    for (key, value) in caller {
        if !key.is_empty() && !key.contains('=') && !key.contains('\0') && !value.contains('\0') {
            set(key, value.clone());
        }
    }
    env.into_values().collect()
}

/// Directories the sandbox profile variables point to.
#[must_use]
pub fn profile_dirs(policy: &OsSandboxPolicy) -> [PathBuf; 2] {
    let app_data = policy.home.join("AppData");
    [app_data.join("Roaming"), app_data.join("Local")]
}

/// Run as the launcher when the process was started with
/// [`LAUNCH_SUBCOMMAND`]. Returns the exit code to exit with, or `None` for
/// a normal start.
pub fn run_if_invoked(mut args: impl Iterator<Item = OsString>) -> Option<i32> {
    let _program = args.next();
    if args.next()? != LAUNCH_SUBCOMMAND {
        return None;
    }
    let mut input = Vec::new();
    if let Err(error) = std::io::stdin().read_to_end(&mut input) {
        eprintln!("antre appcontainer sandbox: cannot read the launch spec: {error}");
        return Some(LAUNCH_FAILED);
    }
    let spec: LaunchSpec = match serde_json::from_slice(&input) {
        Ok(spec) => spec,
        Err(error) => {
            eprintln!("antre appcontainer sandbox: invalid launch spec: {error}");
            return Some(LAUNCH_FAILED);
        },
    };
    Some(launch_or_report(&spec))
}

#[cfg(windows)]
fn launch_or_report(spec: &LaunchSpec) -> i32 {
    super::appcontainer_win::launch(spec).unwrap_or_else(|error| {
        eprintln!("antre appcontainer sandbox: {error}");
        LAUNCH_FAILED
    })
}

#[cfg(not(windows))]
fn launch_or_report(_spec: &LaunchSpec) -> i32 {
    eprintln!("antre appcontainer sandbox: only available on Windows");
    LAUNCH_FAILED
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn policy() -> OsSandboxPolicy {
        OsSandboxPolicy {
            read_only: vec![
                PathBuf::from("/data/skills"),
                PathBuf::from("/data/ws/files"),
            ],
            read_write: vec![
                PathBuf::from("/data/ws"),
                PathBuf::from("/data/sandbox/home/s1"),
                PathBuf::from("/data/sandbox/os/s1/tmp"),
            ],
            denied: vec![
                PathBuf::from("/data/ws/.env"),
                PathBuf::from("/home/u/.ssh"),
            ],
            masked: Vec::new(),
            denied_suffix_roots: vec![PathBuf::from("/data")],
            denied_suffixes: vec![".db".into()],
            home: PathBuf::from("/data/sandbox/home/s1"),
            tmp: PathBuf::from("/data/sandbox/os/s1/tmp"),
            network: OsNetworkAccess::Blocked,
        }
    }

    #[test]
    fn plan_grants_every_root_with_its_own_capability() {
        let (grants, _) = access_plan(&policy(), &[]);
        assert_eq!(grants.len(), 5);
        let skills = &grants[0];
        assert_eq!(skills.access, GrantAccess::Read);
        assert_eq!(
            skills.capability,
            capability_name(GrantAccess::Read, Path::new("/data/skills"))
        );
        let names: std::collections::HashSet<_> =
            grants.iter().map(|grant| &grant.capability).collect();
        assert_eq!(names.len(), grants.len());
    }

    #[test]
    fn plan_denies_only_inside_allowed_roots() {
        let found = [
            PathBuf::from("/data/ws/app.db"),
            PathBuf::from("/elsewhere/x.db"),
        ];
        let (_, denies) = access_plan(&policy(), &found);
        let all: Vec<_> = denies
            .iter()
            .filter(|deny| deny.access == DenyAccess::All)
            .map(|deny| deny.path.clone())
            .collect();
        assert_eq!(all, vec![
            PathBuf::from("/data/ws/.env"),
            PathBuf::from("/data/ws/app.db")
        ]);
    }

    #[test]
    fn plan_denies_writes_to_read_only_roots_inside_writable_ones() {
        let (_, denies) = access_plan(&policy(), &[]);
        assert!(denies.contains(&PathDeny {
            path: PathBuf::from("/data/ws/files"),
            access: DenyAccess::Write,
        }));
    }

    #[test]
    fn plan_denies_masked_directories() {
        let mut policy = policy();
        policy.read_only.push(PathBuf::from("/"));
        policy.masked.push(PathBuf::from("/data"));
        let (_, denies) = access_plan(&policy, &[]);
        assert!(denies.contains(&PathDeny {
            path: PathBuf::from("/data"),
            access: DenyAccess::All,
        }));
        assert!(denies.contains(&PathDeny {
            path: PathBuf::from("/home/u/.ssh"),
            access: DenyAccess::All,
        }));
    }

    #[test]
    fn names_are_stable_case_insensitive_and_short() {
        let upper = capability_name(GrantAccess::Write, Path::new(r"C:\Users\Me\Antre"));
        let lower = capability_name(GrantAccess::Write, Path::new(r"\\?\c:\users\me\antre"));
        assert_eq!(upper, lower);
        assert_ne!(
            upper,
            capability_name(GrantAccess::Read, Path::new(r"C:\Users\Me\Antre"))
        );
        assert_eq!(upper.len(), "antre.sandbox.w.".len() + 16);
        let profile = profile_name(Path::new(r"C:\Users\Me\AppData\Local\Antre"));
        assert!(profile.starts_with("antre.sandbox."));
        assert!(profile.len() <= 64);
        assert_eq!(
            profile,
            profile_name(Path::new(r"c:\users\me\appdata\local\antre"))
        );
    }

    #[test]
    fn plain_path_strips_only_drive_verbatim_prefixes() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\work")),
            PathBuf::from(r"C:\work")
        );
        assert_eq!(
            plain_path(Path::new(r"\\?\UNC\server\share")),
            PathBuf::from(r"\\?\UNC\server\share")
        );
        assert_eq!(plain_path(Path::new("/data")), PathBuf::from("/data"));
    }

    #[test]
    fn quoting_round_trips_msvc_rules() {
        let quote = |arg: &str| {
            let mut out = String::new();
            push_quoted_arg(&mut out, arg);
            out
        };
        assert_eq!(quote("plain"), "plain");
        assert_eq!(quote(""), "\"\"");
        assert_eq!(quote("two words"), "\"two words\"");
        assert_eq!(quote(r#"say "hi""#), r#""say \"hi\"""#);
        assert_eq!(quote(r"C:\dir\"), r"C:\dir\");
        assert_eq!(quote(r"C:\my dir\"), r#""C:\my dir\\""#);
        assert_eq!(quote(r#"a\"b"#), r#""a\\\"b""#);
    }

    #[test]
    fn command_line_quotes_program_and_args() {
        let line = command_line(Path::new(r"C:\Program Files\PowerShell\7\pwsh.exe"), [
            "-NoProfile",
            "-Command",
            "Get-ChildItem; echo \"done\"",
        ]);
        assert_eq!(
            line,
            r#""C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -Command "Get-ChildItem; echo \"done\"""#
        );
    }

    #[test]
    fn child_env_replaces_profile_dirs_and_lets_caller_win() {
        let mut policy = policy();
        policy.home = PathBuf::from(r"\\?\C:\data\home");
        policy.tmp = PathBuf::from(r"\\?\C:\data\tmp");
        let host = |key: &str| match key {
            "SystemRoot" => Some(r"C:\Windows".to_string()),
            "PATH" => Some(r"C:\Windows\System32".to_string()),
            _ => None,
        };
        let caller = vec![
            ("path".to_string(), r"C:\tools".to_string()),
            ("API_KEY".to_string(), "k".to_string()),
            ("BAD=KEY".to_string(), "x".to_string()),
        ];
        let env: BTreeMap<String, String> = child_env(&policy, host, &caller)
            .into_iter()
            .map(|(key, value)| (key.to_uppercase(), value))
            .collect();
        assert_eq!(env["SYSTEMROOT"], r"C:\Windows");
        assert_eq!(env["PATH"], r"C:\tools");
        assert_eq!(env["USERPROFILE"], r"C:\data\home");
        assert!(env["LOCALAPPDATA"].starts_with(r"C:\data\home"));
        assert_eq!(env["TEMP"], r"C:\data\tmp");
        assert_eq!(env["API_KEY"], "k");
        assert_eq!(env["ANTRE_SANDBOX"], "os");
        assert!(!env.keys().any(|key| key.contains('=')));
    }

    #[test]
    fn job_limits_follow_resource_limits() {
        let limits = ResourceLimits {
            memory_limit: Some("512M".into()),
            cpu_quota: Some(2.0),
            pids_max: Some(64),
        };
        assert_eq!(JobLimits::from_resource_limits(&limits, 8), JobLimits {
            memory_bytes: Some(512 * 1024 * 1024),
            max_processes: Some(64),
            cpu_rate: Some(2_500),
        });
        let over = ResourceLimits {
            cpu_quota: Some(64.0),
            ..Default::default()
        };
        assert_eq!(
            JobLimits::from_resource_limits(&over, 4).cpu_rate,
            Some(10_000)
        );
        assert_eq!(
            JobLimits::from_resource_limits(&ResourceLimits::default(), 4),
            JobLimits::default()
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
    fn spec_round_trips_as_json() {
        let (grants, denies) = access_plan(&policy(), &[]);
        let spec = LaunchSpec {
            profile: profile_name(Path::new("/data")),
            grants,
            denies,
            network: false,
            program: PathBuf::from(r"C:\Windows\System32\cmd.exe"),
            command_line: "cmd.exe /c exit 0".into(),
            cwd: PathBuf::from(r"C:\data"),
            env: vec![("A".into(), "1".into())],
            limits: JobLimits::default(),
        };
        let json = serde_json::to_vec(&spec).unwrap();
        assert_eq!(serde_json::from_slice::<LaunchSpec>(&json).unwrap(), spec);
    }

    #[test]
    fn other_invocations_are_not_the_launcher() {
        let args = |list: &[&str]| {
            list.iter()
                .map(OsString::from)
                .collect::<Vec<_>>()
                .into_iter()
        };
        assert_eq!(run_if_invoked(args(&["antre"])), None);
        assert_eq!(run_if_invoked(args(&["antre", "gateway"])), None);
    }
}
