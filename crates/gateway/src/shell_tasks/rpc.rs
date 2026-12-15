//! `shell_tasks.list`, `shell_tasks.output`, `shell_tasks.stop` and
//! `shell_tasks.background`, for the web UI.

use serde_json::{Value, json};

use super::runner::{stop_and_announce, tasks};

/// Most output one `shell_tasks.output` call returns.
const MAX_OUTPUT_BYTES: usize = 128 * 1024;

fn id_param(params: &Value) -> Result<&str, String> {
    params
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing 'id' parameter".to_string())
}

/// `shell_tasks.list`: the tasks of `sessionKey`, newest first.
pub(crate) fn list(params: &Value) -> Result<Value, String> {
    let session_key = params
        .get("sessionKey")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing 'sessionKey' parameter".to_string())?;
    Ok(json!({ "tasks": tasks().list(Some(session_key)) }))
}

/// `shell_tasks.output`: a task with its output from `since`.
pub(crate) fn output(params: &Value) -> Result<Value, String> {
    let id = id_param(params)?;
    let since = params.get("since").and_then(Value::as_u64).unwrap_or(0);
    let task = tasks()
        .get(id)
        .ok_or_else(|| format!("no background command {id}"))?;
    let slice = tasks()
        .read(id, since, MAX_OUTPUT_BYTES)
        .ok_or_else(|| format!("no background command {id}"))?;
    Ok(json!({
        "task": task,
        "output": slice.output,
        "next": slice.next,
        "skipped": slice.skipped,
    }))
}

/// `shell_tasks.background`: send the command an `exec` call (`toolCallId`)
/// is waiting for to the background, as when its wait runs out.
pub(crate) fn background(params: &Value) -> Result<Value, String> {
    let text = |key: &str| {
        params
            .get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| format!("missing '{key}' parameter"))
    };
    let (session_key, tool_call_id) = (text("sessionKey")?, text("toolCallId")?);
    if !tasks().request_background(session_key, tool_call_id) {
        return Err("that command is not running in the foreground".into());
    }
    Ok(json!({ "ok": true }))
}

/// `shell_tasks.stop`: stop a running task and tell its session.
pub(crate) fn stop(params: &Value) -> Result<Value, String> {
    let id = id_param(params)?;
    let task = match stop_and_announce(id) {
        Some(task) => task,
        None => tasks()
            .get(id)
            .ok_or_else(|| format!("no background command {id}"))?,
    };
    Ok(json!({ "task": task }))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_tray_lists_reads_and_stops_tasks() {
        let task = tasks().register("rpc-session", "make test").unwrap();
        tasks().append(&task.id, b"running 4 tests\n");

        let listed = list(&json!({"sessionKey": "rpc-session"})).unwrap();
        assert_eq!(listed["tasks"][0]["command"], "make test");
        assert!(list(&json!({})).is_err());

        let read = output(&json!({"id": task.id, "since": 8})).unwrap();
        assert_eq!(read["output"], "4 tests\n");
        assert!(output(&json!({"id": "sh-missing"})).is_err());

        let stopped = stop(&json!({"id": task.id})).unwrap();
        assert_eq!(stopped["task"]["status"], "stopped");
        let again = stop(&json!({"id": task.id})).unwrap();
        assert_eq!(again["task"]["status"], "stopped");
        assert!(stop(&json!({})).is_err());
    }

    #[test]
    fn only_a_running_foreground_command_can_be_sent_to_the_background() {
        let (_, _asked) = tasks().register_attached("rpc-bg", "make", Some("call-bg"));
        assert!(background(&json!({"sessionKey": "rpc-bg", "toolCallId": "call-bg"})).is_ok());
        assert!(background(&json!({"sessionKey": "rpc-bg", "toolCallId": "call-x"})).is_err());
        assert!(background(&json!({"sessionKey": "rpc-bg"})).is_err());
    }
}
