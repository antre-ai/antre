//! Windows: a per-user Scheduled Task started at logon, without
//! administrator rights.
//!
//! The task runs `antre service run` (see [`super::supervisor`]), which keeps
//! the gateway in a Job Object, appends its output to the service log and
//! restarts it when it fails. The task itself is restarted by Task Scheduler
//! if the supervisor dies. It runs under a headless console host so no
//! console window opens at logon.
//!
//! Task status strings from `schtasks /Query` are localized, so whether the
//! service runs is read from the supervisor's pid files instead.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

use anyhow::Result;

use super::{
    GatewayServiceOpts, ServiceStatus, remove_file_if_exists,
    supervisor::{SupervisorPaths, gateway_args},
};

/// Task name, at the root of the Task Scheduler library: creating a folder
/// there needs administrator rights.
pub(super) const TASK_NAME: &str = "Antre Gateway";

/// Quote one argument the way `CommandLineToArgvW` splits it back.
fn push_quoted_arg(out: &mut String, arg: &str) {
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

fn join_args<'a>(args: impl IntoIterator<Item = &'a str>) -> String {
    let mut line = String::new();
    for arg in args {
        if !line.is_empty() {
            line.push(' ');
        }
        push_quoted_arg(&mut line, arg);
    }
    line
}

fn xml_escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// Program and arguments of the task action.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct TaskAction {
    pub program: PathBuf,
    pub arguments: String,
}

/// `conhost.exe --headless antre.exe service run ...` when the headless
/// console host exists (Windows 10 1809 and later), else `antre.exe`
/// directly, which opens a console window.
pub(super) fn task_action(
    antre_bin: &Path,
    conhost: Option<&Path>,
    log_path: &Path,
    opts: &GatewayServiceOpts,
) -> TaskAction {
    let bin = antre_bin.to_string_lossy();
    let log = log_path.to_string_lossy();
    let gateway = gateway_args(opts);
    let service_run = ["service", "run", "--log-file", log.as_ref(), "--"]
        .into_iter()
        .chain(gateway.iter().map(String::as_str));
    match conhost {
        Some(conhost) => TaskAction {
            program: conhost.to_path_buf(),
            arguments: join_args(["--headless", bin.as_ref()].into_iter().chain(service_run)),
        },
        None => TaskAction {
            program: antre_bin.to_path_buf(),
            arguments: join_args(service_run),
        },
    }
}

/// Task definition: logon trigger and principal limited to `user`
/// (`DOMAIN\name`), so no elevation is needed; restart on failure; no
/// execution time limit; runs on battery.
pub(super) fn task_xml(action: &TaskAction, user: &str) -> String {
    let user = xml_escape(user);
    let program = xml_escape(&action.program.to_string_lossy());
    let arguments = xml_escape(&action.arguments);
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Antre gateway, installed by `antre service install`.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>{user}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{program}</Command>
      <Arguments>{arguments}</Arguments>
    </Exec>
  </Actions>
</Task>
"#
    )
}

/// `schtasks /XML` reads the file in the encoding its declaration names.
pub(super) fn utf16_with_bom(text: &str) -> Vec<u8> {
    [0xFF, 0xFE]
        .into_iter()
        .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
        .collect()
}

/// Whether `tasklist /FI "PID eq <pid>" /FO CSV /NH` output lists `pid`.
/// Only the quoted pid column is matched: the "no tasks" message is
/// localized.
pub(super) fn tasklist_lists_pid(output: &str, pid: u32) -> bool {
    let column = format!("\"{pid}\"");
    output
        .lines()
        .any(|line| line.split(',').nth(1) == Some(column.as_str()))
}

fn current_user() -> Result<String> {
    let name = std::env::var("USERNAME")
        .map_err(|_| anyhow::anyhow!("cannot determine the current user (USERNAME not set)"))?;
    Ok(match std::env::var("USERDOMAIN") {
        Ok(domain) if !domain.is_empty() => format!("{domain}\\{name}"),
        _ => name,
    })
}

