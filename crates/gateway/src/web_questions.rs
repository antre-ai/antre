//! Questions answered from the web chat: the agent's `ask_user` tool and MCP
//! elicitation forms.
//!
//! A question is registered here, announced to clients with
//! `questions.requested`, and answered with the `questions.answer` RPC. Its
//! end, whatever caused it (an answer, the run stopping, a timeout, an answer
//! in a bound chat channel), is announced with `questions.resolved`. See
//! `docs/src/channel-questions.md`.

#[path = "web_questions/types.rs"]
pub mod types;

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use {
    antre_mcp::{
        ElicitationView, PendingElicitations,
        protocol::{ElicitAction, ElicitResult},
    },
    antre_protocol::scopes,
    antre_tools::ask_user::{UserAnswer, UserQuestion},
    time::OffsetDateTime,
    tokio::sync::oneshot,
    tracing::{debug, warn},
};

pub use types::{
    AnswerParams, ListParams, QuestionBody, QuestionOutcome, QuestionReply, QuestionResolved,
    WebQuestion,
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    methods::Caller,
    state::GatewayState,
};

/// Longest typed answer, in characters.
pub const MAX_ANSWER_CHARS: usize = 10_000;

pub const REQUESTED_EVENT: &str = "questions.requested";
pub const RESOLVED_EVENT: &str = "questions.resolved";

enum Responder {
    Ask(oneshot::Sender<UserAnswer>),
    Elicitation(Arc<PendingElicitations>),
}

struct Entry {
    question: WebQuestion,
    responder: Responder,
}

/// Questions waiting for a web answer, across all sessions.
#[derive(Default)]
pub struct WebQuestionBroker {
    pending: Mutex<Vec<Entry>>,
}

impl WebQuestionBroker {
    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<Entry>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn insert(&self, question: WebQuestion, responder: Responder) {
        self.lock().push(Entry {
            question,
            responder,
        });
    }

    fn take(&self, id: &str) -> Option<Entry> {
        let mut pending = self.lock();
        let index = pending.iter().position(|entry| entry.question.id == id)?;
        Some(pending.remove(index))
    }

    fn get(&self, id: &str) -> Option<WebQuestion> {
        self.lock()
            .iter()
            .find(|entry| entry.question.id == id)
            .map(|entry| entry.question.clone())
    }

    /// Pending questions in asking order. With a session, its own questions
    /// and those outside any session.
    #[must_use]
    pub fn list(&self, session_key: Option<&str>) -> Vec<WebQuestion> {
        self.lock()
            .iter()
            .filter(
                |entry| match (session_key, entry.question.session_key.as_deref()) {
                    (Some(wanted), Some(key)) => wanted == key,
                    _ => true,
                },
            )
            .map(|entry| entry.question.clone())
            .collect()
    }

    fn take_session(&self, session_key: &str) -> Vec<Entry> {
        let mut pending = self.lock();
        let (taken, kept) = std::mem::take(&mut *pending)
            .into_iter()
            .partition(|entry| entry.question.session_key.as_deref() == Some(session_key));
        *pending = kept;
        taken
    }
}

/// Removes its question when the asker stops waiting, however it stops: a
/// dropped tool future (the run was cancelled) counts as a cancellation.
#[must_use = "dropping the guard closes the question"]
pub struct QuestionGuard {
    state: Arc<GatewayState>,
    id: Option<String>,
}

impl QuestionGuard {
    #[must_use]
    pub fn id(&self) -> &str {
        self.id.as_deref().unwrap_or_default()
    }

    /// Close the question with `outcome` unless an answer already closed it.
    pub async fn close(mut self, outcome: QuestionOutcome) {
        let Some(id) = self.id.take() else {
            return;
        };
        if let Some(entry) = self.state.web_questions.take(&id) {
            announce_resolved(&self.state, &entry.question, outcome).await;
        }
    }
}

