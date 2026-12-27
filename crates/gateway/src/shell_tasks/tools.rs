//! `shell_output` and `shell_stop`: the agent's view of its background
//! commands.

use std::time::Duration;

use {
    antre_agents::tool_registry::AgentTool,
    async_trait::async_trait,
    serde_json::{Value, json},
};

use super::{
    runner::tasks,
    store::{Ending, TaskStatus, TaskView},
};

/// Longest a `shell_output` call may wait for new output.
const MAX_WAIT_SECS: u64 = 600;
const DEFAULT_MAX_CHARS: usize = 20_000;
const MAX_MAX_CHARS: usize = 100_000;

fn session_of(params: &Value) -> Option<&str> {
    params.get("_session_key").and_then(Value::as_str)
}

/// The task named by `task_id`, if it belongs to the calling session.
fn owned_task(params: &Value) -> anyhow::Result<TaskView> {
    let id = params
        .get("task_id")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow::anyhow!("missing 'task_id' parameter"))?;
    tasks()
        .get(id)
        .filter(|task| session_of(params).is_none_or(|key| key == task.session_key))
        .ok_or_else(|| anyhow::anyhow!("no background command {id} in this session"))
}

pub(crate) struct ShellOutputTool;

#[async_trait]
impl AgentTool for ShellOutputTool {
    fn name(&self) -> &str {
        "shell_output"
    }

    fn description(&self) -> &str {
        "Read the output of a command started with exec background: true. Pass the `next` \
         offset of the previous call as `since` to get only new output. With `wait_secs` it \
         waits for new output, for a line containing `until`, or for the command to end, \
         whichever comes first: use it to watch a build or wait for a server to be ready. \
         Without task_id it lists this session's background commands."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "task_id": { "type": "string", "description": "The id exec returned." },
                "since": { "type": "integer", "description": "Output offset to read from (default 0)." },
                "wait_secs": {
                    "type": "integer",
                    "description": format!("Wait up to this long for new output or the end (max {MAX_WAIT_SECS}).")
                },
                "until": { "type": "string", "description": "With wait_secs: wait for output containing this text." },
                "max_chars": { "type": "integer", "description": format!("Most output to return (default {DEFAULT_MAX_CHARS}).") }
            }
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        if params.get("task_id").is_none() {
            return Ok(json!({ "tasks": tasks().list(session_of(&params)) }));
        }
        let task = owned_task(&params)?;
        let since = params.get("since").and_then(Value::as_u64).unwrap_or(0);
        let wait = params
            .get("wait_secs")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .min(MAX_WAIT_SECS);
        if wait > 0 {
            let until = params
                .get("until")
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty());
            tasks()
                .wait(&task.id, since, until, Duration::from_secs(wait))
                .await;
        }
        let max_chars = params
            .get("max_chars")
            .and_then(Value::as_u64)
            .and_then(|max| usize::try_from(max).ok())
            .unwrap_or(DEFAULT_MAX_CHARS)
            .clamp(1, MAX_MAX_CHARS);
        let slice = tasks()
            .read(&task.id, since, max_chars)
            .ok_or_else(|| anyhow::anyhow!("background command {} is gone", task.id))?;
        let task = tasks().get(&task.id).unwrap_or(task);
        if task.status != TaskStatus::Running {
            tasks().mark_ending_seen(&task.id);
        }
        Ok(json!({
            "task": task,
            "output": slice.output,
            "next": slice.next,
            "skipped": slice.skipped,
        }))
    }
}

pub(crate) struct ShellStopTool;

#[async_trait]
impl AgentTool for ShellStopTool {
    fn name(&self) -> &str {
        "shell_stop"
    }

    fn description(&self) -> &str {
        "Stop a command started with exec background: true."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "task_id": { "type": "string", "description": "The id exec returned." }
            },
            "required": ["task_id"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let task = owned_task(&params)?;
        let task = tasks().finish(&task.id, Ending::Stopped).unwrap_or(task);
        Ok(json!({ "task": task }))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn output_is_read_and_waited_on_per_session() {
        let task = tasks().register("tools-a", "npm run dev").unwrap();
        tasks().append(&task.id, b"ready on :3000\n");

        let read = ShellOutputTool
            .execute(json!({"task_id": task.id, "_session_key": "tools-a"}))
            .await
            .unwrap();
        assert_eq!(read["output"], "ready on :3000\n");
        assert_eq!(read["task"]["status"], "running");
        let next = read["next"].as_u64().unwrap();

        let waited = ShellOutputTool
            .execute(json!({
                "task_id": task.id, "_session_key": "tools-a", "since": next, "wait_secs": 1
            }))
            .await
            .unwrap();
        assert_eq!(waited["output"], "");

        let foreign = ShellOutputTool
            .execute(json!({"task_id": task.id, "_session_key": "tools-b"}))
            .await;
        assert!(foreign.is_err(), "another session cannot read it");

        let listed = ShellOutputTool
            .execute(json!({"_session_key": "tools-a"}))
            .await
            .unwrap();
        assert_eq!(listed["tasks"][0]["id"], task.id.as_str());

        let stopped = ShellStopTool
            .execute(json!({"task_id": task.id, "_session_key": "tools-a"}))
            .await
            .unwrap();
        assert_eq!(stopped["task"]["status"], "stopped");
        assert!(
            ShellStopTool
                .execute(json!({"_session_key": "tools-a"}))
                .await
                .is_err()
        );
    }
}