fn conhost_path() -> Option<PathBuf> {
    let root = std::env::var_os("SystemRoot")?;
    let path = Path::new(&root).join("System32").join("conhost.exe");
    path.is_file().then_some(path)
}

fn task_xml_path() -> PathBuf {
    antre_config::data_dir().join("antre-service-task.xml")
}

fn schtasks(args: &[&str]) -> Result<std::process::Output> {
    Ok(Command::new("schtasks").args(args).output()?)
}

fn run_schtasks(args: &[&str]) -> Result<()> {
    let output = schtasks(args)?;
    if output.status.success() {
        return Ok(());
    }
    anyhow::bail!(
        "schtasks {} failed: {}",
        args.first().copied().unwrap_or_default(),
        super::command_output_text(&output)
    )
}

fn task_installed() -> bool {
    schtasks(&["/Query", "/TN", TASK_NAME]).is_ok_and(|output| output.status.success())
}

fn pid_is_alive(pid: u32) -> bool {
    Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
        .output()
        .is_ok_and(|output| tasklist_lists_pid(&String::from_utf8_lossy(&output.stdout), pid))
}

fn read_pid(path: &Path) -> Option<u32> {
    fs::read_to_string(path).ok()?.trim().parse().ok()
}

pub(super) fn install(antre_bin: &Path, opts: &GatewayServiceOpts, log_path: &Path) -> Result<()> {
    if task_installed() {
        let _ = stop();
    }
    let action = task_action(antre_bin, conhost_path().as_deref(), log_path, opts);
    let xml_path = task_xml_path();
    if let Some(parent) = xml_path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(
        &xml_path,
        utf16_with_bom(&task_xml(&action, &current_user()?)),
    )?;
    let xml_arg = xml_path.to_string_lossy();
    run_schtasks(&["/Create", "/TN", TASK_NAME, "/XML", xml_arg.as_ref(), "/F"])?;
    start()
}

pub(super) fn uninstall() -> Result<()> {
    if !task_installed() {
        anyhow::bail!("service not installed");
    }
    stop()?;
    run_schtasks(&["/Delete", "/TN", TASK_NAME, "/F"])?;
    remove_file_if_exists(&task_xml_path())
}

pub(super) fn start() -> Result<()> {
    if !task_installed() {
        anyhow::bail!("service not installed");
    }
    run_schtasks(&["/Run", "/TN", TASK_NAME])?;
    for _ in 0..50 {
        if matches!(status()?, ServiceStatus::Running { .. }) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }
    anyhow::bail!(
        "the service did not start; check {}",
        antre_config::data_dir().join("antre.log").display()
    )
}

pub(super) fn stop() -> Result<()> {
    if !task_installed() {
        anyhow::bail!("service not installed");
    }
    let paths = SupervisorPaths::new(&antre_config::data_dir());
    // The supervisor stops restarting the gateway once this exists.
    fs::write(&paths.stop, b"stop\n")?;
    let _ = schtasks(&["/End", "/TN", TASK_NAME]);
    for pid in [read_pid(&paths.supervisor_pid), read_pid(&paths.child_pid)]
        .into_iter()
        .flatten()
        .filter(|pid| pid_is_alive(*pid))
    {
        // `/T` takes the gateway down with the supervisor; the Job Object
        // would too, this does not rely on it.
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output();
    }
    remove_file_if_exists(&paths.supervisor_pid)?;
    remove_file_if_exists(&paths.child_pid)?;
    Ok(())
}

pub(super) fn restart() -> Result<()> {
    stop()?;
    start()
}

