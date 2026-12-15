//! Route a request to passthrough or agent mode and record its usage.

use std::{sync::Arc, time::Duration};

use {
    antre_auth::{ApiKeyUsageEvent, CredentialStore},
    axum::http::HeaderMap,
    futures::StreamExt,
};

use crate::{
    access::{KeyGrant, Target},
    agent::{self, AgentRequest},
    convert::agent_text,
    error::ApiError,
    passthrough,
    state::ApiState,
    turn::{Prompt, TurnAccumulator, TurnEvent, TurnStream},
};

/// Start the turn `model` names. Fails before streaming when the key may
/// not use the model, the model is unknown, or the prompt does not fit the
/// mode.
pub async fn start_turn(
    api: &ApiState,
    grant: &KeyGrant,
    model: &str,
    prompt: Prompt,
    stream: bool,
    headers: &HeaderMap,
) -> Result<TurnStream, ApiError> {
    let state = &api.gateway;
    let target = Target::parse(model);
    // Same answer for "unknown" and "not allowed", so a key cannot probe
    // which agents or models exist.
    if !grant.allows(&target) {
        return Err(ApiError::model_not_found(model));
    }
    let turn = match &target {
        Target::Model(id) => {
            let provider = passthrough::resolve_provider(state, id).await?;
            passthrough::stream_turn(provider, prompt)?
        },
        Target::Agent(agent_id) => {
            agent::ensure_agent_exists(state, agent_id).await?;
            let text = agent_text(&prompt)?;
            let client_session = headers
                .get(agent::SESSION_HEADER)
                .and_then(|value| value.to_str().ok());
            let config = state.config();
            let session_key = agent::session_key(grant.key_id, client_session)?;
            agent::open_session(state, &session_key, grant.key_id).await?;
            let request = AgentRequest {
                agent_id: agent_id.clone(),
                session_key,
                text,
                tools: config.openai_api.agent_tools,
                timeout: Duration::from_secs(config.openai_api.agent_timeout_secs.max(1)),
            };
            if stream {
                agent::run(Arc::clone(state), request)
            } else {
                agent::run_to_completion(Arc::clone(state), request)
            }
        },
    };
    Ok(record_usage(
        api.credentials.clone(),
        grant.key_id,
        target.label(),
        turn,
    ))
}

/// Records the turn once it ends, also when the client disconnects first.
struct UsageRecorder {
    store: Option<Arc<CredentialStore>>,
    key_id: i64,
    model: String,
    acc: TurnAccumulator,
    finished: bool,
    failed: bool,
}

impl UsageRecorder {
    fn observe(&mut self, event: &Result<TurnEvent, ApiError>) {
        match event {
            Ok(event) => {
                self.finished |= matches!(event, TurnEvent::Finished(_));
                self.acc.push(event);
            },
            Err(_) => self.failed = true,
        }
    }
}

impl Drop for UsageRecorder {
    fn drop(&mut self) {
        let Some(store) = self.store.take() else {
            return;
        };
        let usage = self.acc.usage();
        let failed = self.failed || !self.finished;
        let key_id = self.key_id;
        let model = std::mem::take(&mut self.model);
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            "antre_openai_api_requests_total",
            "outcome" => if failed { "error" } else { "ok" }
        )
        .increment(1);
        tokio::spawn(async move {
            let event = ApiKeyUsageEvent {
                key_id,
                model: &model,
                input_tokens: usage.input_tokens,
                output_tokens: usage.output_tokens,
                failed,
            };
            if let Err(error) = store.record_api_key_usage(&event).await {
                tracing::warn!(%error, key_id, "could not record OpenAI API usage");
            }
        });
    }
}

fn record_usage(
    store: Option<Arc<CredentialStore>>,
    key_id: i64,
    model: String,
    mut turn: TurnStream,
) -> TurnStream {
    Box::pin(async_stream::stream! {
        let mut recorder = UsageRecorder {
            store,
            key_id,
            model,
            acc: TurnAccumulator::default(),
            finished: false,
            failed: false,
        };
        while let Some(event) = turn.next().await {
            recorder.observe(&event);
            yield event;
        }
    })
}

/// Usage label of requests refused before a turn started. The requested
/// model is not stored: a client could fill the table with made-up names.
pub const REJECTED_LABEL: &str = "(rejected)";

/// Record a request that failed before its turn started.
pub fn record_rejected(api: &ApiState, key_id: i64) {
    let Some(store) = api.credentials.clone() else {
        return;
    };
    tokio::spawn(async move {
        let event = ApiKeyUsageEvent {
            key_id,
            model: REJECTED_LABEL,
            failed: true,
            ..ApiKeyUsageEvent::default()
        };
        if let Err(error) = store.record_api_key_usage(&event).await {
            tracing::warn!(%error, key_id, "could not record OpenAI API usage");
        }
    });
}