impl Drop for QuestionGuard {
    fn drop(&mut self) {
        let Some(id) = self.id.take() else {
            return;
        };
        let Some(entry) = self.state.web_questions.take(&id) else {
            return;
        };
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let state = Arc::clone(&self.state);
        runtime.spawn(async move {
            announce_resolved(&state, &entry.question, QuestionOutcome::Cancelled).await;
        });
    }
}

fn expires_at_ms(timeout: Duration) -> u64 {
    let now_ms = OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
    u64::try_from(now_ms)
        .unwrap_or_default()
        .saturating_add(u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX))
}

fn kind_label(body: &QuestionBody) -> &'static str {
    match body {
        QuestionBody::Ask { .. } => "ask",
        QuestionBody::Elicitation { .. } => "elicitation",
    }
}

/// The scope a client needs, besides `operator.read`, to see a question. An
/// MCP server's form goes only to those who may answer it, as its
/// `mcp.elicitation.*` events do; the agent's questions are part of the chat.
fn needed_scope(body: &QuestionBody) -> Option<&'static str> {
    match body {
        QuestionBody::Ask { .. } => None,
        QuestionBody::Elicitation { .. } => Some(scopes::APPROVALS),
    }
}

fn outcome_label(outcome: QuestionOutcome) -> &'static str {
    match outcome {
        QuestionOutcome::Answered => "answered",
        QuestionOutcome::Declined => "declined",
        QuestionOutcome::Cancelled => "cancelled",
        QuestionOutcome::TimedOut => "timed_out",
    }
}

async fn open(
    state: &Arc<GatewayState>,
    question: WebQuestion,
    responder: Responder,
) -> QuestionGuard {
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        antre_metrics::web_questions::ASKED_TOTAL,
        "kind" => kind_label(&question.body)
    )
    .increment(1);
    debug!(id = %question.id, kind = kind_label(&question.body), session = ?question.session_key, "web question pending");
    let payload = serde_json::to_value(&question).unwrap_or_default();
    let id = question.id.clone();
    let scope = needed_scope(&question.body);
    state.web_questions.insert(question, responder);
    broadcast(state, REQUESTED_EVENT, payload, BroadcastOpts {
        scope,
        ..Default::default()
    })
    .await;
    QuestionGuard {
        state: Arc::clone(state),
        id: Some(id),
    }
}

async fn announce_resolved(
    state: &Arc<GatewayState>,
    question: &WebQuestion,
    outcome: QuestionOutcome,
) {
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        antre_metrics::web_questions::RESOLVED_TOTAL,
        "outcome" => outcome_label(outcome)
    )
    .increment(1);
    debug!(id = %question.id, outcome = outcome_label(outcome), "web question closed");
    let payload = QuestionResolved {
        id: question.id.clone(),
        session_key: question.session_key.clone(),
        outcome,
    };
    broadcast(
        state,
        RESOLVED_EVENT,
        serde_json::to_value(payload).unwrap_or_default(),
        BroadcastOpts {
            scope: needed_scope(&question.body),
            ..Default::default()
        },
    )
    .await;
}

/// Show an `ask_user` question in the web chat of `session_key`. The
/// receiver yields the web answer.
pub(crate) async fn open_ask(
    state: &Arc<GatewayState>,
    session_key: &str,
    question: &UserQuestion,
    timeout: Duration,
) -> (QuestionGuard, oneshot::Receiver<UserAnswer>) {
    let (tx, rx) = oneshot::channel();
    let question = WebQuestion {
        id: uuid::Uuid::new_v4().to_string(),
        session_key: Some(session_key.to_string()),
        expires_at_ms: expires_at_ms(timeout),
        body: QuestionBody::Ask {
            question: question.question.trim().to_string(),
            options: question
                .options
                .iter()
                .map(|option| option.trim().to_string())
                .collect(),
            allow_free_text: question.accepts_free_text(),
        },
    };
    (open(state, question, Responder::Ask(tx)).await, rx)
}

