//! `chat.inject_queued`: hand a queued message to the running reply.

use {
    antre_service_traits::ServiceResult,
    serde_json::{Value, json},
    tracing::info,
};

use crate::{
    service::{LiveChatService, queue::start_steering, types::QueuedMessage},
    steering::SteerNote,
    types::{BroadcastOpts, broadcast},
};

/// Only plain text can be injected: the loop adds it as a system note.
fn injectable_text(message: &QueuedMessage) -> Option<&str> {
    let params = &message.params;
    if params.get("content").is_some() || params.get("_document_files").is_some() {
        return None;
    }
    params
        .get("text")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
}

impl LiveChatService {
    pub(super) async fn inject_queued_impl(&self, params: Value) -> ServiceResult {
        let session_key = params
            .get("sessionKey")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing 'sessionKey'".to_string())?;
        let seq = params
            .get("seq")
            .and_then(Value::as_u64)
            .ok_or_else(|| "missing 'seq'".to_string())?;
        let board = self
            .state
            .steer_board()
            .ok_or_else(|| "steering a running reply is not supported".to_string())?;

        // The queue lock is held across the active-run check so a run that
        // ends meanwhile returns this message to the queue instead of losing it.
        let mut queues = self.message_queue.write().await;
        let active = self
            .active_runs_by_session
            .read()
            .await
            .contains_key(session_key);
        if !active {
            return Ok(json!({ "injected": false, "reason": "idle", "seq": seq }));
        }
        let Some(message) = queues
            .get(session_key)
            .and_then(|queue| {
                queue
                    .messages
                    .iter()
                    .find(|m| m.params.get("_seq").and_then(Value::as_u64) == Some(seq))
            })
            .cloned()
        else {
            return Err(format!("no queued message with seq {seq}").into());
        };
        let Some(text) = injectable_text(&message).map(str::to_string) else {
            return Ok(json!({ "injected": false, "reason": "attachments", "seq": seq }));
        };
        start_steering(&mut queues, session_key, seq);
        board.push(session_key, SteerNote::from_queued(text, seq));
        drop(queues);

        info!(session = %session_key, seq, "queued message handed to the running reply");
        broadcast(
            &self.state,
            "chat",
            json!({ "sessionKey": session_key, "state": "steer_pending", "seq": seq }),
            BroadcastOpts::default(),
        )
        .await;
        Ok(json!({ "injected": true, "seq": seq }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn queued(params: Value) -> QueuedMessage {
        QueuedMessage::new(params)
    }

    #[test]
    fn only_plain_text_messages_can_be_injected() {
        assert_eq!(
            injectable_text(&queued(json!({"text": "go on", "_seq": 1}))),
            Some("go on")
        );
        assert_eq!(injectable_text(&queued(json!({"text": "  "}))), None);
        assert_eq!(
            injectable_text(&queued(json!({"content": [{"type": "text", "text": "x"}]}))),
            None
        );
        assert_eq!(
            injectable_text(&queued(json!({"text": "see file", "_document_files": []}))),
            None
        );
    }
}
