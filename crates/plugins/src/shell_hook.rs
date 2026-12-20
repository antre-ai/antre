//! Shell-based hook handler that executes external commands.
//!
//! The handler spawns a child process for each event and speaks the Claude
//! Code hook protocol ([`crate::claude_protocol`]):
//!
//! - Exit 0, no stdout → [`HookAction::Continue`]
//! - Exit 0, Claude decision JSON on stdout → block or modify
//! - Exit 0, plain text on `PreCompact` or `SessionStart` → text for the model
//! - Exit 2 → [`HookAction::Block`] with stderr as reason
//! - Any other exit code or a timeout → error (non-fatal, logged by registry)

use std::{collections::HashMap, path::PathBuf, sync::OnceLock, time::Duration};

use {async_trait::async_trait, tokio::io::AsyncWriteExt, tracing::debug};

use {
    crate::{
        claude_protocol::{claude_stdin, interpret_claude},
        hooks::{HookAction, HookEvent, HookHandler, HookPayload, ShellHookConfig},
    },
    antre_common::{Error as HookError, Result as HookResult},
};

/// A hook handler that executes an external shell command.
pub struct ShellHookHandler {
    hook_name: String,
    command: String,
    subscribed_events: Vec<HookEvent>,
    timeout: Duration,
    env: HashMap<String, String>,
    working_dir: Option<PathBuf>,
    broken: OnceLock<String>,
}

/// `sh` exits 127 when the command is not found and 126 when it is not
/// executable; retrying such a hook cannot succeed.
fn is_unrunnable(exit_code: i32) -> bool {
    matches!(exit_code, 126 | 127)
}

impl ShellHookHandler {
    pub fn new(
        name: impl Into<String>,
        command: impl Into<String>,
        events: Vec<HookEvent>,
        timeout: Duration,
        env: HashMap<String, String>,
        working_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            hook_name: name.into(),
            command: command.into(),
            subscribed_events: events,
            timeout,
            env,
            working_dir,
            broken: OnceLock::new(),
        }
    }

    /// Create from a [`ShellHookConfig`].
    ///
    /// Config-based hooks (from `antre.toml`) don't have a hook directory,
    /// so `working_dir` is `None`.
    pub fn from_config(config: &ShellHookConfig) -> Self {
        Self::new(
            config.name.clone(),
            config.command.clone(),
            config.events.clone(),
            Duration::from_secs(config.timeout),
            config.env.clone(),
            None,
        )
    }
}

#[async_trait]
impl HookHandler for ShellHookHandler {
    fn name(&self) -> &str {
        &self.hook_name
    }

    fn events(&self) -> &[HookEvent] {
        &self.subscribed_events
    }

    async fn handle(&self, event: HookEvent, payload: &HookPayload) -> HookResult<HookAction> {
        let payload_json = claude_stdin(event, payload)?;

        debug!(
            hook = %self.hook_name,
            command = %self.command,
            payload_len = payload_json.len(),
            "spawning shell hook"
        );

        let mut cmd = antre_common::shell::shell_command(&self.command);
        cmd.envs(&self.env)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());

        if let Some(ref dir) = self.working_dir {
            cmd.current_dir(dir);
        }

        let mut child = cmd.spawn().map_err(|source| {
            let message = format!("failed to spawn hook command '{}': {source}", self.command);
            if source.kind() == std::io::ErrorKind::NotFound {
                let _ = self.broken.set(message.clone());
            }
            HookError::message(message)
        })?;

        // Write payload to stdin (ignore broken pipe if child doesn't read it).
        if let Some(mut stdin) = child.stdin.take()
            && let Err(e) = stdin.write_all(payload_json.as_bytes()).await
            && e.kind() != std::io::ErrorKind::BrokenPipe
        {
            return Err(HookError::message(format!(
                "failed writing payload to hook '{}': {e}",
                self.hook_name
            )));
        }

        // Wait with timeout.
        let output = tokio::time::timeout(self.timeout, child.wait_with_output())
            .await
            .map_err(|_| {
                HookError::message(format!(
                    "hook '{}' timed out after {:?}",
                    self.hook_name, self.timeout
                ))
            })?
            .map_err(|source| {
                HookError::message(format!(
                    "hook '{}' failed to complete: {source}",
                    self.hook_name
                ))
            })?;

