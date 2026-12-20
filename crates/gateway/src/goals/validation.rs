//! `/goal --check`: the validation command run after each goal turn, before
//! the progress check.
//!
//! It goes through the shared tool registry's `exec` tool, so it gets what an
//! agent's own command gets: the session's sandbox, the permission-mode gate
//! and exec approval.

use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};

use {
    antre_agents::tool_registry::ToolRegistry,
    antre_protocol::GoalReason,
    serde_json::{Value, json},
    tokio::sync::RwLock,
};

static TOOLS: OnceLock<Arc<RwLock<ToolRegistry>>> = OnceLock::new();

/// Time an approval prompt may take on top of the command's own timeout.
const APPROVAL_GRACE: Duration = Duration::from_secs(600);

/// Remember the shared tool registry for validation commands.
pub(crate) fn attach_tool_registry(registry: Arc<RwLock<ToolRegistry>>) {
    let _ = TOOLS.set(registry);
}

/// How a validation command ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Outcome {
    Passed,
    Failed {
        exit_code: i32,
    },
    /// It never ran: refused by the permission mode or approval, no exec
    /// tool, or a timeout before it reported.
    Unavailable {
        reason: String,
    },
}

impl Outcome {
    pub(crate) fn as_str(&self) -> &'static str {
        match self {
            Self::Passed => "passed",
            Self::Failed { .. } => "failed",
            Self::Unavailable { .. } => "error",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Validation {
    pub(crate) command: String,
    pub(crate) outcome: Outcome,
    /// stdout then stderr, cut to the configured tail.
    pub(crate) output: String,
}

impl Validation {
    /// Why the command keeps the goal from being done, unless it passed.
    pub(crate) fn failure(&self) -> Option<GoalReason> {
        let command = self.command.clone();
        match &self.outcome {
            Outcome::Passed => None,
            Outcome::Failed { exit_code } => Some(GoalReason::ValidationFailed {
                command,
                exit_code: *exit_code,
            }),
            Outcome::Unavailable { reason } => Some(GoalReason::ValidationUnavailable {
                command,
                error: reason.clone(),
            }),
        }
    }

    /// One line saying how the command ended.
    pub(crate) fn summary(&self) -> String {
        self.failure().map_or_else(
            || format!("The validation command `{}` passed.", self.command),
            |failure| failure.to_string(),
        )
    }

    /// The summary followed by the output, for the agent or the check.
    pub(crate) fn report(&self) -> String {
        if self.output.trim().is_empty() {
            return format!("{} It printed nothing.", self.summary());
        }
        format!("{} Its output:\n```\n{}\n```", self.summary(), self.output)
    }
}

fn clip_tail(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    let tail: String = text.chars().skip(count - max).collect();
    format!("…{tail}")
}

/// Read an exec tool result into an outcome and its output.
pub(crate) fn from_exec_result(
    command: &str,
    result: &Value,
    max_output_chars: usize,
) -> Validation {
    let text = |key: &str| result.get(key).and_then(Value::as_str).unwrap_or_default();
    let (stdout, stderr) = (text("stdout").trim_end(), text("stderr").trim_end());
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout.to_string(),
        _ => stderr.to_string(),
    };
    let outcome = match result
        .get("exit_code")
        .and_then(Value::as_i64)
        .map(|code| i32::try_from(code).unwrap_or(i32::MIN))
    {
        Some(0) => Outcome::Passed,
        Some(exit_code) => Outcome::Failed { exit_code },
        None => Outcome::Unavailable {
            reason: "the command reported no exit code".into(),
        },
    };
    Validation {
        command: command.to_string(),
        outcome,
        output: clip_tail(&combined, max_output_chars),
    }
}

fn unavailable(command: &str, reason: impl Into<String>) -> Validation {
    Validation {
        command: command.to_string(),
        outcome: Outcome::Unavailable {
            reason: reason.into(),
        },
        output: String::new(),
    }
}

/// Run a goal's validation command for a session.
#[tracing::instrument(skip(command))]
pub(crate) async fn run(
    session_key: &str,
    command: &str,
    timeout_secs: u64,
    max_output_chars: usize,
) -> Validation {
    let Some(registry) = TOOLS.get() else {
        return unavailable(command, "commands are not available yet");
    };
    let Some(exec) = registry.read().await.get("exec") else {
        return unavailable(command, "the exec tool is turned off");
    };
    let params = json!({
        "command": command,
        "timeout": timeout_secs,
        "_session_key": session_key,
    });
    let limit = Duration::from_secs(timeout_secs).saturating_add(APPROVAL_GRACE);
    let validation = match tokio::time::timeout(limit, exec.execute(params)).await {
        Ok(Ok(result)) => from_exec_result(command, &result, max_output_chars),
        Ok(Err(error)) => unavailable(command, error.to_string()),
        Err(_) => unavailable(command, format!("no result after {}s", limit.as_secs())),
    };
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        antre_metrics::goals::VALIDATIONS_TOTAL,
        "result" => validation.outcome.as_str()
    )
    .increment(1);
    validation
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_decide_the_outcome() {
        let passed = from_exec_result(
            "cargo test",
            &json!({"exit_code": 0, "stdout": "ok\n", "stderr": ""}),
            100,
        );
        assert_eq!(passed.outcome, Outcome::Passed);
        assert_eq!(passed.output, "ok");

        let failed = from_exec_result(
            "cargo test",
            &json!({"exit_code": 101, "stdout": "running 2 tests", "stderr": "1 failed"}),
            100,
        );
        assert_eq!(failed.outcome, Outcome::Failed { exit_code: 101 });
        assert_eq!(failed.output, "running 2 tests\n1 failed");
        assert!(failed.summary().contains("failed (exit 101)"));

        let odd = from_exec_result("x", &json!({"stdout": "?"}), 100);
        assert!(matches!(odd.outcome, Outcome::Unavailable { .. }));
    }

    #[test]
    fn output_keeps_the_tail() {
        let long = "a".repeat(50) + "END";
        let result = from_exec_result("x", &json!({"exit_code": 1, "stdout": long}), 10);
        assert_eq!(result.output, "…aaaaaaaEND");
    }

    #[test]
    fn reports_carry_the_output_or_say_there_was_none() {
        let quiet = from_exec_result("true", &json!({"exit_code": 0}), 10);
        assert!(quiet.report().ends_with("It printed nothing."));
        let loud = from_exec_result("false", &json!({"exit_code": 1, "stderr": "boom"}), 10);
        assert!(loud.report().contains("```\nboom\n```"));
        let refused = unavailable("rm -rf x", "plan mode is read-only");
        assert_eq!(refused.outcome.as_str(), "error");
        assert!(refused.summary().contains("could not run: plan mode"));
    }

    #[tokio::test]
    async fn without_a_registry_the_command_cannot_run() {
        if TOOLS.get().is_some() {
            return;
        }
        let validation = run("main", "true", 5, 100).await;
        assert!(matches!(validation.outcome, Outcome::Unavailable { .. }));
    }
}
