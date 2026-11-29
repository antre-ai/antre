//! Durable delegation: the background sub-agent runtime shared by the
//! `spawn_agent` tool, startup recovery and the `delegation.*` RPCs.

use std::sync::{Arc, OnceLock};

use {
    antre_tools::{
        spawn_agent::SpawnAgentTool,
        spawn_agent_tasks::{SpawnTask, SpawnTaskStore},
    },
    serde_json::{Value, json},
    time::OffsetDateTime,
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

/// Event the web UI listens to for task changes.
pub const UPDATED_EVENT: &str = "delegation.updated";
/// Transcript steps returned by `delegation.get` unless asked otherwise.
const DEFAULT_TRANSCRIPT_STEPS: u32 = 200;
const MAX_TRANSCRIPT_STEPS: u32 = 1_000;

static STORE: OnceLock<Arc<SpawnTaskStore>> = OnceLock::new();
static TOOL: OnceLock<SpawnAgentTool> = OnceLock::new();

/// Keep the task store for the RPCs. Set once at startup.
pub(crate) fn install_store(store: Arc<SpawnTaskStore>) {
    let _ = STORE.set(store);
}

/// Keep the spawn tool to resume and rerun tasks. Only set when a model
/// supports tools.
pub(crate) fn install_tool(tool: SpawnAgentTool) {
    let _ = TOOL.set(tool);
}

fn store() -> Result<&'static Arc<SpawnTaskStore>, String> {
    STORE
        .get()
        .ok_or_else(|| "background tasks are not available".to_string())
}

fn tool() -> Result<&'static SpawnAgentTool, String> {
    TOOL.get()
        .ok_or_else(|| "background tasks cannot run: no model supports tools".to_string())
}

/// Tell connected clients a task changed.
pub(crate) fn broadcast_change(state: &Arc<GatewayState>, task: &SpawnTask) {
    let state = Arc::clone(state);
    let payload = json!({ "task": task.status_json(OffsetDateTime::now_utc()) });
    tokio::spawn(async move {
        broadcast(&state, UPDATED_EVENT, payload, BroadcastOpts::default()).await;
    });
}

/// After a restart: resume interrupted tasks and post outcomes that never
/// reached their parent session. Runs once the chat service exists.
pub(crate) async fn recover(state: &Arc<GatewayState>) {
    // Without a tool-capable model nothing can resume; interrupted tasks
    // keep their state until a later start has one.
    let Ok(tool) = tool() else {
        return;
    };
    let config = state.config();
    if !tool.task_store().is_persistent() {
        return;
    }
    tool.recover(
        config.delegation.resume_on_restart,
        config.delegation.max_attempts,
    )
    .await;
}

/// `delegation.list`: tasks of one session (`sessionKey`), or all of them.
pub(crate) async fn list(params: &Value) -> Result<Value, String> {
    let store = store()?;
    let now = OffsetDateTime::now_utc();
    let tasks = match params.get("sessionKey").and_then(Value::as_str) {
        Some(key) => store.list_tasks(Some(key)).await,
        None => store.list_all().await,
    };
    Ok(json!({
        "persistent": store.is_persistent(),
        "tasks": tasks.iter().map(|task| task.status_json(now)).collect::<Vec<_>>(),
    }))
}

fn task_id(params: &Value) -> Result<&str, String> {
    params
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| "missing 'id'".to_string())
}

/// `delegation.get`: one task with its result and transcript.
pub(crate) async fn get(params: &Value) -> Result<Value, String> {
    let store = store()?;
    let id = task_id(params)?;
    let task = store
        .get(id)
        .await
        .ok_or_else(|| format!("task not found: {id}"))?;
    let limit = params
        .get("limit")
        .and_then(Value::as_u64)
        .and_then(|limit| u32::try_from(limit).ok())
        .unwrap_or(DEFAULT_TRANSCRIPT_STEPS)
        .clamp(1, MAX_TRANSCRIPT_STEPS);
    let transcript = store.transcript(id, limit).await;
    Ok(json!({
        "task": task.result_json(OffsetDateTime::now_utc()),
        "transcript": transcript,
    }))
}

/// `delegation.cancel`: stop a running task.
pub(crate) async fn cancel(params: &Value) -> Result<Value, String> {
    store()?
        .cancel_unchecked(task_id(params)?)
        .await
        .map_err(|error| error.to_string())
}

/// `delegation.rerun`: run a failed or cancelled task again.
pub(crate) async fn rerun(params: &Value) -> Result<Value, String> {
    let task = tool()?
        .rerun(task_id(params)?)
        .await
        .map_err(|error| error.to_string())?;
    Ok(json!({ "task": task.status_json(OffsetDateTime::now_utc()) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_ids_are_required() {
        assert_eq!(task_id(&json!({ "id": "t1" })), Ok("t1"));
        assert!(task_id(&json!({})).is_err());
        assert!(task_id(&json!({ "id": "" })).is_err());
    }
}
