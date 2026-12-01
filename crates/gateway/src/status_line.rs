//! Status line under the composer: runs `[status_line] command` with Claude
//! Code's `statusLine` JSON on stdin and returns its stdout rows.

use std::{path::Path, process::Stdio, time::Duration};

use {
    serde::Serialize,
    tokio::io::{AsyncReadExt, AsyncWriteExt},
};

/// Stdout kept from one run; the rest is dropped.
const MAX_OUTPUT_BYTES: u64 = 16 * 1024;

/// Rows kept from one run.
const MAX_ROWS: usize = 20;

/// Claude Code's fixed threshold, whatever the model's context window.
const LARGE_CONTEXT_TOKENS: u64 = 200_000;

/// The JSON a status line command reads on stdin. Field names follow Claude
/// Code so existing scripts work unchanged.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StatusLineInput {
    pub hook_event_name: &'static str,
    pub session_id: String,
    pub session_name: Option<String>,
    /// Antre keeps transcripts in its database, not in a file.
    pub transcript_path: Option<String>,
    pub cwd: String,
    pub model: ModelInfo,
    pub workspace: WorkspaceInfo,
    pub version: String,
    pub output_style: OutputStyleInfo,
    pub cost: CostInfo,
    pub context_window: ContextWindowInfo,
    pub exceeds_200k_tokens: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ModelInfo {
    pub id: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WorkspaceInfo {
    pub current_dir: String,
    pub project_dir: String,
    pub added_dirs: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OutputStyleInfo {
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CostInfo {
    pub total_cost_usd: f64,
    pub total_duration_ms: u64,
    /// Not tracked; always 0.
    pub total_api_duration_ms: u64,
    /// Not tracked; always 0.
    pub total_lines_added: u64,
    /// Not tracked; always 0.
    pub total_lines_removed: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ContextWindowInfo {
    pub total_input_tokens: u64,
    pub total_output_tokens: u64,
    pub context_window_size: Option<u64>,
    pub used_percentage: Option<f64>,
    pub remaining_percentage: Option<f64>,
}

/// What the gateway knows about a session, gathered before building the input.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionFacts {
    pub session_key: String,
    pub label: Option<String>,
    pub model: Option<String>,
    pub mode_name: Option<String>,
    pub project_dir: Option<String>,
    pub fallback_dir: String,
    pub created_at_ms: u64,
    pub now_ms: u64,
    pub total_cost_usd: f64,
    pub total_input_tokens: u64,
    pub total_output_tokens: u64,
    /// Input tokens of the latest request, cache included.
    pub last_request_input_tokens: u64,
    pub context_window: Option<u64>,
}

impl StatusLineInput {
    #[must_use]
    pub fn from_facts(facts: SessionFacts, version: &str) -> Self {
        let dir = facts.project_dir.unwrap_or(facts.fallback_dir);
        let used_percentage = facts
            .context_window
            .filter(|window| *window > 0)
            .map(|window| percentage(facts.last_request_input_tokens, window));
        let display_name = facts.model.as_deref().map(display_model_name);
        Self {
            hook_event_name: "Status",
            session_id: facts.session_key,
            session_name: facts.label,
            transcript_path: None,
            cwd: dir.clone(),
            model: ModelInfo {
                id: facts.model,
                display_name,
            },
            workspace: WorkspaceInfo {
                current_dir: dir.clone(),
                project_dir: dir,
                added_dirs: Vec::new(),
            },
            version: version.to_string(),
            output_style: OutputStyleInfo {
                name: facts.mode_name.unwrap_or_else(|| "default".to_string()),
            },
            cost: CostInfo {
                total_cost_usd: facts.total_cost_usd,
                total_duration_ms: facts.now_ms.saturating_sub(facts.created_at_ms),
                total_api_duration_ms: 0,
                total_lines_added: 0,
                total_lines_removed: 0,
            },
            context_window: ContextWindowInfo {
                total_input_tokens: facts.total_input_tokens,
                total_output_tokens: facts.total_output_tokens,
                context_window_size: facts.context_window,
                used_percentage,
                remaining_percentage: used_percentage.map(|used| (100.0 - used).max(0.0)),
            },
            exceeds_200k_tokens: facts.last_request_input_tokens > LARGE_CONTEXT_TOKENS,
        }
    }
}

fn percentage(part: u64, whole: u64) -> f64 {
    // Token counts stay far below 2^53, so the conversions are exact.
    #[allow(clippy::cast_precision_loss)]
    let ratio = part as f64 / whole as f64;
    (ratio * 100.0).min(100.0)
}

/// `anthropic::claude-opus-5-5@reasoning-high` shows as `claude-opus-5-5`.
fn display_model_name(model: &str) -> String {
    let base = model.split_once('@').map_or(model, |(base, _)| base);
    base.rsplit_once("::")
        .map_or(base, |(_, name)| name)
        .to_string()
}

/// Why a run produced no rows.
#[derive(Debug, thiserror::Error)]
pub enum StatusLineError {
    #[error("failed to start: {0}")]
    Spawn(std::io::Error),
    #[error("failed to read output: {0}")]
    Io(std::io::Error),
    #[error("timed out")]
    Timeout,
    #[error("exited with {0}")]
    Failed(std::process::ExitStatus),
}

/// Run `command` with `input` on stdin and return its stdout rows. Like Claude
/// Code, output is shown only when the command exits successfully.
pub async fn run_status_command(
    command: &str,
    input: &str,
    cwd: Option<&Path>,
    columns: Option<u16>,
    timeout: Duration,
) -> Result<Vec<String>, StatusLineError> {
    let mut cmd = antre_common::shell::shell_command(command);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(dir) = cwd.filter(|dir| dir.is_dir()) {
        cmd.current_dir(dir);
    }
    if let Some(columns) = columns {
        cmd.env("COLUMNS", columns.to_string());
    }
    let mut child = cmd.spawn().map_err(StatusLineError::Spawn)?;

    let run = async {
        if let Some(mut stdin) = child.stdin.take() {
            // A script that never reads stdin closes the pipe early; that is fine.
            let _ = stdin.write_all(input.as_bytes()).await;
        }
        let mut output = Vec::new();
        if let Some(stdout) = child.stdout.take() {
            stdout
                .take(MAX_OUTPUT_BYTES)
                .read_to_end(&mut output)
                .await
                .map_err(StatusLineError::Io)?;
        }
        let status = child.wait().await.map_err(StatusLineError::Io)?;
        Ok::<_, StatusLineError>((status, output))
    };
    let (status, output) = tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| StatusLineError::Timeout)??;
    if !status.success() {
        return Err(StatusLineError::Failed(status));
    }
    Ok(rows(&String::from_utf8_lossy(&output)))
}

fn rows(output: &str) -> Vec<String> {
    let mut rows: Vec<String> = output
        .lines()
        .map(|line| line.trim_end_matches('\r').to_string())
        .take(MAX_ROWS)
        .collect();
    while rows.last().is_some_and(|row| row.trim().is_empty()) {
        rows.pop();
    }
    rows
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn facts() -> SessionFacts {
        SessionFacts {
            session_key: "session:abc".into(),
            label: Some("Refactor".into()),
            model: Some("anthropic::claude-opus-5-5@reasoning-high".into()),
            mode_name: Some("Explanatory".into()),
            project_dir: Some("/work/repo".into()),
            fallback_dir: "/data".into(),
            created_at_ms: 1_000,
            now_ms: 61_000,
            total_cost_usd: 0.25,
            total_input_tokens: 300_000,
            total_output_tokens: 4_000,
            last_request_input_tokens: 50_000,
            context_window: Some(200_000),
        }
    }

    #[test]
    fn input_uses_claude_code_field_names() {
        let input = StatusLineInput::from_facts(facts(), "20261201.01");
        let json = serde_json::to_value(&input).unwrap();
        assert_eq!(json["session_id"], "session:abc");
        assert_eq!(json["session_name"], "Refactor");
        assert_eq!(json["cwd"], "/work/repo");
        assert_eq!(json["workspace"]["current_dir"], "/work/repo");
        assert_eq!(json["workspace"]["project_dir"], "/work/repo");
        assert_eq!(
            json["model"]["id"],
            "anthropic::claude-opus-5-5@reasoning-high"
        );
        assert_eq!(json["model"]["display_name"], "claude-opus-5-5");
        assert_eq!(json["output_style"]["name"], "Explanatory");
        assert_eq!(json["version"], "20261201.01");
        assert_eq!(json["cost"]["total_cost_usd"], 0.25);
        assert_eq!(json["cost"]["total_duration_ms"], 60_000);
        assert_eq!(json["context_window"]["total_input_tokens"], 300_000);
        assert_eq!(json["context_window"]["context_window_size"], 200_000);
        assert_eq!(json["context_window"]["used_percentage"], 25.0);
        assert_eq!(json["context_window"]["remaining_percentage"], 75.0);
        assert_eq!(json["exceeds_200k_tokens"], false);
        assert!(json["transcript_path"].is_null());
    }

    #[test]
    fn missing_facts_fall_back() {
        let input = StatusLineInput::from_facts(
            SessionFacts {
                session_key: "main".into(),
                fallback_dir: "/data".into(),
                last_request_input_tokens: 250_000,
                ..Default::default()
            },
            "dev",
        );
        assert_eq!(input.cwd, "/data");
        assert_eq!(input.output_style.name, "default");
        assert!(input.model.id.is_none());
        assert!(input.context_window.used_percentage.is_none());
        assert!(input.exceeds_200k_tokens);
    }

    #[test]
    fn rows_drop_trailing_blank_lines_and_cap_count() {
        assert_eq!(rows("a\r\nb\n\n"), vec!["a", "b"]);
        assert_eq!(rows(&"x\n".repeat(50)).len(), MAX_ROWS);
        assert!(rows("").is_empty());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn command_reads_stdin_and_sees_columns() {
        let rows = run_status_command(
            r#"read -r line; echo "got:$line"; printf '\033[32mcols:%s\033[0m\n' "$COLUMNS""#,
            "{\"session_id\":\"s\"}\n",
            None,
            Some(80),
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(rows, vec![
            "got:{\"session_id\":\"s\"}".to_string(),
            "\u{1b}[32mcols:80\u{1b}[0m".to_string(),
        ]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn failures_and_timeouts_give_no_rows() {
        let failed =
            run_status_command("echo nope; exit 3", "", None, None, Duration::from_secs(5))
                .await
                .unwrap_err();
        assert!(matches!(failed, StatusLineError::Failed(_)), "{failed}");
        let slow = run_status_command("sleep 5", "", None, None, Duration::from_millis(100))
            .await
            .unwrap_err();
        assert!(matches!(slow, StatusLineError::Timeout), "{slow}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn runs_in_the_given_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let rows = run_status_command("pwd", "", Some(tmp.path()), None, Duration::from_secs(5))
            .await
            .unwrap();
        let expected = tmp.path().canonicalize().unwrap();
        assert_eq!(Path::new(&rows[0]).canonicalize().unwrap(), expected);
    }
}