pub(super) fn status() -> Result<ServiceStatus> {
    if !task_installed() {
        return Ok(ServiceStatus::NotInstalled);
    }
    let paths = SupervisorPaths::new(&antre_config::data_dir());
    if let Some(pid) = read_pid(&paths.child_pid).filter(|pid| pid_is_alive(*pid)) {
        return Ok(ServiceStatus::Running { pid: Some(pid) });
    }
    if let Some(pid) = read_pid(&paths.supervisor_pid).filter(|pid| pid_is_alive(*pid)) {
        return Ok(ServiceStatus::Running { pid: Some(pid) });
    }
    Ok(ServiceStatus::Stopped)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn opts() -> GatewayServiceOpts {
        GatewayServiceOpts {
            bind: Some("127.0.0.1".into()),
            port: Some(13131),
            log_level: "info".into(),
        }
    }

    #[test]
    fn action_runs_the_supervisor_under_a_headless_console() {
        let action = task_action(
            Path::new(r"C:\Program Files\Antre\antre.exe"),
            Some(Path::new(r"C:\Windows\System32\conhost.exe")),
            Path::new(r"C:\Users\Me\AppData\Local\Antre\antre.log"),
            &opts(),
        );
        assert_eq!(
            action.program,
            PathBuf::from(r"C:\Windows\System32\conhost.exe")
        );
        assert_eq!(
            action.arguments,
            r#"--headless "C:\Program Files\Antre\antre.exe" service run --log-file C:\Users\Me\AppData\Local\Antre\antre.log -- --log-level info --bind 127.0.0.1 --port 13131"#
        );
    }

    #[test]
    fn action_without_conhost_runs_antre_directly() {
        let action = task_action(
            Path::new(r"C:\antre.exe"),
            None,
            Path::new(r"C:\logs\antre.log"),
            &GatewayServiceOpts {
                bind: None,
                port: None,
                log_level: "debug".into(),
            },
        );
        assert_eq!(action.program, PathBuf::from(r"C:\antre.exe"));
        assert_eq!(
            action.arguments,
            r"service run --log-file C:\logs\antre.log -- --log-level debug"
        );
    }

    #[test]
    fn xml_is_per_user_and_restarts_on_failure() {
        let action = TaskAction {
            program: PathBuf::from(r"C:\Windows\System32\conhost.exe"),
            arguments: r#"--headless "C:\A & B\antre.exe""#.into(),
        };
        let xml = task_xml(&action, r"DESKTOP\me");
        assert_eq!(xml.matches(r"<UserId>DESKTOP\me</UserId>").count(), 2);
        assert!(xml.contains("<LogonType>InteractiveToken</LogonType>"));
        assert!(xml.contains("<RunLevel>LeastPrivilege</RunLevel>"));
        assert!(xml.contains("<RestartOnFailure>"));
        assert!(xml.contains("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>"));
        assert!(xml.contains("&quot;C:\\A &amp; B\\antre.exe&quot;"));
        assert!(!xml.contains("A & B"));
    }

    #[test]
    fn xml_file_is_utf16_with_bom() {
        let bytes = utf16_with_bom("<a/>");
        assert_eq!(&bytes[..2], &[0xFF, 0xFE]);
        assert_eq!(&bytes[2..4], &[b'<', 0]);
        assert_eq!(bytes.len(), 2 + 4 * 2);
    }

    #[test]
    fn quoting_follows_msvc_rules() {
        assert_eq!(join_args(["a", "b c", ""]), r#"a "b c" """#);
        assert_eq!(join_args([r#"say "hi""#]), r#""say \"hi\"""#);
        assert_eq!(join_args([r"C:\my dir\"]), r#""C:\my dir\\""#);
    }

    #[test]
    fn tasklist_output_is_matched_on_the_pid_column() {
        let listed = "\"antre.exe\",\"4242\",\"Console\",\"1\",\"80,000 K\"\r\n";
        assert!(tasklist_lists_pid(listed, 4242));
        assert!(!tasklist_lists_pid(listed, 424));
        assert!(!tasklist_lists_pid(
            "INFO: No tasks are running which match the specified criteria.",
            4242
        ));
    }
}