/// Show an MCP elicitation form in the web chat. Answers resolve `store`.
pub(crate) async fn open_elicitation(
    state: &Arc<GatewayState>,
    view: &ElicitationView,
    store: Arc<PendingElicitations>,
) -> QuestionGuard {
    let question = WebQuestion {
        id: view.id.clone(),
        session_key: view.session_key.clone(),
        expires_at_ms: expires_at_ms(Duration::from_secs(view.timeout_secs)),
        body: QuestionBody::Elicitation {
            server: view.server.clone(),
            message: view.message.clone(),
            schema: view.schema.clone(),
        },
    };
    open(state, question, Responder::Elicitation(store)).await
}

/// What a valid reply resolves the question with.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Resolution {
    Ask(UserAnswer),
    Elicit(ElicitResult),
}

impl Resolution {
    fn outcome(&self) -> QuestionOutcome {
        match self {
            Self::Ask(UserAnswer::Cancelled) => QuestionOutcome::Cancelled,
            Self::Ask(UserAnswer::TimedOut) => QuestionOutcome::TimedOut,
            Self::Ask(_) => QuestionOutcome::Answered,
            Self::Elicit(result) => match result.action {
                ElicitAction::Accept => QuestionOutcome::Answered,
                ElicitAction::Decline => QuestionOutcome::Declined,
                ElicitAction::Cancel => QuestionOutcome::Cancelled,
            },
        }
    }
}

const DOES_NOT_FIT: &str = "This answer does not fit the question.";

/// Check `reply` against what `body` offered. Pure, so every case is tested
/// without a gateway.
pub(crate) fn decide(body: &QuestionBody, reply: QuestionReply) -> Result<Resolution, String> {
    match body {
        QuestionBody::Ask {
            options,
            allow_free_text,
            ..
        } => match reply {
            QuestionReply::Choice { index } => options
                .get(index)
                .map(|answer| {
                    Resolution::Ask(UserAnswer::Chose {
                        option_index: index,
                        answer: answer.clone(),
                    })
                })
                .ok_or_else(|| "That option is not available.".to_string()),
            QuestionReply::Text { text } => {
                if !allow_free_text {
                    return Err("This question only takes one of its options.".into());
                }
                let answer = text.trim();
                if answer.is_empty() {
                    return Err("The answer is empty.".into());
                }
                if answer.chars().count() > MAX_ANSWER_CHARS {
                    return Err(format!(
                        "The answer is longer than {MAX_ANSWER_CHARS} characters."
                    ));
                }
                Ok(Resolution::Ask(UserAnswer::Answered {
                    answer: answer.to_string(),
                }))
            },
            QuestionReply::Cancel => Ok(Resolution::Ask(UserAnswer::Cancelled)),
            QuestionReply::Form { .. } | QuestionReply::Decline => Err(DOES_NOT_FIT.into()),
        },
        QuestionBody::Elicitation { schema, .. } => match reply {
            QuestionReply::Form { content } => {
                schema.validate(&content)?;
                Ok(Resolution::Elicit(ElicitResult::accept(content)))
            },
            QuestionReply::Decline => Ok(Resolution::Elicit(ElicitResult::decline())),
            QuestionReply::Cancel => Ok(Resolution::Elicit(ElicitResult::cancel())),
            QuestionReply::Choice { .. } | QuestionReply::Text { .. } => Err(DOES_NOT_FIT.into()),
        },
    }
}

/// Who sent a `questions.answer` request.
pub(crate) struct Answerer<'a> {
    pub caller: Caller,
    pub conn_id: &'a str,
}

