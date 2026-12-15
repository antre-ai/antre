//! Agent mode: the request runs as a turn of an Antre session, with the
//! agent's tools, sandbox and memory, and only the answer text goes back.

use std::{
    collections::HashSet,
    sync::{Arc, atomic::AtomicU64},
    time::{Duration, Instant},
};

use {
    antre_config::schema::OpenAiAgentTools,
    antre_gateway::{
        services::ServiceResult,
        state::{ConnectedClient, GatewayState},
    },
    antre_protocol::{ClientInfo, ConnectParams, PROTOCOL_VERSION},
    serde_json::{Value, json},
    tokio::sync::mpsc,
};

use crate::{
    error::ApiError,
    turn::{FinishReason, TurnEvent, TurnStream, TurnSummary, TurnUsage},
};

const FRAME_BUFFER: usize = 1024;
const MAX_SESSION_ID_LEN: usize = 64;
/// Header a client may send to keep talking in the same Antre session.
pub const SESSION_HEADER: &str = "x-antre-session-id";

/// One agent-mode request, ready to run.
#[derive(Debug, Clone)]
pub struct AgentRequest {
    pub agent_id: String,
    pub session_key: String,
    pub text: String,
    pub tools: OpenAiAgentTools,
    pub timeout: Duration,
}

/// Check that `agent_id` names an existing agent.
pub async fn ensure_agent_exists(state: &GatewayState, agent_id: &str) -> Result<(), ApiError> {
    if agent_id == "main" {
        return Ok(());
    }
    let not_found = || ApiError::model_not_found(&format!("agent:{agent_id}"));
    let store = state
        .services
        .agent_persona_store
        .as_ref()
        .ok_or_else(not_found)?;
    store
        .get(agent_id)
        .await
        .map_err(|error| ApiError::internal(format!("agent lookup failed: {error}")))?
        .map(|_| ())
        .ok_or_else(not_found)
}

/// Session key of an agent-mode request. A client-chosen id continues that
/// session; without one each request gets a fresh session. Keys are always
/// namespaced by API key so two keys never share a session.
pub fn session_key(key_id: i64, client_session: Option<&str>) -> Result<String, ApiError> {
    let Some(id) = client_session.map(str::trim).filter(|id| !id.is_empty()) else {
        return Ok(format!("openai:{key_id}:{}", uuid::Uuid::new_v4().simple()));
    };
    let valid = id.len() <= MAX_SESSION_ID_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid {
        return Err(ApiError::invalid_request(format!(
            "{SESSION_HEADER} must be 1-{MAX_SESSION_ID_LEN} letters, digits, '-' or '_'"
        )));
    }
    Ok(format!("openai:{key_id}:{id}"))
}

/// Create the request's session, marked with the API key that made it so
/// the web UI lists it under that key.
pub async fn open_session(
    state: &GatewayState,
    session_key: &str,
    key_id: i64,
) -> Result<(), ApiError> {
    let Some(metadata) = state.services.session_metadata.as_ref() else {
        return Ok(());
    };
    metadata
        .upsert_for_api_key(session_key, key_id)
        .await
        .map(|_| ())
        .map_err(|error| ApiError::internal(format!("session setup failed: {error}")))
}

fn send_params(request: &AgentRequest) -> Value {
    let mut params = json!({
        "text": request.text,
        "_session_key": request.session_key,
        "agent_id": request.agent_id,
    });
    match request.tools {
        OpenAiAgentTools::Trusted => {},
        OpenAiAgentTools::Public => {
            params["_tool_audience"] = json!("public");
        },
        OpenAiAgentTools::None => {
            params["_tool_audience"] = json!("public");
            params["_tool_policy"] = json!({ "deny": ["*"] });
        },
    }
    params
}

/// Usage reported by `chat.send_sync`.
fn result_usage(result: &Value) -> TurnUsage {
    let field = |name: &str| result.get(name).and_then(Value::as_u64).unwrap_or(0);
    let cached = field("cacheReadTokens");
    TurnUsage {
        input_tokens: field("inputTokens")
            .saturating_add(cached)
            .saturating_add(field("cacheWriteTokens")),
        cached_tokens: cached,
        output_tokens: field("outputTokens"),
    }
}

