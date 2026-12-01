//! The agent side of the Agent Client Protocol.
//!
//! [`AntreAgent`] answers an ACP client's requests and delegates the real work
//! to an [`AcpBackend`]. The connection's dispatch loop handles one message at
//! a time, so every request that can take a while (session setup, history
//! replay, a turn) is checked and registered inside the loop, then finished
//! in a task of its own. Registering first keeps a `session/cancel` that
//! follows a `session/prompt` from overtaking it.

use std::sync::Arc;

use agent_client_protocol::{
    self as sdk, Client, ConnectTo, Error as AcpError, Result as AcpResult,
    v1::{ConnectionTo, schema as acp},
};

use crate::{
    backend::{AcpBackend, MAX_TURN_UPDATE_BYTES, TurnUpdates, validate_history},
    session::{ACP_SESSION_NAMESPACE, PromptGuard, SessionKey, SessionRegistry},
    setup::SessionSetup,
};

const MAX_PROMPT_BLOCKS: usize = 256;
const MAX_PROMPT_BYTES: usize = 1024 * 1024;

/// Protocol handler bridging an ACP client to a Antre backend.
pub struct AntreAgent {
    backend: Arc<dyn AcpBackend>,
    sessions: SessionRegistry,
}

impl AntreAgent {
    #[must_use]
    pub fn new(backend: Arc<dyn AcpBackend>) -> Self {
        Self {
            backend,
            sessions: SessionRegistry::new(),
        }
    }

    #[must_use]
    pub fn sessions(&self) -> &SessionRegistry {
        &self.sessions
    }

    /// Serves one client until its input closes.
    pub async fn serve(
        self: Arc<Self>,
        transport: impl ConnectTo<sdk::Agent> + 'static,
    ) -> AcpResult<()> {
        let on_initialize = Arc::clone(&self);
        let on_new_session = Arc::clone(&self);
        let on_load_session = Arc::clone(&self);
        let on_prompt = Arc::clone(&self);
        let on_cancel = self;
        sdk::Agent
            .v1()
            .name("antre")
            .on_receive_request(
                async move |args: acp::InitializeRequest, responder, _cx| {
                    responder.respond(on_initialize.initialize(&args))
                },
                sdk::on_receive_request!(),
            )
            .on_receive_request(
                // The client is the local parent process that spawned us; there
                // is no separate identity to establish.
                async move |_args: acp::AuthenticateRequest, responder, _cx| {
                    responder.respond(acp::AuthenticateResponse::new())
                },
                sdk::on_receive_request!(),
            )
            .on_receive_request(
                async move |args: acp::NewSessionRequest, responder, cx: ConnectionTo<Client>| {
                    let agent = Arc::clone(&on_new_session);
                    let setup = match agent.begin_new_session() {
                        Ok(setup) => setup,
                        Err(error) => return responder.respond_with_error(error),
                    };
                    cx.spawn(async move {
                        let _ = responder.respond_with_result(agent.new_session(setup, args).await);
                        Ok(())
                    })
                },
                sdk::on_receive_request!(),
            )
            .on_receive_request(
                async move |args: acp::LoadSessionRequest, responder, cx: ConnectionTo<Client>| {
                    let agent = Arc::clone(&on_load_session);
                    let (key, guard) = match agent.begin_load_session(&args) {
                        Ok(started) => started,
                        Err(error) => return responder.respond_with_error(error),
                    };
                    let task_cx = cx.clone();
                    cx.spawn(async move {
                        let result = agent.load_session(&task_cx, key, guard, args).await;
                        let _ = responder.respond_with_result(result);
                        Ok(())
                    })
                },
                sdk::on_receive_request!(),
            )
            .on_receive_request(
                async move |args: acp::PromptRequest, responder, cx: ConnectionTo<Client>| {
                    let agent = Arc::clone(&on_prompt);
                    let (key, text, guard) = match agent.begin_prompt(&args) {
                        Ok(started) => started,
                        Err(error) => return responder.respond_with_error(error),
                    };
                    let task_cx = cx.clone();
                    cx.spawn(async move {
                        let result = agent
                            .run_prompt(&task_cx, &args.session_id, key, text, guard)
                            .await;
                        let _ = responder.respond_with_result(result);
                        Ok(())
                    })
                },
                sdk::on_receive_request!(),
            )
            .on_receive_notification(
                async move |args: acp::CancelNotification, _cx| on_cancel.cancel(args).await,
                sdk::on_receive_notification!(),
            )
            .connect_to(transport)
            .await
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
    pub fn initialize(&self, _args: &acp::InitializeRequest) -> acp::InitializeResponse {
        let capabilities = self.backend.capabilities();
        acp::InitializeResponse::new(sdk::schema::ProtocolVersion::V1)
            .agent_capabilities(
                acp::AgentCapabilities::new().load_session(capabilities.load_session),
            )
            .agent_info(
                acp::Implementation::new(
                    "antre",
                    option_env!("ANTRE_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")),
                )
                .title("Antre"),
            )
    }

