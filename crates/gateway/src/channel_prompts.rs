//! Approvals and questions asked in the chat channel a session is bound to.
//!
//! The broker sends a [`ChannelPrompt`] the way the channel declares it can
//! render one (buttons, poll, or the numbered text fallback), keeps it
//! pending, and resolves the waiting request from a button press or a typed
//! reply. Who may answer is checked here for every channel; see
//! `docs/src/channel-questions.md`.

#[path = "channel_prompts/ask_user.rs"]
mod ask_user;
#[path = "channel_prompts/build.rs"]
pub(crate) mod build;
#[path = "channel_prompts/decide.rs"]
pub(crate) mod decide;

use std::sync::Arc;

use {
    antre_channels::{ChannelPrompt, ChannelReplyTarget, PromptKind, PromptReply, prompt},
    antre_mcp::protocol::ElicitResult,
    tokio::sync::Mutex,
    tracing::{debug, warn},
};

pub(crate) use {
    ask_user::GatewayUserAsker,
    decide::{Decision, PromptHandler},
};

use crate::{
    approval::{MAX_COMMAND_PREVIEW_LEN, session_channel_target, truncate_command_preview},
    state::GatewayState,
};

struct PendingPrompt {
    prompt: ChannelPrompt,
    target: ChannelReplyTarget,
    handler: PromptHandler,
}

/// Result of offering a typed channel message to the pending prompts.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TextAnswer {
    /// No prompt waits in this chat.
    NotAnswer,
    /// The message answered a prompt; send this confirmation and stop.
    Handled(String),
    /// A prompt waits but the message is not an answer to it: send this
    /// reminder and pass the message on as usual.
    Reminder(String),
}

/// Prompts waiting for an answer, across all channel chats.
#[derive(Default)]
pub struct ChannelPromptBroker {
    pending: Mutex<Vec<PendingPrompt>>,
}

fn same_chat(left: &ChannelReplyTarget, right: &ChannelReplyTarget) -> bool {
    left.channel_type == right.channel_type
        && left.account_id == right.account_id
        && left.chat_id == right.chat_id
        && left.thread_id == right.thread_id
}

impl ChannelPromptBroker {
    /// Send `prompt` to the chat `session_key` is bound to and keep it
    /// pending. `Ok(false)` when the session has no channel binding.
    pub(crate) async fn ask(
        &self,
        state: &GatewayState,
        session_key: Option<&str>,
        prompt: ChannelPrompt,
        handler: PromptHandler,
    ) -> anyhow::Result<bool> {
        let Some(target) = session_channel_target(state, session_key).await else {
            return Ok(false);
        };
        send_prompt(state, &target, &prompt).await?;
        debug!(prompt_id = %prompt.id, kind = ?prompt.kind, chat = %target.chat_id, "channel prompt pending");
        self.pending.lock().await.push(PendingPrompt {
            prompt,
            target,
            handler,
        });
        Ok(true)
    }

    async fn take_where(&self, matches: impl Fn(&PendingPrompt) -> bool) -> Option<PendingPrompt> {
        let mut pending = self.pending.lock().await;
        let index = pending.iter().position(matches)?;
        Some(pending.remove(index))
    }

    /// Stop waiting on a prompt that was answered elsewhere or timed out, and
    /// tell its chat with `notice` so nobody answers into the void.
    async fn close(&self, state: &GatewayState, entry: Option<PendingPrompt>, notice: &str) {
        let Some(entry) = entry else {
            return;
        };
        notify(state, &entry.target, notice).await;
    }

    /// The approval `request_id` was decided outside this chat (web UI,
    /// `/approve`, timeout).
    pub(crate) async fn close_approval(
        &self,
        state: &GatewayState,
        request_id: &str,
        notice: impl FnOnce(&str) -> String,
    ) {
        let entry = self
            .take_where(|entry| entry.handler.approval_id() == Some(request_id))
            .await;
        let command = match entry.as_ref().map(|entry| &entry.handler) {
            Some(PromptHandler::Approval { command, .. }) => {
                truncate_command_preview(command, MAX_COMMAND_PREVIEW_LEN).into_owned()
            },
            _ => return,
        };
        self.close(state, entry, &notice(&command)).await;
    }