fn result_text(result: &Value) -> String {
    result
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Answer text and usage of a finished `send_sync`. On timeout the abort
/// guard stays armed, so dropping it stops the run.
fn settle(
    outcome: Result<ServiceResult, tokio::time::error::Elapsed>,
    abort: &mut AbortOnDrop,
    timeout: Duration,
) -> Result<(String, TurnUsage), ApiError> {
    let Ok(result) = outcome else {
        return Err(ApiError::timeout(format!(
            "the agent did not answer within {} seconds",
            timeout.as_secs()
        )));
    };
    abort.disarm();
    let result =
        result.map_err(|error| ApiError::upstream(format!("agent run failed: {error}")))?;
    if result.get("rejected").and_then(Value::as_bool) == Some(true) {
        let reason = result
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("the agent rejected the request");
        return Err(ApiError::invalid_request(reason.to_string()));
    }
    Ok((result_text(&result), result_usage(&result)))
}

/// Aborts the session's run if the request ends before the run does: the
/// client went away or the timeout fired.
struct AbortOnDrop {
    state: Arc<GatewayState>,
    session_key: Option<String>,
}

impl AbortOnDrop {
    fn disarm(&mut self) {
        self.session_key = None;
    }
}

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        let Some(session_key) = self.session_key.take() else {
            return;
        };
        let state = Arc::clone(&self.state);
        tokio::spawn(async move {
            let _ = state
                .chat()
                .abort(json!({ "sessionKey": session_key }))
                .await;
        });
    }
}

/// Removes the broadcast client registered for a streaming request.
struct FrameClient {
    state: Arc<GatewayState>,
    conn_id: String,
}

impl Drop for FrameClient {
    fn drop(&mut self) {
        let state = Arc::clone(&self.state);
        let conn_id = std::mem::take(&mut self.conn_id);
        tokio::spawn(async move {
            state.remove_client(&conn_id).await;
        });
    }
}

async fn register_frames(
    state: &Arc<GatewayState>,
    session_key: &str,
) -> (FrameClient, mpsc::Receiver<String>) {
    let conn_id = format!("openai-api-{}", uuid::Uuid::new_v4().simple());
    let (sender, receiver) = mpsc::channel::<String>(FRAME_BUFFER);
    state
        .register_client(ConnectedClient {
            conn_id: conn_id.clone(),
            connect_params: connect_params(),
            sender,
            delivery_failures: Arc::new(AtomicU64::new(0)),
            connected_at: Instant::now(),
            last_activity_ms: AtomicU64::new(0),
            accept_language: None,
            remote_ip: None,
            auth_session_id: None,
            timezone: None,
            subscriptions: Some(HashSet::from(["chat".to_string()])),
            session_filter: Some(session_key.to_string()),
            payload_state_filter: Some(HashSet::from([
                "delta".to_string(),
                "iteration".to_string(),
            ])),
            joined_channels: HashSet::new(),
            negotiated_protocol: PROTOCOL_VERSION,
        })
        .await;
    (
        FrameClient {
            state: Arc::clone(state),
            conn_id,
        },
        receiver,
    )
}

fn connect_params() -> ConnectParams {
    ConnectParams {
        min_protocol: PROTOCOL_VERSION,
        max_protocol: PROTOCOL_VERSION,
        client: ClientInfo {
            id: "antre-openai-api".to_string(),
            display_name: Some("OpenAI-compatible API".to_string()),
            version: antre_config::VERSION.to_string(),
            platform: std::env::consts::OS.to_string(),
            device_family: None,
            model_identifier: None,
            mode: "agent".to_string(),
            instance_id: None,
        },
        caps: None,
        commands: None,
        permissions: None,
        path_env: None,
        role: Some("operator".to_string()),
        scopes: None,
        device: None,
        auth: None,
        locale: None,
        user_agent: None,
        timezone: None,
    }
}

