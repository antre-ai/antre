//! The session plan: ordered steps the agent keeps up to date with
//! `update_plan` while it works, shown live in the chat and sent to the
//! session's channel as text.

use std::sync::{Arc, OnceLock};

use {
    antre_agents::tool_registry::AgentTool,
    antre_sessions::state_store::SessionStateStore,
    async_trait::async_trait,
    serde::{Deserialize, Serialize},
    serde_json::{Value, json},
    time::OffsetDateTime,
    tracing::{debug, warn},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

/// Event the web UI listens to for plan changes.
pub const UPDATED_EVENT: &str = "plan.updated";
const NAMESPACE: &str = "plan";
const KEY: &str = "current";
const MAX_STEPS: usize = 30;
const MAX_STEP_CHARS: usize = 200;
const MAX_EXPLANATION_CHARS: usize = 500;

static STORE: OnceLock<Arc<SessionStateStore>> = OnceLock::new();

pub(crate) fn install(store: Arc<SessionStateStore>) {
    let _ = STORE.set(store);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum StepStatus {
    Pending,
    InProgress,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct PlanStep {
    pub(crate) content: String,
    pub(crate) status: StepStatus,
}

/// A session's plan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionPlan {
    pub(crate) steps: Vec<PlanStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) explanation: Option<String>,
    pub(crate) updated_at_ms: i64,
}

impl SessionPlan {
    /// Read and check `update_plan` parameters.
    pub(crate) fn from_params(params: &Value) -> Result<Self, String> {
        let raw = params
            .get("steps")
            .and_then(Value::as_array)
            .ok_or("missing 'steps': a list of {content, status}")?;
        if raw.is_empty() {
            return Err("a plan needs at least one step".into());
        }
        if raw.len() > MAX_STEPS {
            return Err(format!("a plan has at most {MAX_STEPS} steps"));
        }
        let steps = raw
            .iter()
            .map(|step| {
                let step: PlanStep = serde_json::from_value(step.clone()).map_err(|error| {
                    format!("each step needs 'content' and a 'status' of pending, in_progress or completed: {error}")
                })?;
                let content = step.content.trim();
                if content.is_empty() {
                    return Err("a step cannot be empty".to_string());
                }
                Ok(PlanStep {
                    content: content.chars().take(MAX_STEP_CHARS).collect(),
                    status: step.status,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        if steps
            .iter()
            .filter(|step| step.status == StepStatus::InProgress)
            .count()
            > 1
        {
            return Err("only one step can be in_progress at a time".into());
        }
        let explanation = params
            .get("explanation")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(|text| text.chars().take(MAX_EXPLANATION_CHARS).collect());
        Ok(Self {
            steps,
            explanation,
            updated_at_ms: now_ms(),
        })
    }

    pub(crate) fn completed(&self) -> usize {
        self.steps
            .iter()
            .filter(|step| step.status == StepStatus::Completed)
            .count()
    }

    pub(crate) fn is_complete(&self) -> bool {
        self.completed() == self.steps.len()
    }

    /// The step in progress, else the first pending one.
    pub(crate) fn current_step(&self) -> Option<&PlanStep> {
        self.steps
            .iter()
            .find(|step| step.status == StepStatus::InProgress)
            .or_else(|| {
                self.steps
                    .iter()
                    .find(|step| step.status == StepStatus::Pending)
            })
    }

    /// Plain text for channels and progress checks.
    pub(crate) fn as_text(&self) -> String {
        let mut text = format!("Plan ({}/{} done)", self.completed(), self.steps.len());
        for step in &self.steps {
            let mark = match step.status {
                StepStatus::Completed => "[x]",
                StepStatus::InProgress => "[>]",
                StepStatus::Pending => "[ ]",
            };
            text.push_str(&format!("\n{mark} {}", step.content));
        }
        text
    }
}

fn now_ms() -> i64 {
    i64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap_or_default()
}

/// Whether a plan update is worth a channel message: a new plan, or one
/// that just finished. Step-by-step progress stays in the web UI.
pub(crate) fn worth_sending(previous: Option<&SessionPlan>, next: &SessionPlan) -> bool {
    match previous {
        None => true,
        Some(previous) if previous.is_complete() => true,
        Some(previous) => {
            let reworded = previous.steps.len() != next.steps.len()
                || previous
                    .steps
                    .iter()
                    .zip(&next.steps)
                    .any(|(before, after)| before.content != after.content);
            reworded || (next.is_complete() && !previous.is_complete())
        },
    }
}

pub(crate) async fn get(session_key: &str) -> Option<SessionPlan> {
    let store = STORE.get()?;
    let raw = store
        .get(session_key, NAMESPACE, KEY)
        .await
        .map_err(|error| warn!(session = session_key, %error, "could not read the plan"))
        .ok()??;
    serde_json::from_str(&raw).ok()
}

async fn save(
    state: &Arc<GatewayState>,
    session_key: &str,
    plan: &SessionPlan,
) -> Result<(), String> {
    let store = STORE.get().ok_or("plans are not available")?;
    let raw = serde_json::to_string(plan).map_err(|error| error.to_string())?;
    store
        .set(session_key, NAMESPACE, KEY, &raw)
        .await
        .map_err(|error| error.to_string())?;
    broadcast(
        state,
        UPDATED_EVENT,
        json!({ "sessionKey": session_key, "plan": plan }),
        BroadcastOpts::default(),
    )
    .await;
    Ok(())
}

/// Forget a session's plan.
pub(crate) async fn clear(state: &Arc<GatewayState>, session_key: &str) {
    let Some(store) = STORE.get() else {
        return;
    };
    if let Err(error) = store.delete(session_key, NAMESPACE, KEY).await {
        warn!(session = session_key, %error, "could not clear the plan");
        return;
    }
    broadcast(
        state,
        UPDATED_EVENT,
        json!({ "sessionKey": session_key, "plan": Value::Null }),
        BroadcastOpts::default(),
    )
    .await;
}

/// Send text to the session's channel through the delivery outbox. A tool
/// runs inside the session's turn, so this must not wait for the session.
async fn send_to_channel(state: &Arc<GatewayState>, session_key: &str, text: &str) {
    let Some(metadata) = state.services.session_metadata.as_ref() else {
        return;
    };
    let Some(target) = metadata
        .get(session_key)
        .await
        .and_then(|entry| entry.channel_binding)
        .and_then(|binding| {
            serde_json::from_str::<antre_channels::ChannelReplyTarget>(&binding).ok()
        })
    else {
        return;
    };
    let Some(outbox) = state.delivery_outbox.get() else {
        debug!(
            session = session_key,
            "no delivery outbox; plan kept in the web UI only"
        );
        return;
    };
    outbox
        .submit(antre_delivery::NewDelivery {
            session_key: session_key.to_string(),
            run_id: None,
            kind: antre_delivery::DeliveryKind::Notice,
            target,
            body: antre_delivery::DeliveryBody::text(text),
            reply_to: None,
        })
        .await;
}

/// `plan.get`.
pub(crate) async fn rpc_get(params: &Value) -> Result<Value, String> {
    let key = params
        .get("sessionKey")
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
        .ok_or("missing 'sessionKey'")?;
    Ok(json!({ "plan": get(key).await }))
}

/// `update_plan`: the agent records its plan and progress.
pub(crate) struct UpdatePlanTool {
    state: Arc<GatewayState>,
}

impl UpdatePlanTool {
    pub(crate) fn new(state: Arc<GatewayState>) -> Self {
        Self { state }
    }
}

#[async_trait]
impl AgentTool for UpdatePlanTool {
    fn name(&self) -> &str {
        "update_plan"
    }

    fn description(&self) -> &str {
        "Record your plan for a multi-step task and keep it current. Send the whole list each \
         time: short imperative steps in order, each with a status (pending, in_progress or \
         completed). Keep exactly one step in_progress while you work and mark steps completed \
         as soon as they are done. The user sees the plan live. Skip it for one-step requests."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "steps": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "content": { "type": "string", "description": "The step, a few words." },
                            "status": { "type": "string", "enum": ["pending", "in_progress", "completed"] }
                        },
                        "required": ["content", "status"]
                    }
                },
                "explanation": {
                    "type": "string",
                    "description": "Optional note on why the plan changed."
                }
            },
            "required": ["steps"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        if params
            .get("_spawn_depth")
            .and_then(Value::as_u64)
            .is_some_and(|depth| depth > 0)
        {
            anyhow::bail!(
                "update_plan belongs to the main agent; a sub-agent reports through its result"
            );
        }
        let session_key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .filter(|key| !key.is_empty())
            .ok_or_else(|| anyhow::anyhow!("update_plan needs a session"))?
            .to_string();
        let plan = SessionPlan::from_params(&params).map_err(anyhow::Error::msg)?;
        let previous = get(&session_key).await;
        save(&self.state, &session_key, &plan)
            .await
            .map_err(anyhow::Error::msg)?;
        if worth_sending(previous.as_ref(), &plan) {
            send_to_channel(&self.state, &session_key, &plan.as_text()).await;
        }
        #[cfg(feature = "metrics")]
        antre_metrics::counter!("antre_plan_updates_total").increment(1);
        Ok(json!({
            "ok": true,
            "completed": plan.completed(),
            "total": plan.steps.len(),
        }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn plan(statuses: &[(&str, StepStatus)]) -> SessionPlan {
        SessionPlan {
            steps: statuses
                .iter()
                .map(|(content, status)| PlanStep {
                    content: (*content).into(),
                    status: *status,
                })
                .collect(),
            explanation: None,
            updated_at_ms: 0,
        }
    }

    #[test]
    fn params_are_checked_and_trimmed() {
        let parsed = SessionPlan::from_params(&json!({
            "steps": [
                { "content": "  read the code ", "status": "completed" },
                { "content": "write the fix", "status": "in_progress" },
                { "content": "run the tests", "status": "pending" }
            ],
            "explanation": "  found the cause "
        }))
        .unwrap();
        assert_eq!(parsed.steps[0].content, "read the code");
        assert_eq!(parsed.explanation.as_deref(), Some("found the cause"));
        assert_eq!(parsed.completed(), 1);
        assert_eq!(
            parsed.current_step().map(|step| step.content.as_str()),
            Some("write the fix")
        );

        assert!(SessionPlan::from_params(&json!({ "steps": [] })).is_err());
        assert!(SessionPlan::from_params(&json!({})).is_err());
        assert!(
            SessionPlan::from_params(&json!({ "steps": [{ "content": "x", "status": "done" }] }))
                .is_err()
        );
        assert!(
            SessionPlan::from_params(
                &json!({ "steps": [{ "content": " ", "status": "pending" }] })
            )
            .is_err()
        );
        let two_running = SessionPlan::from_params(&json!({ "steps": [
            { "content": "a", "status": "in_progress" },
            { "content": "b", "status": "in_progress" }
        ] }));
        assert!(two_running.unwrap_err().contains("only one step"));
        let too_many: Vec<Value> = (0..=MAX_STEPS)
            .map(|index| json!({ "content": format!("step {index}"), "status": "pending" }))
            .collect();
        assert!(SessionPlan::from_params(&json!({ "steps": too_many })).is_err());
    }

    #[test]
    fn text_shows_progress_and_marks() {
        let text = plan(&[
            ("read", StepStatus::Completed),
            ("fix", StepStatus::InProgress),
            ("test", StepStatus::Pending),
        ])
        .as_text();
        assert_eq!(text, "Plan (1/3 done)\n[x] read\n[>] fix\n[ ] test");
    }

    #[test]
    fn channels_get_new_reworded_and_finished_plans_only() {
        let start = plan(&[("a", StepStatus::InProgress), ("b", StepStatus::Pending)]);
        let progress = plan(&[("a", StepStatus::Completed), ("b", StepStatus::InProgress)]);
        let reworded = plan(&[("a", StepStatus::Completed), ("c", StepStatus::InProgress)]);
        let done = plan(&[("a", StepStatus::Completed), ("b", StepStatus::Completed)]);
        assert!(worth_sending(None, &start));
        assert!(!worth_sending(Some(&start), &progress));
        assert!(worth_sending(Some(&progress), &reworded));
        assert!(worth_sending(Some(&progress), &done));
        assert!(worth_sending(Some(&done), &start));
        assert!(done.current_step().is_none());
    }
}
