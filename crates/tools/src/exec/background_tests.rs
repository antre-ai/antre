#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The background side of exec: the live output tap and `background: true`.

use super::*;

fn collecting_tap() -> (OutputTap, Arc<std::sync::Mutex<String>>) {
    let seen = Arc::new(std::sync::Mutex::new(String::new()));
    let sink = Arc::clone(&seen);
    let tap: OutputTap = Arc::new(move |bytes: &[u8]| {
        sink.lock()
            .unwrap_or_else(|e| e.into_inner())
            .push_str(&String::from_utf8_lossy(bytes));
    });
    (tap, seen)
}

#[test]
fn redacting_tap_masks_secrets_split_across_reads() {
    let (tap, seen) = collecting_tap();
    let mut redacting = RedactingTap::new(tap, Arc::new(vec!["hunter2".to_string()]));
    redacting.feed(b"token=hun");
    assert_eq!(*seen.lock().unwrap(), "", "a partial line is held back");
    redacting.feed(b"ter2\nnext");
    assert_eq!(*seen.lock().unwrap(), "token=[REDACTED]\n");
    redacting.flush();
    assert_eq!(*seen.lock().unwrap(), "token=[REDACTED]\nnext");
}

#[cfg(unix)]
#[tokio::test]
async fn output_tap_follows_a_command_and_hides_its_secrets() {
    let (tap, seen) = collecting_tap();
    let opts = ExecOpts {
        env: vec![("TOKEN".into(), "s3cr3t-value".into())],
        ..Default::default()
    };
    let result = OUTPUT_TAP
        .scope(
            tap,
            exec_command("echo one; echo \"$TOKEN\" >&2; echo two", &opts),
        )
        .await
        .unwrap();
    assert_eq!(result.exit_code, 0);
    let seen = seen.lock().unwrap().clone();
    assert!(seen.contains("one\n") && seen.contains("two\n"), "{seen}");
    assert!(
        seen.contains("[REDACTED]") && !seen.contains("s3cr3t-value"),
        "{seen}"
    );
}

struct RecordingBackground(std::sync::Mutex<Vec<serde_json::Value>>);

/// Takes every waited-for command and answers for it.
struct AttachingBackground(std::sync::Mutex<Vec<Duration>>);

impl BackgroundExec for AttachingBackground {
    fn start(&self, _params: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        anyhow::bail!("not used")
    }

    fn run_attached(&self, _params: &serde_json::Value, wait: Duration) -> Option<AttachedRun> {
        self.0.lock().unwrap().push(wait);
        Some(Box::pin(async {
            Ok(serde_json::json!({ "task_id": "sh-2", "status": "running" }))
        }))
    }
}

#[tokio::test]
async fn waited_for_commands_go_through_the_runner_with_their_timeout() {
    let runner = Arc::new(AttachingBackground(std::sync::Mutex::new(Vec::new())));
    let tool = ExecTool::default().with_background(Arc::clone(&runner) as Arc<dyn BackgroundExec>);
    let moved = tool
        .execute(serde_json::json!({ "command": "sleep 100", "timeout": 5 }))
        .await
        .unwrap();
    assert_eq!(moved["task_id"], "sh-2");
    let defaulted = tool
        .execute(serde_json::json!({ "command": "sleep 100" }))
        .await
        .unwrap();
    assert_eq!(defaulted["task_id"], "sh-2");
    assert_eq!(*runner.0.lock().unwrap(), vec![
        Duration::from_secs(5),
        tool.default_timeout
    ]);
    let description = tool.parameters_schema()["properties"]["timeout"]["description"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(description.contains("background"), "{description}");
}

#[cfg(unix)]
#[tokio::test]
async fn a_runner_that_declines_leaves_the_command_to_the_tool() {
    let runner = Arc::new(RecordingBackground(std::sync::Mutex::new(Vec::new())));
    let tool = ExecTool::default().with_background(Arc::clone(&runner) as Arc<dyn BackgroundExec>);
    let result = tool
        .execute(serde_json::json!({ "command": "echo inline" }))
        .await
        .unwrap();
    assert_eq!(result["stdout"].as_str().map(str::trim), Some("inline"));
}

#[cfg(unix)]
#[tokio::test]
async fn the_run_signals_when_the_command_starts() {
    let started = Arc::new(tokio::sync::Notify::new());
    let tool = ExecTool::default();
    let result = RUN_STARTED
        .scope(
            Arc::clone(&started),
            tool.execute(serde_json::json!({ "command": "echo go" })),
        )
        .await
        .unwrap();
    assert_eq!(result["stdout"].as_str().map(str::trim), Some("go"));
    tokio::time::timeout(Duration::from_secs(1), started.notified())
        .await
        .expect("the start was signalled");
}

impl BackgroundExec for RecordingBackground {
    fn start(&self, params: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(params);
        Ok(serde_json::json!({ "task_id": "sh-1", "status": "running" }))
    }
}

#[tokio::test]
async fn background_commands_go_to_the_background_runner() {
    let plain = ExecTool::default();
    assert!(
        plain.parameters_schema()["properties"]
            .get("background")
            .is_none()
    );
    let refused = plain
        .execute(serde_json::json!({ "command": "true", "background": true }))
        .await;
    assert!(refused.is_err());

    let runner = Arc::new(RecordingBackground(std::sync::Mutex::new(Vec::new())));
    let tool = ExecTool::default().with_background(Arc::clone(&runner) as Arc<dyn BackgroundExec>);
    assert!(
        tool.parameters_schema()["properties"]
            .get("background")
            .is_some()
    );
    let started = tool
        .execute(serde_json::json!({ "command": "sleep 100", "background": true }))
        .await
        .unwrap();
    assert_eq!(started["task_id"], "sh-1");
    assert_eq!(runner.0.lock().unwrap().len(), 1);
}

#[cfg(unix)]
#[tokio::test]
async fn the_background_run_itself_executes_with_a_longer_timeout_cap() {
    assert_eq!(BACKGROUND_RUN_PARAM, "_background_task");
    let runner = Arc::new(RecordingBackground(std::sync::Mutex::new(Vec::new())));
    let tool = ExecTool::default().with_background(Arc::clone(&runner) as Arc<dyn BackgroundExec>);
    let result = tool
        .execute(serde_json::json!({
            "command": "echo ran",
            "background": true,
            "_background_task": true,
            "timeout": MAX_BACKGROUND_TIMEOUT_SECS + 10,
        }))
        .await
        .unwrap();
    assert_eq!(result["stdout"].as_str().map(str::trim), Some("ran"));
    assert!(runner.0.lock().unwrap().is_empty());
}