    fn begin_new_session(&self) -> AcpResult<PromptGuard> {
        self.sessions.ensure_capacity()?;
        let setup_key = SessionKey::namespaced(format!("setup-{}", self.sessions.next_local_id()));
        self.sessions.begin_setup(&setup_key)
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
    async fn new_session(
        &self,
        _setup_guard: PromptGuard,
        args: acp::NewSessionRequest,
    ) -> AcpResult<acp::NewSessionResponse> {
        let setup = SessionSetup::new(args.cwd, args.mcp_servers).await?;
        let key = self.backend.create_session(&setup).await.map_err(|error| {
            AcpError::internal_error().data(format!("failed to create session: {error}"))
        })?;
        // A backend minting keys outside the namespace would quietly hand the
        // client an id that `load_session` must then refuse. That is our bug,
        // not the client's, so it is an internal error rather than bad input.
        if !key.is_namespaced() {
            let _ = self.backend.discard_session(&key).await;
            return Err(AcpError::internal_error().data(format!(
                "backend created session {key} outside the `{ACP_SESSION_NAMESPACE}:` namespace"
            )));
        }
        if let Err(error) = self.sessions.insert(key.clone()) {
            let _ = self.backend.discard_session(&key).await;
            return Err(error);
        }
        Ok(acp::NewSessionResponse::new(acp::SessionId::from(key)))
    }

    fn begin_load_session(
        &self,
        args: &acp::LoadSessionRequest,
    ) -> AcpResult<(SessionKey, PromptGuard)> {
        if !self.backend.capabilities().load_session {
            return Err(AcpError::method_not_found());
        }
        // `session_id` is arbitrary client input, and unlike `prompt`/`cancel`
        // there is no registry entry to check it against — resuming a session
        // this connection never opened is the whole point. The `acp:` namespace
        // is therefore the only thing keeping a client from naming a Web UI or
        // channel session here and driving it with subsequent prompts. Enforce
        // it before the backend sees the key, so no backend has to re-derive
        // the invariant to stay isolated.
        let key = SessionKey::from(&args.session_id);
        if !key.is_namespaced() {
            return Err(AcpError::invalid_params().data(format!(
                "session id {key} is outside the `{ACP_SESSION_NAMESPACE}:` namespace"
            )));
        }
        self.sessions.ensure_capacity_for(&key)?;
        let guard = self.sessions.begin_setup(&key)?;
        Ok((key, guard))
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
    async fn load_session(
        &self,
        cx: &ConnectionTo<Client>,
        key: SessionKey,
        _setup_guard: PromptGuard,
        args: acp::LoadSessionRequest,
    ) -> AcpResult<acp::LoadSessionResponse> {
        let setup = SessionSetup::new(args.cwd, args.mcp_servers).await?;
        let history = self
            .backend
            .load_session(&key, &setup)
            .await
            .map_err(|error| {
                let detail = format!("failed to load session {key}: {error}");
                if error.is::<crate::backend::SessionNotFound>() {
                    AcpError::invalid_params().data(detail)
                } else {
                    AcpError::internal_error().data(detail)
                }
            })?;

        // The spec asks the agent to stream the whole conversation back before
        // resolving the request.
        if let Err(error) = validate_history(&history) {
            let _ = self.backend.discard_session(&key).await;
            return Err(
                AcpError::internal_error().data(format!("cannot replay session history: {error}"))
            );
        }
        for update in history {
            if !notify(cx, &args.session_id, update) {
                // The closed connection immediately drives backend shutdown,
                // which owns cleanup. Removing the runtime here would race that
                // shutdown while its MCP process is still being stopped.
                return Err(AcpError::internal_error()
                    .data("ACP client disconnected during session replay"));
            }
        }
        if let Err(error) = self.sessions.insert(key.clone()) {
            let _ = self.backend.discard_session(&key).await;
            return Err(error);
        }
        Ok(acp::LoadSessionResponse::new())
    }

    fn begin_prompt(
        &self,
        args: &acp::PromptRequest,
    ) -> AcpResult<(SessionKey, String, PromptGuard)> {
        let key = self.sessions.resolve(&args.session_id)?;
        let text = prompt_text(&args.prompt)?;
        let guard = self.sessions.begin_prompt(&key)?;
        self.sessions.clear_cancelled(&key);
        Ok((key, text, guard))
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
    async fn run_prompt(
        &self,
        cx: &ConnectionTo<Client>,
        session_id: &acp::SessionId,
        key: SessionKey,
        text: String,
        _prompt_guard: PromptGuard,
    ) -> AcpResult<acp::PromptResponse> {
        // Memory is bounded by `TurnUpdates`' byte budget. An unbounded item
        // queue avoids rejecting a valid burst made up of many tiny deltas.
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let updates = TurnUpdates::new(tx);
        let update_status = updates.clone();
        let turn = self.backend.prompt(&key, text, updates);
        let mut turn = std::pin::pin!(turn);

        // Forward updates while the turn runs, on this same task. Doing it here
        // rather than in a spawned forwarder means a backend that leaks a
        // `TurnUpdates` clone cannot wedge the response: we stop draining the
        // moment the turn resolves.
        let mut update_bytes = 0usize;
        let mut forwarding = true;
        let mut update_limit_exceeded = false;
        let outcome = loop {
            tokio::select! {
                biased;
                Some(update) = rx.recv() => {
                    if !forwarding {
                        continue;
                    }
                    update_bytes = update_bytes.saturating_add(serialized_len(&update));
                    if update_bytes > MAX_TURN_UPDATE_BYTES {
                        update_limit_exceeded = true;
                        forwarding = false;
                        let _ = self.backend.cancel(&key).await;
                    } else if !notify(cx, session_id, update) {
                        forwarding = false;
                        let _ = self.backend.cancel(&key).await;
                    }
                },
                result = &mut turn => break result,
            }
        };

        // Flush anything already queued so no delta lands after the response.
        while forwarding && let Ok(update) = rx.try_recv() {
            update_bytes = update_bytes.saturating_add(serialized_len(&update));
            if update_bytes > MAX_TURN_UPDATE_BYTES {
                update_limit_exceeded = true;
                break;
            }
            if !notify(cx, session_id, update) {
                break;
            }
        }

        if update_limit_exceeded || update_status.limit_exceeded() {
            return Err(AcpError::internal_error()
                .data(format!("turn updates exceed {MAX_TURN_UPDATE_BYTES} bytes")));
        }

        let cancelled = self.sessions.take_cancelled(&key);
        let stop_reason = match outcome {
            // A cancel that raced the turn's own completion still has to be
            // reported as cancelled: the client is waiting for that signal.
            Ok(_) if cancelled => acp::StopReason::Cancelled,
            Ok(reason) => reason,
            Err(_) if cancelled => acp::StopReason::Cancelled,
            Err(error) => {
                return Err(AcpError::internal_error().data(format!("turn failed: {error}")));
            },
        };
        Ok(acp::PromptResponse::new(stop_reason))
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
    pub async fn cancel(&self, args: acp::CancelNotification) -> AcpResult<()> {
        // Arrives out-of-band while `prompt` is still pending. Flag first so the
        // pending turn reports `Cancelled` even if the backend finishes first.
        let key = self.sessions.resolve(&args.session_id)?;
        self.sessions.mark_cancelled(&key);
        self.backend.cancel(&key).await.map_err(|error| {
            AcpError::internal_error().data(format!("failed to cancel turn: {error}"))
        })
    }
}

fn serialized_len(update: &acp::SessionUpdate) -> usize {
    serde_json::to_vec(update).map_or(MAX_TURN_UPDATE_BYTES + 1, |value| value.len())
}

/// Queues a `session/update`; false once the connection is closed.
fn notify(
    cx: &ConnectionTo<Client>,
    session_id: &acp::SessionId,
    update: acp::SessionUpdate,
) -> bool {
    cx.send_notification(acp::SessionNotification::new(session_id.clone(), update))
        .is_ok()
}

/// Flattens the supported prompt blocks into the plain text Antre consumes.
/// Blocks outside the advertised capabilities are rejected instead of being
/// silently replaced or dropped.
pub fn prompt_text(blocks: &[acp::ContentBlock]) -> AcpResult<String> {
    if blocks.len() > MAX_PROMPT_BLOCKS {
        return Err(AcpError::invalid_params().data(format!(
            "prompt has more than {MAX_PROMPT_BLOCKS} content blocks"
        )));
    }
    let text = blocks
        .iter()
        .map(|block| match block {
            acp::ContentBlock::Text(text) => Ok(text.text.clone()),
            acp::ContentBlock::ResourceLink(link) => Ok(link.uri.to_string()),
            _ => Err(AcpError::invalid_params()
                .data("prompt contains content the agent did not advertise")),
        })
        .collect::<AcpResult<Vec<_>>>()?
        .join("\n");
    if text.len() > MAX_PROMPT_BYTES {
        return Err(
            AcpError::invalid_params().data(format!("prompt exceeds {MAX_PROMPT_BYTES} bytes"))
        );
    }
    Ok(text)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn prompt_text_joins_supported_text_blocks() {
        let blocks = vec![
            acp::ContentBlock::from("first"),
            acp::ContentBlock::from("second"),
        ];
        assert_eq!(
            prompt_text(&blocks).expect("supported prompt"),
            "first\nsecond"
        );
    }

    #[test]
    fn prompt_text_rejects_unadvertised_content() {
        let image = serde_json::from_value::<acp::ContentBlock>(serde_json::json!({
            "type": "image",
            "data": "AA==",
            "mimeType": "image/png"
        }))
        .expect("valid ACP image block");
        assert!(prompt_text(&[image]).is_err());
    }

    #[test]
    fn prompt_text_rejects_oversized_input() {
        let oversized = "x".repeat(MAX_PROMPT_BYTES + 1);
        assert!(prompt_text(&[acp::ContentBlock::from(oversized)]).is_err());
    }
}