/// What a broadcast frame carries for this turn.
#[derive(Debug, PartialEq, Eq)]
enum Frame {
    Delta(String),
    /// A new model call started after tool calls.
    Iteration,
    Other,
}

fn parse_frame(raw: &str, session_key: &str) -> Frame {
    let Ok(frame) = serde_json::from_str::<Value>(raw) else {
        return Frame::Other;
    };
    let payload = &frame["payload"];
    if frame["event"].as_str() != Some("chat")
        || payload["sessionKey"].as_str() != Some(session_key)
    {
        return Frame::Other;
    }
    match payload["state"].as_str() {
        Some("delta") => payload["text"]
            .as_str()
            .filter(|text| !text.is_empty())
            .map_or(Frame::Other, |text| Frame::Delta(text.to_string())),
        Some("iteration") => Frame::Iteration,
        _ => Frame::Other,
    }
}

/// Run the turn and stream the agent's text. Text written between tool
/// calls is streamed too, separated by a blank line; when the run streamed
/// nothing, the final answer is sent as one delta.
pub fn run(state: Arc<GatewayState>, request: AgentRequest) -> TurnStream {
    Box::pin(async_stream::stream! {
        let (frame_client, mut frames) = register_frames(&state, &request.session_key).await;
        let mut abort = AbortOnDrop {
            state: Arc::clone(&state),
            session_key: Some(request.session_key.clone()),
        };
        let chat = state.chat();
        let turn = chat.send_sync(send_params(&request));
        let turn = tokio::time::timeout(request.timeout, turn);
        let mut turn = std::pin::pin!(turn);
        let mut streamed = false;
        let mut pending_break = false;

        let outcome = loop {
            tokio::select! {
                biased;
                result = &mut turn => break result,
                frame = frames.recv() => match frame.map(|raw| parse_frame(&raw, &request.session_key)) {
                    Some(Frame::Delta(text)) => {
                        if pending_break {
                            pending_break = false;
                            yield Ok(TurnEvent::Text("\n\n".to_string()));
                        }
                        streamed = true;
                        yield Ok(TurnEvent::Text(text));
                    },
                    Some(Frame::Iteration) => pending_break = streamed,
                    Some(Frame::Other) => {},
                    None => break (&mut turn).await,
                },
            }
        };
        while let Ok(raw) = frames.try_recv() {
            if let Frame::Delta(text) = parse_frame(&raw, &request.session_key) {
                streamed = true;
                yield Ok(TurnEvent::Text(text));
            }
        }
        drop(frame_client);

        let (text, usage) = match settle(outcome, &mut abort, request.timeout) {
            Ok(settled) => settled,
            Err(error) => {
                yield Err(error);
                return;
            },
        };
        if !streamed && !text.is_empty() {
            yield Ok(TurnEvent::Text(text));
        }
        yield Ok(TurnEvent::Finished(TurnSummary {
            usage,
            finish: FinishReason::Stop,
        }));
    })
}

/// Run the turn without streaming: only the final answer comes back, not
/// the text the agent wrote between tool calls.
pub fn run_to_completion(state: Arc<GatewayState>, request: AgentRequest) -> TurnStream {
    Box::pin(async_stream::stream! {
        let mut abort = AbortOnDrop {
            state: Arc::clone(&state),
            session_key: Some(request.session_key.clone()),
        };
        let chat = state.chat();
        let outcome =
            tokio::time::timeout(request.timeout, chat.send_sync(send_params(&request))).await;
        let (text, usage) = match settle(outcome, &mut abort, request.timeout) {
            Ok(settled) => settled,
            Err(error) => {
                yield Err(error);
                return;
            },
        };
        if !text.is_empty() {
            yield Ok(TurnEvent::Text(text));
        }
        yield Ok(TurnEvent::Finished(TurnSummary {
            usage,
            finish: FinishReason::Stop,
        }));
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "agent_tests.rs"]
mod tests;
