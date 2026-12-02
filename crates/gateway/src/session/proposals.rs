//! Sessions the agent proposes with `propose_session`: the user starts one
//! from its card, and the new session is linked to the one that proposed it.

use super::*;

/// Name of the agent tool whose calls are session proposals.
pub(crate) const PROPOSE_SESSION_TOOL: &str = "propose_session";
/// `session_state` namespace mapping a proposal's tool call id to the
/// session started from it.
const PROPOSALS_NAMESPACE: &str = "proposals";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Proposal {
    pub title: String,
    pub brief: String,
}

/// The proposal made by tool call `tool_call_id`, if the history has it.
pub(crate) fn find_proposal(history: &[Value], tool_call_id: &str) -> Option<Proposal> {
    let call = history.iter().find(|message| {
        message.get("role").and_then(Value::as_str) == Some("tool_result")
            && message.get("tool_name").and_then(Value::as_str) == Some(PROPOSE_SESSION_TOOL)
            && message.get("tool_call_id").and_then(Value::as_str) == Some(tool_call_id)
            && message.get("success").and_then(Value::as_bool) != Some(false)
    })?;
    let arguments = call.get("arguments")?;
    let text = |field: &str| {
        arguments
            .get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(String::from)
    };
    Some(Proposal {
        title: text("title")?,
        brief: text("brief")?,
    })
}

impl LiveSessionService {
    fn proposal_store(&self) -> Result<&Arc<SessionStateStore>, ServiceError> {
        self.state_store
            .as_ref()
            .ok_or_else(|| ServiceError::message("session state is not available"))
    }

    /// `{ key }` → `{ started: { <toolCallId>: <sessionKey> } }`.
    pub(super) async fn proposals_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let entries = self
            .proposal_store()?
            .list(key, PROPOSALS_NAMESPACE)
            .await
            .map_err(ServiceError::message)?;
        let started: serde_json::Map<String, Value> = entries
            .into_iter()
            .map(|entry| (entry.key, Value::String(entry.value)))
            .collect();
        Ok(serde_json::json!({ "key": key, "started": started }))
    }

    /// `{ key, toolCallId }` → `{ sessionKey, brief, created }`. Starting the
    /// same proposal again returns the session started the first time.
    pub(super) async fn start_proposal_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let tool_call_id = params
            .get("toolCallId")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing 'toolCallId' parameter".to_string())?;
        let history = self.store.read(key).await.map_err(ServiceError::message)?;
        let proposal = find_proposal(&history, tool_call_id)
            .ok_or_else(|| format!("no session proposal {tool_call_id} in {key}"))?;

        let states = self.proposal_store()?;
        if let Some(existing) = states
            .get(key, PROPOSALS_NAMESPACE, tool_call_id)
            .await
            .map_err(ServiceError::message)?
            && self.metadata.get(&existing).await.is_some()
        {
            return Ok(serde_json::json!({
                "sessionKey": existing,
                "brief": proposal.brief,
                "created": false,
            }));
        }

        let forked = self
            .fork_impl(serde_json::json!({
                "key": key,
                "label": proposal.title,
                "forkPoint": 0,
            }))
            .await?;
        let session_key = forked
            .get("sessionKey")
            .and_then(Value::as_str)
            .ok_or_else(|| "fork returned no session key".to_string())?
            .to_string();
        states
            .set(key, PROPOSALS_NAMESPACE, tool_call_id, &session_key)
            .await
            .map_err(ServiceError::message)?;
        Ok(serde_json::json!({
            "sessionKey": session_key,
            "brief": proposal.brief,
            "created": true,
        }))
    }
}
