use std::{path::Path, process::Stdio, time::Duration};

use {
    tokio::{io::AsyncWriteExt, process::Command},
    tracing::debug,
};

use crate::{Error, Result};

/// Long enough for a push or a fetch over a slow link, short enough that a
/// credential helper or pinentry waiting for input never hangs a request.
const GIT_TIMEOUT: Duration = Duration::from_secs(120);

/// One `git` invocation in a working tree.
#[derive(Debug, Default)]
pub struct Git<'a> {
    args: Vec<String>,
    env: Vec<(String, String)>,
    stdin: Option<&'a [u8]>,
}

/// What a finished `git` run printed.
#[derive(Debug)]
pub struct GitOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

impl GitOutput {
    /// The run's output, or its stderr as the error.
    pub fn ok(self, operation: &'static str) -> Result<String> {
        if self.success {
            return Ok(self.stdout);
        }
        let message = if self.stderr.trim().is_empty() {
            self.stdout
        } else {
            self.stderr
        };
        Err(Error::command_failed(operation, message.trim().to_string()))
    }
}

impl<'a> Git<'a> {
    #[must_use]
    pub fn new<I, S>(args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self {
            args: args.into_iter().map(Into::into).collect(),
            ..Self::default()
        }
    }

    #[must_use]
    pub fn env(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.env.push((key.into(), value.into()));
        self
    }

    #[must_use]
    pub fn envs(mut self, pairs: impl IntoIterator<Item = (String, String)>) -> Self {
        self.env.extend(pairs);
        self
    }

    #[must_use]
    pub fn stdin(mut self, input: &'a [u8]) -> Self {
        self.stdin = Some(input);
        self
    }

    pub async fn run(self, dir: &Path, operation: &'static str) -> Result<GitOutput> {
        debug!(operation, dir = %dir.display(), "git");
        let mut command = Command::new("git");
        command
            .args(&self.args)
            .current_dir(dir)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("LC_ALL", "C")
            .envs(self.env)
            .stdin(if self.stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = command
            .spawn()
            .map_err(|source| Error::command_execution(operation, source))?;
        if let (Some(input), Some(mut pipe)) = (self.stdin, child.stdin.take()) {
            pipe.write_all(input)
                .await
                .map_err(|source| Error::command_execution(operation, source))?;
        }
        let output = tokio::time::timeout(GIT_TIMEOUT, child.wait_with_output())
            .await
            .map_err(|_| Error::command_failed(operation, "timed out"))?
            .map_err(|source| Error::command_execution(operation, source))?;
        Ok(GitOutput {
            success: output.status.success(),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    }

    /// Run and return stdout, failing on a non-zero exit.
    pub async fn output(self, dir: &Path, operation: &'static str) -> Result<String> {
        self.run(dir, operation).await?.ok(operation)
    }
}
