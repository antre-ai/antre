//! Tools to follow background `spawn_agent` tasks: status, result, list and
//! cancel. Task state lives in [`crate::spawn_task_store`].

use std::sync::Arc;

use {antre_agents::tool_registry::AgentTool, async_trait::async_trait, serde_json::Value};

use crate::{error::Error, params::str_param};

pub use crate::spawn_task_store::{
    OnTaskChange, SpawnTask, SpawnTaskRetention, SpawnTaskStatus, SpawnTaskStore, SpawnTaskUpdate,
};

#[derive(Clone)]
pub struct SpawnStatusTool {
    store: Arc<SpawnTaskStore>,
}

impl SpawnStatusTool {
    pub fn new(store: Arc<SpawnTaskStore>) -> Self {
        Self { store }
    }
}

#[async_trait]
impl AgentTool for SpawnStatusTool {
    fn name(&self) -> &str {
        "spawn_status"
    }

    fn description(&self) -> &str {
        "Check the status of a non-blocking spawn_agent task."
    }

    fn parameters_schema(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "task_id": {
                    "type": "string",
                    "description": "Task ID returned by spawn_agent with nonblocking=true."
                }
            },
            "required": ["task_id"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let id = str_param(&params, "task_id")
            .ok_or_else(|| Error::message("missing required parameter: task_id"))?;
        let session_key = str_param(&params, "_session_key");
        Ok(self.store.status(id, session_key).await?)
    }
}

#[derive(Clone)]
pub struct SpawnResultTool {
    store: Arc<SpawnTaskStore>,
}

impl SpawnResultTool {
    pub fn new(store: Arc<SpawnTaskStore>) -> Self {
        Self { store }
    }
}

#[async_trait]
impl AgentTool for SpawnResultTool {
    fn name(&self) -> &str {
        "spawn_result"
    }

    fn description(&self) -> &str {
        "Fetch the result of a non-blocking spawn_agent task. Returns the current state; check status before using text because running tasks have no final text yet."
    }

    fn parameters_schema(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "task_id": {
                    "type": "string",
                    "description": "Task ID returned by spawn_agent with nonblocking=true."
                }
            },
            "required": ["task_id"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let id = str_param(&params, "task_id")
            .ok_or_else(|| Error::message("missing required parameter: task_id"))?;
        let session_key = str_param(&params, "_session_key");
        Ok(self.store.result(id, session_key).await?)
    }
}

#[derive(Clone)]
pub struct SpawnListTool {
    store: Arc<SpawnTaskStore>,
}

impl SpawnListTool {
    pub fn new(store: Arc<SpawnTaskStore>) -> Self {
        Self { store }
    }
}

#[async_trait]
impl AgentTool for SpawnListTool {
    fn name(&self) -> &str {
        "spawn_list"
    }

    fn description(&self) -> &str {
        "List all non-blocking spawn_agent tasks visible to the current session. Useful for recovering task IDs after context loss."
    }

    fn parameters_schema(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {},
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let session_key = str_param(&params, "_session_key");
        let tasks = self.store.list(session_key).await;
        Ok(serde_json::json!({ "tasks": tasks }))
    }
}

#[derive(Clone)]
pub struct SpawnCancelTool {
    store: Arc<SpawnTaskStore>,
}

impl SpawnCancelTool {
    pub fn new(store: Arc<SpawnTaskStore>) -> Self {
        Self { store }
    }
}

#[async_trait]
impl AgentTool for SpawnCancelTool {
    fn name(&self) -> &str {
        "cancel_spawn"
    }

    fn description(&self) -> &str {
        "Cancel a running non-blocking spawn_agent task by task_id."
    }

    fn parameters_schema(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "task_id": {
                    "type": "string",
                    "description": "Task ID returned by spawn_agent with nonblocking=true."
                }
            },
            "required": ["task_id"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let id = str_param(&params, "task_id")
            .ok_or_else(|| Error::message("missing required parameter: task_id"))?;
        let session_key = str_param(&params, "_session_key");
        Ok(self.store.cancel(id, session_key).await?)
    }
}

#[cfg(test)]
mod tests {
    use {super::*, time::Duration};

    fn abort_handle() -> futures::future::AbortHandle {
        let (handle, _registration) = futures::future::AbortHandle::new_pair();
        handle
    }

