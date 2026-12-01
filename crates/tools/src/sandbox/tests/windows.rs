//! Windows code paths, exercised on every host through explicit shells.
#![allow(clippy::unwrap_used, clippy::expect_used)]
use {
    super::*,
    antre_common::shell::HostShell,
    std::{
        collections::HashMap,
        ffi::{OsStr, OsString},
    },
};

fn envs(cmd: &tokio::process::Command) -> HashMap<String, Option<String>> {
    cmd.as_std()
        .get_envs()
        .map(|(key, value)| {
            (
                key.to_string_lossy().into_owned(),
                value.map(|v| v.to_string_lossy().into_owned()),
            )
        })
        .collect()
}

fn args(cmd: &tokio::process::Command) -> Vec<String> {
    cmd.as_std()
        .get_args()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect()
}

fn fake_windows_env(name: &str) -> Option<OsString> {
    match name {
        "SystemRoot" => Some(r"C:\Windows".into()),
        "PATH" => Some(r"C:\Windows\System32;C:\Tools".into()),
        "TEMP" => Some(r"C:\Users\me\AppData\Local\Temp".into()),
        _ => None,
    }
}

#[test]
fn windows_restricted_host_runs_powershell_without_ulimit() {
    let cmd = restricted_host_command(
        HostShell::WindowsPowerShell,
        &ResourceLimits::default(),
        "Get-ChildItem",
        fake_windows_env,
    );
    assert_eq!(cmd.as_std().get_program(), OsStr::new("powershell.exe"));
    let args = args(&cmd);
    assert_eq!(args.last().map(String::as_str), Some("Get-ChildItem"));
    assert!(args.iter().all(|arg| !arg.contains("ulimit")));
}

#[test]
fn windows_restricted_host_copies_only_system_variables() {
    let cmd = restricted_host_command(
        HostShell::WindowsPowerShell,
        &ResourceLimits::default(),
        "echo hi",
        |name| match name {
            "OPENAI_API_KEY" => Some("sk-secret".into()),
            other => fake_windows_env(other),
        },
    );
    let envs = envs(&cmd);
    assert_eq!(
        envs.get("SystemRoot"),
        Some(&Some(r"C:\Windows".to_string()))
    );
    assert_eq!(
        envs.get("PATH"),
        Some(&Some(r"C:\Windows\System32;C:\Tools".to_string()))
    );
    assert!(!envs.contains_key("OPENAI_API_KEY"));
    assert!(!envs.contains_key("HOME"), "no Unix HOME on Windows");
    assert!(
        envs.keys()
            .all(|key| WINDOWS_RESTRICTED_ENV.contains(&key.as_str()))
    );
}

#[test]
fn posix_restricted_host_keeps_ulimit_and_fixed_path() {
    let cmd = restricted_host_command(HostShell::Posix, &ResourceLimits::default(), "true", |_| {
        Some("ignored".into())
    });
    assert_eq!(cmd.as_std().get_program(), OsStr::new("sh"));
    assert!(args(&cmd).iter().any(|arg| arg.contains("ulimit -n 1024")));
    let envs = envs(&cmd);
    assert_eq!(
        envs.get("PATH"),
        Some(&Some("/usr/local/bin:/usr/bin:/bin".to_string()))
    );
    assert_eq!(envs.get("HOME"), Some(&Some("/tmp".to_string())));
}

#[test]
fn windows_docker_in_windows_containers_mode_is_not_a_sandbox() {
    assert!(daemon_runs_linux_containers(b"linux\n"));
    assert!(!daemon_runs_linux_containers(b"windows\n"));
    assert!(!daemon_runs_linux_containers(b""));
}

#[test]
fn windows_fallback_message_names_the_missing_backend() {
    let message = restricted_host_fallback_message();
    assert!(message.contains("restricted-host"));
    assert!(message.contains("need approval"));
    if cfg!(windows) {
        assert!(message.contains("no WSL 2 distribution with bubblewrap"));
    }
}

#[cfg(windows)]
#[tokio::test]
async fn windows_restricted_host_exec_runs_in_powershell() {
    let sandbox = RestrictedHostSandbox::new(SandboxConfig::default());
    let id = SandboxId {
        scope: SandboxScope::Session,
        key: "windows-rh".into(),
    };
    let result = sandbox
        .exec(&id, "$PSVersionTable.PSVersion.Major", &ExecOpts::default())
        .await
        .unwrap();
    assert_eq!(result.exit_code, 0, "stderr: {}", result.stderr);
    assert!(!result.stdout.trim().is_empty());
}

#[test]
fn windows_temp_dirs_come_from_the_profile() {
    let home = std::path::Path::new("profile");
    let [user_temp, system_temp] = windows_temp_dirs(home);
    assert_eq!(user_temp, home.join("AppData").join("Local").join("Temp"));
    assert_eq!(system_temp, PathBuf::from(r"C:\Windows\Temp"));
}
