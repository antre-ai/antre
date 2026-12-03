//! Subprocesses behind a trait: the SDK tools (`adb`, `emulator`,
//! `xcrun simctl`, `idb`) have no Rust client as complete as they are, and
//! tests replace them with a script. Arguments are passed as a vector, never
//! through a local shell.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use async_trait::async_trait;

use crate::DeviceError;

/// Usual time limit of one SDK command.
pub const COMMAND_TIMEOUT: Duration = Duration::from_secs(15);
/// Time limit of an install.
pub const INSTALL_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl Output {
    #[must_use]
    pub fn stdout_text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }

    /// The output of a successful run, or the command's error message.
    pub fn checked(self, program: &Path) -> Result<Self, DeviceError> {
        if self.success {
            return Ok(self);
        }
        let stderr = String::from_utf8_lossy(&self.stderr);
        let stdout = String::from_utf8_lossy(&self.stdout);
        let message = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        Err(DeviceError::Command {
            program: program_name(program),
            message: message.chars().take(500).collect(),
        })
    }
}

fn program_name(program: &Path) -> String {
    program.file_name().map_or_else(
        || program.display().to_string(),
        |name| name.to_string_lossy().into_owned(),
    )
}

#[async_trait]
pub trait CommandRunner: Send + Sync {
    async fn run(
        &self,
        program: &Path,
        args: &[String],
        timeout: Duration,
    ) -> Result<Output, DeviceError>;

    /// Start a long-lived process (an emulator) without waiting for it.
    fn spawn_detached(&self, program: &Path, args: &[String]) -> Result<(), DeviceError>;
}

/// Runs real processes.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemRunner;

#[async_trait]
impl CommandRunner for SystemRunner {
    async fn run(
        &self,
        program: &Path,
        args: &[String],
        timeout: Duration,
    ) -> Result<Output, DeviceError> {
        let child = tokio::process::Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output();
        let output = tokio::time::timeout(timeout, child)
            .await
            .map_err(|_| DeviceError::Timeout(program_name(program)))??;
        Ok(Output {
            success: output.status.success(),
            stdout: output.stdout,
            stderr: output.stderr,
        })
    }

    fn spawn_detached(&self, program: &Path, args: &[String]) -> Result<(), DeviceError> {
        let mut command = tokio::process::Command::new(program);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(false);
        let mut child = command.spawn()?;
        // Reap it when it exits so it does not linger as a zombie.
        tokio::spawn(async move {
            let _ = child.wait().await;
        });
        Ok(())
    }
}

/// First existing file among `candidates`, then `name` on `PATH`.
#[must_use]
pub fn find_program(candidates: impl IntoIterator<Item = PathBuf>, name: &str) -> Option<PathBuf> {
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .or_else(|| which::which(name).ok())
}

#[cfg(test)]
pub(crate) mod script {
    //! A runner that answers from a script and records what was asked.

    use std::{collections::VecDeque, sync::Mutex};

    use super::*;

    #[derive(Default)]
    pub struct ScriptedRunner {
        answers: Mutex<VecDeque<Output>>,
        pub calls: Mutex<Vec<Vec<String>>>,
        pub spawned: Mutex<Vec<Vec<String>>>,
    }

    impl ScriptedRunner {
        pub fn new(answers: impl IntoIterator<Item = Output>) -> Self {
            Self {
                answers: Mutex::new(answers.into_iter().collect()),
                ..Default::default()
            }
        }

        pub fn ok(stdout: impl Into<Vec<u8>>) -> Output {
            Output {
                success: true,
                stdout: stdout.into(),
                stderr: Vec::new(),
            }
        }

        pub fn failed(stderr: &str) -> Output {
            Output {
                success: false,
                stdout: Vec::new(),
                stderr: stderr.as_bytes().to_vec(),
            }
        }

        pub fn calls(&self) -> Vec<Vec<String>> {
            self.calls.lock().unwrap_or_else(|e| e.into_inner()).clone()
        }
    }

    fn command_line(program: &Path, args: &[String]) -> Vec<String> {
        std::iter::once(program_name(program))
            .chain(args.iter().cloned())
            .collect()
    }

    #[async_trait]
    impl CommandRunner for ScriptedRunner {
        async fn run(
            &self,
            program: &Path,
            args: &[String],
            _timeout: Duration,
        ) -> Result<Output, DeviceError> {
            self.calls
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(command_line(program, args));
            Ok(self
                .answers
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .pop_front()
                .unwrap_or_else(|| Self::ok(Vec::new())))
        }

        fn spawn_detached(&self, program: &Path, args: &[String]) -> Result<(), DeviceError> {
            self.spawned
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(command_line(program, args));
            Ok(())
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn failures_carry_the_most_useful_stream() {
        let failed = Output {
            success: false,
            stdout: b"out".to_vec(),
            stderr: b"  error: no devices  ".to_vec(),
        };
        let error = failed.checked(Path::new("/sdk/adb")).unwrap_err();
        assert_eq!(error.to_string(), "adb failed: error: no devices");
        let quiet = Output {
            success: false,
            stdout: b"only stdout".to_vec(),
            stderr: Vec::new(),
        };
        assert!(
            quiet
                .checked(Path::new("adb"))
                .unwrap_err()
                .to_string()
                .ends_with("only stdout")
        );
    }

    #[tokio::test]
    async fn the_system_runner_runs_and_times_out() {
        let output = SystemRunner
            .run(Path::new("/bin/echo"), &["hi".into()], COMMAND_TIMEOUT)
            .await
            .unwrap();
        assert!(output.success);
        assert_eq!(output.stdout_text(), "hi\n");
        let slow = SystemRunner
            .run(
                Path::new("/bin/sleep"),
                &["5".into()],
                Duration::from_millis(50),
            )
            .await;
        assert!(matches!(slow, Err(DeviceError::Timeout(name)) if name == "sleep"));
    }

    #[test]
    fn find_program_prefers_existing_candidates() {
        let dir = tempfile::tempdir().unwrap();
        let adb = dir.path().join("adb");
        std::fs::write(&adb, "").unwrap();
        assert_eq!(
            find_program(
                [dir.path().join("missing"), adb.clone()],
                "no-such-program-xyz"
            ),
            Some(adb)
        );
        assert_eq!(find_program([], "no-such-program-xyz"), None);
    }
}
