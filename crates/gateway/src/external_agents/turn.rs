//! Tool calls and plans of an external agent turn: broadcast like Antre's
//! own tool calls and persisted as `tool_result` entries, so live runs and
//! reloaded history render the same cards.

use std::sync::Arc;

use {
    antre_external_agents::{PlanEntry, PlanEntryStatus},
    antre_sessions::PersistedMessage,
    serde_json::{Value, json},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

use super::helpers::now_ms;

pub(super) struct TurnRecorder<'a> {
    pub state: &'a Arc<GatewayState>,
    pub session_store: &'a antre_sessions::store::SessionStore,
    pub session_key: &'a str,
    pub run_id: &'a str,
    pub seq: Option<u64>,
    /// Messages in the session so far, the user message of this turn included.
    pub message_count: usize,
    plan_updates: usize,
}

impl<'a> TurnRecorder<'a> {
    pub fn new(
        state: &'a Arc<GatewayState>,
        session_store: &'a antre_sessions::store::SessionStore,
        session_key: &'a str,
        run_id: &'a str,
        seq: Option<u64>,
        message_count: usize,
    ) -> Self {
        Self {
            state,
            session_store,
            session_key,
            run_id,
            seq,
            message_count,
            plan_updates: 0,
        }
    }

    pub async fn tool_start(&self, id: &str, name: &str, arguments: &Value) {
        broadcast(
            self.state,
            "chat",
            json!({
                "runId": self.run_id,
                "sessionKey": self.session_key,
                "state": "tool_call_start",
                "toolCallId": id,
                "toolName": name,
                "arguments": arguments,
                "seq": self.seq,
            }),
            BroadcastOpts::default(),
        )
        .await;
    }

    pub async fn tool_end(
        &mut self,
        id: &str,
        name: &str,
        success: bool,
        arguments: Option<Value>,
        result: Option<Value>,
    ) -> anyhow::Result<()> {
        let message = PersistedMessage::ToolResult {
            tool_call_id: id.to_string(),
            tool_name: name.to_string(),
            arguments: arguments.clone(),
            success,
            result: result.clone(),
            error: (!success).then(|| failure_text(result.as_ref())),
            reasoning: None,
            reasoning_ms: None,
            created_at: Some(now_ms()),
            run_id: Some(self.run_id.to_string()),
        };
        self.session_store
            .append(self.session_key, &message.to_value())
            .await?;
        self.message_count += 1;
        let mut payload = json!({
            "runId": self.run_id,
            "sessionKey": self.session_key,
            "state": "tool_call_end",
            "toolCallId": id,
            "toolName": name,
            "success": success,
            "result": result,
            "messageIndex": self.message_count - 1,
            "seq": self.seq,
        });
        if let Some(arguments) = arguments {
            payload["arguments"] = arguments;
        }
        if !success {
            payload["error"] = json!(failure_text(result.as_ref()));
        }
        broadcast(self.state, "chat", payload, BroadcastOpts::default()).await;
        Ok(())
    }

    /// Shows the plan as Antre's task checklist; each update replaces the
    /// previous state of every step.
    pub async fn plan(&mut self, entries: &[PlanEntry]) -> anyhow::Result<()> {
        self.plan_updates += 1;
        let id = format!("plan-{}-{}", self.run_id, self.plan_updates);
        let result = plan_result(entries, now_ms());
        let arguments = json!({ "action": "plan" });
        self.tool_start(&id, "task_list", &arguments).await;
        self.tool_end(&id, "task_list", true, Some(arguments), Some(result))
            .await
    }
}

fn failure_text(result: Option<&Value>) -> String {
    result
        .and_then(|result| result.get("stdout").or_else(|| result.get("error")))
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .unwrap_or("the agent reported a failure")
        .to_string()
}

/// `task_list` result shape; steps are keyed by position so a later plan
/// update moves the same entries forward.
pub(super) fn plan_result(entries: &[PlanEntry], updated_at: u64) -> Value {
    json!({
        "tasks": entries
            .iter()
            .enumerate()
            .map(|(index, entry)| json!({
                "id": format!("plan-{}", index + 1),
                "subject": entry.content,
                "status": match entry.status {
                    PlanEntryStatus::Pending => "pending",
                    PlanEntryStatus::InProgress => "in_progress",
                    PlanEntryStatus::Completed => "completed",
                },
                "updated_at": updated_at,
            }))
            .collect::<Vec<_>>(),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn plans_become_task_list_results() {
        let result = plan_result(
            &[
                PlanEntry {
                    content: "Read".into(),
                    status: PlanEntryStatus::Completed,
                },
                PlanEntry {
                    content: "Fix".into(),
                    status: PlanEntryStatus::InProgress,
                },
            ],
            42,
        );
        let tasks = result["tasks"].as_array().unwrap();
        assert_eq!(tasks[0]["id"], "plan-1");
        assert_eq!(tasks[0]["status"], "completed");
        assert_eq!(tasks[1]["subject"], "Fix");
        assert_eq!(tasks[1]["status"], "in_progress");
        assert_eq!(tasks[1]["updated_at"], 42);
    }

    #[test]
    fn failures_show_the_agent_output() {
        assert_eq!(
            failure_text(Some(&json!({ "stdout": "permission denied" }))),
            "permission denied"
        );
        assert_eq!(failure_text(None), "the agent reported a failure");
    }
}