    #[tokio::test]
    async fn stale_running_tasks_are_cleaned_up() {
        let store = SpawnTaskStore::with_retention(SpawnTaskRetention::new(
            Duration::hours(1),
            Duration::hours(1),
            Duration::milliseconds(1),
            Duration::milliseconds(0),
        ));
        let task = store
            .insert_running(
                "zombie task".to_string(),
                None,
                "mock-model".to_string(),
                None,
                abort_handle(),
            )
            .await;
        tokio::time::sleep(std::time::Duration::from_millis(3)).await;

        let status = store.status(&task.id, None).await;

        match status {
            Ok(value) => panic!("expected stale task to be cleaned up, got {value:?}"),
            Err(err) => assert!(err.to_string().contains("not found")),
        }
    }

    #[tokio::test]
    async fn cleanup_is_amortized_between_polls() {
        let store = SpawnTaskStore::with_retention(SpawnTaskRetention::new(
            Duration::hours(1),
            Duration::hours(1),
            Duration::hours(1),
            Duration::minutes(1),
        ));
        let task = store
            .insert_running(
                "active task".to_string(),
                None,
                "mock-model".to_string(),
                None,
                abort_handle(),
            )
            .await;

        if let Err(err) = store.status(&task.id, None).await {
            panic!("expected status lookup to succeed: {err}");
        }
        let first_cleanup = store.last_cleanup();
        if let Err(err) = store.status(&task.id, None).await {
            panic!("expected second status lookup to succeed: {err}");
        }
        let second_cleanup = store.last_cleanup();

        assert_eq!(first_cleanup, second_cleanup);
    }

    #[test]
    fn spawn_result_description_warns_running_results_have_no_text() {
        let tool = SpawnResultTool::new(Arc::new(SpawnTaskStore::default()));
        let description = tool.description();

        assert!(description.contains("check status"));
        assert!(description.contains("running tasks have no final text"));
    }

    #[tokio::test]
    async fn list_returns_tasks_for_matching_session() {
        let store = SpawnTaskStore::default();
        store
            .insert_running(
                "task a".to_string(),
                Some("session-1".to_string()),
                "model".to_string(),
                None,
                abort_handle(),
            )
            .await;
        store
            .insert_running(
                "task b".to_string(),
                Some("session-2".to_string()),
                "model".to_string(),
                None,
                abort_handle(),
            )
            .await;
        store
            .insert_running(
                "task c".to_string(),
                Some("session-1".to_string()),
                "model".to_string(),
                None,
                abort_handle(),
            )
            .await;

        let session_1_tasks = store.list(Some("session-1")).await;
        assert_eq!(session_1_tasks.len(), 2);

        let session_2_tasks = store.list(Some("session-2")).await;
        assert_eq!(session_2_tasks.len(), 1);

        let no_session_tasks = store.list(None).await;
        assert_eq!(no_session_tasks.len(), 0);
    }

    #[test]
    fn spawn_list_tool_has_no_required_params() {
        let tool = SpawnListTool::new(Arc::new(SpawnTaskStore::default()));
        let schema = tool.parameters_schema();
        assert!(schema.get("required").is_none());
    }

    #[tokio::test]
    async fn cancel_marks_running_task_cancelled() {
        let store = SpawnTaskStore::default();
        let task = store
            .insert_running(
                "cancel me".to_string(),
                Some("session-1".to_string()),
                "model".to_string(),
                None,
                abort_handle(),
            )
            .await;

        let cancelled = match store.cancel(&task.id, Some("session-1")).await {
            Ok(value) => value,
            Err(err) => panic!("expected cancellation to succeed: {err}"),
        };

        assert_eq!(cancelled["status"], "cancelled");
        assert_eq!(cancelled["cancelled"], true);
        assert_eq!(cancelled["error"], "cancelled by caller");
    }

    #[tokio::test]
    async fn cancel_enforces_session_key() {
        let store = SpawnTaskStore::default();
        let task = store
            .insert_running(
                "private task".to_string(),
                Some("session-1".to_string()),
                "model".to_string(),
                None,
                abort_handle(),
            )
            .await;

        let denied = store.cancel(&task.id, Some("session-2")).await;

        match denied {
            Ok(value) => panic!("expected cancellation to be denied, got {value:?}"),
            Err(err) => assert!(err.to_string().contains("access denied")),
        }
    }

    #[test]
    fn cancel_spawn_tool_requires_task_id() {
        let tool = SpawnCancelTool::new(Arc::new(SpawnTaskStore::default()));
        assert_eq!(tool.parameters_schema()["required"][0], "task_id");
    }
}