    /// The elicitation `id` finished without a channel answer.
    pub(crate) async fn close_elicitation(&self, state: &GatewayState, id: &str, notice: &str) {
        let entry = self
            .take_where(|entry| entry.handler.elicitation_id() == Some(id))
            .await;
        self.close(state, entry, notice).await;
    }

    /// The prompt `prompt_id` stopped waiting (question timeout).
    pub(crate) async fn close_prompt(&self, state: &GatewayState, prompt_id: &str, notice: &str) {
        let entry = self.take_where(|entry| entry.prompt.id == prompt_id).await;
        self.close(state, entry, notice).await;
    }

    /// Answer from button callback data. `None` when `data` is not a prompt
    /// callback, so the caller handles it as before.
    pub(crate) async fn answer_interaction(
        &self,
        state: &Arc<GatewayState>,
        data: &str,
        reply_to: &ChannelReplyTarget,
        sender_id: Option<&str>,
    ) -> Option<String> {
        let (prompt_id, index) = prompt::parse_callback(data)?;
        Some(
            self.answer(
                state,
                prompt_id,
                PromptReply::Choice(index),
                reply_to,
                sender_id,
            )
            .await,
        )
    }

    /// Offer a typed message to the newest prompt waiting in its chat.
    pub(crate) async fn answer_text(
        &self,
        state: &Arc<GatewayState>,
        text: &str,
        reply_to: &ChannelReplyTarget,
        sender_id: Option<&str>,
    ) -> TextAnswer {
        // Buttons that echo their callback data as a message (Teams imBack).
        if let Some(message) = self
            .answer_interaction(state, text, reply_to, sender_id)
            .await
        {
            return TextAnswer::Handled(message);
        }
        let newest = {
            let pending = self.pending.lock().await;
            pending
                .iter()
                .rev()
                .find(|entry| same_chat(&entry.target, reply_to))
                .map(|entry| entry.prompt.clone())
        };
        let Some(prompt) = newest else {
            return TextAnswer::NotAnswer;
        };
        match prompt.parse_reply(text) {
            Some(reply) => TextAnswer::Handled(
                self.answer(state, &prompt.id, reply, reply_to, sender_id)
                    .await,
            ),
            None => TextAnswer::Reminder(format!(
                "A question is still waiting for an answer:\n{}",
                prompt.fallback_text()
            )),
        }
    }

    async fn answer(
        &self,
        state: &Arc<GatewayState>,
        prompt_id: &str,
        reply: PromptReply,
        reply_to: &ChannelReplyTarget,
        sender_id: Option<&str>,
    ) -> String {
        let found = {
            let pending = self.pending.lock().await;
            pending
                .iter()
                .find(|entry| entry.prompt.id == prompt_id)
                .map(|entry| (entry.prompt.kind, entry.target.clone()))
        };
        let Some((kind, target)) = found else {
            return "This question is no longer waiting for an answer.".into();
        };
        if !same_chat(&target, reply_to) {
            return "This question belongs to another chat.".into();
        }
        if let Err(denied) =
            crate::channel_events::authorize_prompt_answer(state, kind, reply_to, sender_id).await
        {
            return denied;
        }
        let (entry, decision) = {
            let mut pending = self.pending.lock().await;
            let Some(index) = pending
                .iter()
                .position(|entry| entry.prompt.id == prompt_id)
            else {
                return "This question is no longer waiting for an answer.".into();
            };
            let entry = &pending[index];
            match decide::decide(&entry.prompt, &entry.handler, reply) {
                Ok(decision) => (pending.remove(index), decision),
                Err(message) => return message,
            }
        };
        apply(state, entry.handler, decision).await
    }
}