        let exit_code = output.status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);

        debug!(
            hook = %self.hook_name,
            exit_code,
            stdout_len = stdout.len(),
            stderr_len = stderr.len(),
            "shell hook completed"
        );

        if is_unrunnable(exit_code) {
            let _ = self.broken.set(format!(
                "command '{}' exited {exit_code}: {}",
                self.command,
                stderr.trim()
            ));
        }

        interpret_claude(&self.hook_name, event, exit_code, &stdout, &stderr)
    }

    fn broken_reason(&self) -> Option<String> {
        self.broken.get().cloned()
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn test_payload() -> HookPayload {
        HookPayload::SessionStart {
            session_key: "test-123".into(),
            source: antre_common::hooks::SessionStartSource::Startup,
            channel: None,
        }
    }

    #[tokio::test]
    async fn shell_hook_continue_on_exit_zero() {
        let handler = ShellHookHandler::new(
            "test-continue",
            "exit 0",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();
        assert!(matches!(result, HookAction::Continue));
    }

    #[tokio::test]
    async fn shell_hook_blocks_on_exit_two_and_reads_claude_fields() {
        let handler = ShellHookHandler::new(
            "claude-guard",
            r#"input=$(cat); case "$input" in *'"hook_event_name":"SessionStart"'*) echo "seen $input" >&2; exit 2;; esac; exit 0"#,
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        match handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap()
        {
            HookAction::Block(reason) => assert!(reason.contains("session_id"), "{reason}"),
            other => panic!("expected block, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn a_missing_script_marks_the_hook_broken() {
        let dir = tempfile::tempdir().unwrap();
        let handler = ShellHookHandler::new(
            "dcg-guard",
            "./handler.sh",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            Some(dir.path().to_path_buf()),
        );
        assert!(handler.broken_reason().is_none());
        assert!(
            handler
                .handle(HookEvent::SessionStart, &test_payload())
                .await
                .is_err()
        );
        let reason = handler.broken_reason().unwrap();
        assert!(reason.contains("exited 127"), "{reason}");
    }

    #[tokio::test]
    async fn the_registry_stops_calling_a_broken_hook() {
        let dir = tempfile::tempdir().unwrap();
        let handler = std::sync::Arc::new(ShellHookHandler::new(
            "dcg-guard",
            "./handler.sh",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            Some(dir.path().to_path_buf()),
        ));
        let mut registry =
            antre_common::hooks::HookRegistry::new().with_circuit_breaker(3, Duration::ZERO);
        registry.register(handler);
        for _ in 0..5 {
            registry.dispatch(&test_payload()).await.unwrap();
        }
        let stats = registry.handler_stats("dcg-guard").unwrap();
        assert_eq!(
            stats.call_count.load(std::sync::atomic::Ordering::Relaxed),
            1
        );
        assert!(stats.disabled.load(std::sync::atomic::Ordering::Relaxed));
    }

    #[tokio::test]
    async fn shell_hook_exit_one_is_an_error_not_a_block() {
        let handler = ShellHookHandler::new(
            "claude-error",
            "exit 1",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        assert!(
            handler
                .handle(HookEvent::SessionStart, &test_payload())
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn shell_hook_modify_payload() {
        let handler = ShellHookHandler::new(
            "test-modify",
            r#"echo '{"hookSpecificOutput":{"updatedPayload":{"redacted":true}}}'"#,
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();
        match result {
            HookAction::ModifyPayload(v) => assert_eq!(v, serde_json::json!({"redacted": true})),
            _ => panic!("expected ModifyPayload"),
        }
    }

    #[tokio::test]
    async fn shell_hook_receives_payload_on_stdin() {
        let handler = ShellHookHandler::new(
            "test-stdin",
            r#"INPUT=$(cat); KEY=$(echo "$INPUT" | grep -o '"session_id":"[^"]*"' | head -1 | cut -d'"' -f4); echo "{\"hookSpecificOutput\":{\"updatedPayload\":{\"key\":\"$KEY\"}}}"  "#,
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();
        match result {
            HookAction::ModifyPayload(v) => assert_eq!(v["key"], "test-123"),
            _ => panic!("expected ModifyPayload, got: {result:?}"),
        }
    }

    #[tokio::test]
    async fn shell_hook_timeout() {
        let handler = ShellHookHandler::new(
            "test-timeout",
            "sleep 60",
            vec![HookEvent::SessionStart],
            Duration::from_millis(100),
            HashMap::new(),
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await;
        assert!(result.is_err());
        assert!(
            result.unwrap_err().to_string().contains("timed out"),
            "should mention timeout"
        );
    }

    #[tokio::test]
    async fn shell_hook_env_vars() {
        let mut env = HashMap::new();
        env.insert("MY_HOOK_VAR".into(), "hello_hook".into());
        let handler = ShellHookHandler::new(
            "test-env",
            r#"echo "{\"hookSpecificOutput\":{\"updatedPayload\":{\"var\":\"$MY_HOOK_VAR\"}}}"  "#,
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            env,
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();
        match result {
            HookAction::ModifyPayload(v) => assert_eq!(v["var"], "hello_hook"),
            _ => panic!("expected ModifyPayload"),
        }
    }

    #[tokio::test]
    async fn shell_hook_nonzero_exit_is_error() {
        let handler = ShellHookHandler::new(
            "test-error",
            "exit 3",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn plain_text_is_for_the_model_on_the_events_that_take_some() {
        let handler = ShellHookHandler::new(
            "test-plain-text",
            "echo 'not json'",
            vec![HookEvent::SessionStart, HookEvent::SessionEnd],
            Duration::from_secs(5),
            HashMap::new(),
            None,
        );
        let payload = test_payload();
        let start = handler.handle(HookEvent::SessionStart, &payload);
        match start.await.unwrap() {
            HookAction::AddContext(text) => assert_eq!(text, "not json"),
            other => panic!("expected text, got {other:?}"),
        }
        let payload = HookPayload::SessionEnd {
            session_key: "test-123".into(),
        };
        let end = handler.handle(HookEvent::SessionEnd, &payload);
        assert!(matches!(end.await.unwrap(), HookAction::Continue));
    }

    #[tokio::test]
    async fn shell_hook_working_dir() {
        let tmp = std::env::temp_dir().join("antre_hook_wd_test");
        std::fs::create_dir_all(&tmp).unwrap();

        let handler = ShellHookHandler::new(
            "test-wd",
            "pwd",
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            Some(tmp.clone()),
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();

        // pwd outputs a path on stdout — handler treats non-JSON stdout as Continue,
        // so we verify via a modify response instead.
        drop(result);

        // Use a command that echoes pwd as JSON modify data.
        let handler = ShellHookHandler::new(
            "test-wd-json",
            r#"echo "{\"hookSpecificOutput\":{\"updatedPayload\":{\"cwd\":\"$(pwd)\"}}}"  "#,
            vec![HookEvent::SessionStart],
            Duration::from_secs(5),
            HashMap::new(),
            Some(tmp.clone()),
        );
        let result = handler
            .handle(HookEvent::SessionStart, &test_payload())
            .await
            .unwrap();
        match result {
            HookAction::ModifyPayload(v) => {
                let cwd = v["cwd"].as_str().unwrap();
                // Canonicalize both to handle /tmp vs /private/tmp on macOS.
                let expected = std::fs::canonicalize(&tmp).unwrap();
                let actual = std::fs::canonicalize(cwd).unwrap();
                assert_eq!(actual, expected);
            },
            _ => panic!("expected ModifyPayload, got: {result:?}"),
        }

        let _ = std::fs::remove_dir(&tmp);
    }

    #[tokio::test]
    async fn from_config_works() {
        let config = ShellHookConfig {
            name: "test".into(),
            command: "exit 0".into(),
            events: vec![HookEvent::BeforeToolCall],
            timeout: 3,
            env: HashMap::new(),
        };
        let handler = ShellHookHandler::from_config(&config);
        assert_eq!(handler.name(), "test");
        assert_eq!(handler.events(), &[HookEvent::BeforeToolCall]);
        assert_eq!(handler.timeout, Duration::from_secs(3));
    }
}
