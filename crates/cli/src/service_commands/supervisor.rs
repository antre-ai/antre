//! `antre service run`: keeps the gateway running for a service manager
//! that cannot do it itself (Windows Task Scheduler cannot redirect output
//! or restart a process on a non-zero exit).
//!
//! The gateway runs in its own process tree (a Job Object on Windows), with
//! its output appended to the service log. It is restarted after a failure,
//! like `KeepAlive.SuccessfulExit = false` on launchd and
//! `Restart=on-failure` on systemd, and not after a clean exit or once the
//! stop file exists.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use {antre_common::process_tree::OwnedProcessTree, anyhow::Result};

use super::{GatewayServiceOpts, remove_file_if_exists};

/// Delay before restarting a gateway that failed, as launchd's
/// `ThrottleInterval`.
const RESTART_DELAY: Duration = Duration::from_secs(10);

/// Files the supervisor shares with `antre service stop` / `status`.
pub(super) struct SupervisorPaths {
    pub supervisor_pid: PathBuf,
    pub child_pid: PathBuf,
    pub stop: PathBuf,
}

impl SupervisorPaths {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            supervisor_pid: data_dir.join("antre-service.pid"),
            child_pid: data_dir.join("antre.pid"),
            stop: data_dir.join("antre-service.stop"),
        }
    }
}

/// Gateway arguments for `opts`.
pub(super) fn gateway_args(opts: &GatewayServiceOpts) -> Vec<String> {
    let mut args = vec!["--log-level".to_string(), opts.log_level.clone()];
    if let Some(bind) = &opts.bind {
        args.push("--bind".to_string());
        args.push(bind.clone());
    }
    if let Some(port) = opts.port {
        args.push("--port".to_string());
        args.push(port.to_string());
    }
    args
}

/// What to do once the gateway exited.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum AfterExit {
    Restart,
    Finish,
}

pub(super) fn after_exit(success: bool, stop_requested: bool) -> AfterExit {
    if success || stop_requested {
        AfterExit::Finish
    } else {
        AfterExit::Restart
    }
}

fn append_log(log_file: &Path, line: &str) {
    let written = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_file)
        .and_then(|mut file| writeln!(file, "{line}"));
    if let Err(error) = written {
        eprintln!(
            "antre service: cannot write {}: {error}",
            log_file.display()
        );
    }
}

/// Run the gateway with `gateway_args` until it exits cleanly or a stop is
/// requested.
pub(super) async fn run(log_file: &Path, gateway_args: &[String]) -> Result<()> {
    let data_dir = antre_config::data_dir();
    fs::create_dir_all(&data_dir)?;
    if let Some(parent) = log_file.parent() {
        fs::create_dir_all(parent)?;
    }
    let paths = SupervisorPaths::new(&data_dir);
    remove_file_if_exists(&paths.stop)?;
    fs::write(&paths.supervisor_pid, std::process::id().to_string())?;
    let exe = std::env::current_exe()?;

    let outcome = loop {
        let log = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_file)?;
        let mut command = tokio::process::Command::new(&exe);
        command
            .args(gateway_args)
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log);
        let mut gateway = match OwnedProcessTree::spawn(command) {
            Ok(gateway) => gateway,
            Err(error) => break Err(error.into()),
        };
        if let Some(pid) = gateway.id() {
            fs::write(&paths.child_pid, pid.to_string())?;
        }
        let status = gateway.wait().await;
        remove_file_if_exists(&paths.child_pid)?;
        let status = match status {
            Ok(status) => status,
            Err(error) => break Err(error.into()),
        };
        if after_exit(status.success(), paths.stop.exists()) == AfterExit::Finish {
            break Ok(());
        }
        append_log(
            log_file,
            &format!(
                "antre service: gateway exited ({status}); restarting in {}s",
                RESTART_DELAY.as_secs()
            ),
        );
        tokio::time::sleep(RESTART_DELAY).await;
        if paths.stop.exists() {
            break Ok(());
        }
    };
    remove_file_if_exists(&paths.supervisor_pid)?;
    outcome
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn gateway_args_include_only_set_options() {
        let opts = GatewayServiceOpts {
            bind: None,
            port: Some(8080),
            log_level: "warn".into(),
        };
        assert_eq!(gateway_args(&opts), [
            "--log-level",
            "warn",
            "--port",
            "8080"
        ]);
    }

    #[test]
    fn restarts_only_after_a_failure_without_stop_request() {
        assert_eq!(after_exit(false, false), AfterExit::Restart);
        assert_eq!(after_exit(true, false), AfterExit::Finish);
        assert_eq!(after_exit(false, true), AfterExit::Finish);
    }

    #[test]
    fn paths_live_in_the_data_dir() {
        let paths = SupervisorPaths::new(Path::new("/d"));
        assert_eq!(paths.supervisor_pid, Path::new("/d/antre-service.pid"));
        assert_eq!(paths.child_pid, Path::new("/d/antre.pid"));
        assert_eq!(paths.stop, Path::new("/d/antre-service.stop"));
    }
}