/// Carry out a decision. Runs without the broker lock: resolving an approval
/// broadcasts, and the broadcaster calls back into the broker.
async fn apply(state: &GatewayState, handler: PromptHandler, decision: Decision) -> String {
    match (handler, decision) {
        (
            PromptHandler::Approval {
                request_id,
                command,
            },
            decision,
        ) => {
            let (approved, always) = match decision {
                Decision::Approve { always } => (true, always),
                _ => (false, false),
            };
            let mut params = serde_json::json!({
                "requestId": request_id,
                "decision": if approved { "approved" } else { "denied" },
            });
            // Chats always-allow the exact command; widening is a web choice.
            if always {
                params["command"] = serde_json::json!(command);
            }
            let preview = truncate_command_preview(&command, MAX_COMMAND_PREVIEW_LEN);
            match state.services.exec_approval.resolve(params).await {
                Ok(result) if always && result["remembered"] == serde_json::json!(false) => {
                    format!("Allowed once: `{preview}` (it cannot be always-allowed)")
                },
                Ok(_) if always => format!("Always allowed: `{preview}`"),
                Ok(_) if approved => format!("Allowed once: `{preview}`"),
                Ok(_) => format!("Denied: `{preview}`"),
                Err(error) => format!("Could not record the answer for `{preview}`: {error}"),
            }
        },
        (
            PromptHandler::Elicitation {
                store, id, server, ..
            },
            decision,
        ) => {
            let (result, done) = match decision {
                Decision::ElicitAccept(content) => (
                    ElicitResult::accept(content),
                    format!("Sent to MCP server '{server}'."),
                ),
                Decision::ElicitDecline => (
                    ElicitResult::decline(),
                    format!("Declined MCP server '{server}'."),
                ),
                _ => (
                    ElicitResult::cancel(),
                    format!("Cancelled the question from MCP server '{server}'."),
                ),
            };
            match store.resolve(&id, result).await {
                Ok(_) => done,
                Err(error) => {
                    format!("Could not send the answer to MCP server '{server}': {error}")
                },
            }
        },
        (PromptHandler::Question { tx, .. }, Decision::Question(answer)) => {
            let done = match &answer {
                antre_tools::ask_user::UserAnswer::Cancelled => "Question cancelled.".to_string(),
                antre_tools::ask_user::UserAnswer::Chose { answer, .. }
                | antre_tools::ask_user::UserAnswer::Answered { answer } => {
                    format!("Answer sent: {answer}")
                },
                antre_tools::ask_user::UserAnswer::TimedOut => "Question expired.".to_string(),
            };
            if tx.send(answer).is_err() {
                return "The agent stopped waiting for this answer.".into();
            }
            done
        },
        (PromptHandler::Question { .. }, _) => "This answer does not fit the question.".into(),
    }
}

/// Render `prompt` for the target channel: natively when its declared
/// support allows, otherwise (or when the native send fails) as text.
async fn send_prompt(
    state: &GatewayState,
    target: &ChannelReplyTarget,
    prompt: &ChannelPrompt,
) -> anyhow::Result<()> {
    let outbound = state
        .services
        .channel_outbound_arc()
        .ok_or_else(|| anyhow::anyhow!("channel outbound not available"))?;
    let to = target.outbound_to();
    let support = target.channel_type.descriptor().capabilities.prompts;
    if let Some(message) = prompt.interactive(&support) {
        match outbound
            .send_interactive(&target.account_id, &to, &message, None)
            .await
        {
            Ok(()) => return Ok(()),
            Err(error) => {
                warn!(%error, channel = %target.channel_type, "native prompt failed, sending text");
            },
        }
    }
    outbound
        .send_text(&target.account_id, &to, &prompt.fallback_text(), None)
        .await?;
    Ok(())
}

/// Send `text` to `target`, logging (not failing) on error.
pub(crate) async fn notify(state: &GatewayState, target: &ChannelReplyTarget, text: &str) {
    let Some(outbound) = state.services.channel_outbound_arc() else {
        return;
    };
    if let Err(error) = outbound
        .send_text(&target.account_id, &target.outbound_to(), text, None)
        .await
    {
        warn!(%error, chat = %target.chat_id, "failed to send prompt notice");
    }
}

/// Whether senders of `kind` answers must be operators in a direct chat.
#[must_use]
pub(crate) fn needs_operator(kind: PromptKind) -> bool {
    kind == PromptKind::Approval
}

#[cfg(test)]
#[path = "channel_prompts/tests.rs"]
mod tests;