/// A session's question may only be answered by a browser or app client that
/// has that session open; API keys never answer.
async fn authorize(
    state: &GatewayState,
    answerer: &Answerer<'_>,
    question: &WebQuestion,
    claimed_session: Option<&str>,
) -> Result<(), String> {
    if answerer.caller != Caller::Interactive {
        return Err("Questions are answered from the web chat, not with an API key.".into());
    }
    let Some(session_key) = question.session_key.as_deref() else {
        return Ok(());
    };
    if claimed_session != Some(session_key) {
        return Err("This question belongs to another session.".into());
    }
    let active = state
        .client_registry
        .read()
        .await
        .active_sessions
        .get(answerer.conn_id)
        .cloned();
    if active.as_deref() != Some(session_key) {
        return Err("Open the session to answer its question.".into());
    }
    Ok(())
}

/// Answer a pending question from the web card. An invalid reply leaves the
/// question open so the user can fix it.
pub(crate) async fn answer(
    state: &Arc<GatewayState>,
    answerer: &Answerer<'_>,
    params: AnswerParams,
) -> Result<QuestionOutcome, String> {
    let question = state
        .web_questions
        .get(&params.id)
        .ok_or_else(|| "This question is no longer waiting for an answer.".to_string())?;
    authorize(state, answerer, &question, params.session_key.as_deref()).await?;
    let resolution = decide(&question.body, params.reply)?;
    let entry = state
        .web_questions
        .take(&params.id)
        .ok_or_else(|| "This question is no longer waiting for an answer.".to_string())?;
    let outcome = resolution.outcome();
    let delivered = deliver(&params.id, entry.responder, resolution).await;
    announce_resolved(state, &entry.question, outcome).await;
    delivered.map(|()| outcome)
}

async fn deliver(id: &str, responder: Responder, resolution: Resolution) -> Result<(), String> {
    match (responder, resolution) {
        (Responder::Ask(tx), Resolution::Ask(answer)) => tx
            .send(answer)
            .map_err(|_| "The agent stopped waiting for this answer.".to_string()),
        (Responder::Elicitation(store), Resolution::Elicit(result)) => {
            store.resolve(id, result).await.map(|_| ())
        },
        _ => Err(DOES_NOT_FIT.into()),
    }
}

/// The run of `session_key` stopped: cancel its questions.
pub(crate) async fn cancel_session(state: &Arc<GatewayState>, session_key: &str) {
    for entry in state.web_questions.take_session(session_key) {
        let resolution = match &entry.question.body {
            QuestionBody::Ask { .. } => Resolution::Ask(UserAnswer::Cancelled),
            QuestionBody::Elicitation { .. } => Resolution::Elicit(ElicitResult::cancel()),
        };
        if let Err(error) = deliver(&entry.question.id, entry.responder, resolution).await {
            debug!(id = %entry.question.id, %error, "question already closed");
        }
        announce_resolved(state, &entry.question, QuestionOutcome::Cancelled).await;
    }
}

/// Session keys whose questions nobody can see in the web chat.
#[must_use]
pub(crate) fn is_unattended(session_key: &str) -> bool {
    session_key.starts_with("cron:")
}

/// Pending questions a client with the `granted` scopes may see, in asking
/// order. With a session, its own questions and those outside any session.
#[must_use]
pub(crate) fn visible(
    state: &GatewayState,
    session_key: Option<&str>,
    granted: &[String],
) -> Vec<WebQuestion> {
    let grants = |needed: &str| {
        granted
            .iter()
            .any(|scope| scope == scopes::ADMIN || scope == needed)
    };
    state
        .web_questions
        .list(session_key)
        .into_iter()
        .filter(|question| needed_scope(&question.body).is_none_or(grants))
        .collect()
}

/// Pending questions as JSON, for the `sessions.switch` payload.
#[must_use]
pub(crate) fn pending_json(
    state: &GatewayState,
    session_key: &str,
    granted: &[String],
) -> serde_json::Value {
    serde_json::to_value(visible(state, Some(session_key), granted)).unwrap_or_else(|error| {
        warn!(%error, "failed to serialize pending questions");
        serde_json::Value::Array(Vec::new())
    })
}

#[cfg(test)]
#[path = "web_questions/tests.rs"]
mod tests;
