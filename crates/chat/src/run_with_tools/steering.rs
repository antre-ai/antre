//! Steering during a run: forward notes from the board into the agent
//! loop, and record the queued messages the loop injected.

use std::{sync::Arc, time::Duration};

use {
    antre_agents::runner::{SteerInbox, SteerNote},
    antre_sessions::{MessageContent, PersistedMessage, store::SessionStore},
    serde_json::Value,
    tracing::warn,
};

use crate::{runtime::ChatRuntime, types::now_ms};

use super::AbortTask;

const POLL_INTERVAL: Duration = Duration::from_millis(500);

/// Poll the board and move notes into the loop's inbox until dropped.
pub(super) fn spawn_steer_forwarder(
    state: &Arc<dyn ChatRuntime>,
    session_key: &str,
    inbox: &SteerInbox,
) -> Option<AbortTask> {
    let board = state.steer_board()?;
    let session_key = session_key.to_string();
    let inbox = Arc::clone(inbox);
    Some(AbortTask::new(tokio::spawn(async move {
        // Notes left from an earlier run belong to that run.
        let _ = board.take_pending(&session_key);
        loop {
            tokio::time::sleep(POLL_INTERVAL).await;
            let notes = board.take_pending(&session_key);
            if !notes.is_empty() {
                inbox.lock().await.extend(notes);
            }
        }
    })))
}

/// The user message saved for a queued message that reached the run.
pub(super) fn steered_user_message(note: &SteerNote, run_id: &str) -> PersistedMessage {
    PersistedMessage::User {
        content: MessageContent::Text(note.text.clone()),
        created_at: Some(now_ms()),
        audio: None,
        documents: None,
        channel: None,
        seq: note.seq,
        run_id: Some(run_id.to_string()),
        steered: true,
        origin: None,
    }
}

/// Mark the notes applied, save the queued ones in the session history and
/// build the `steer_applied` event for the UI.
pub(super) async fn on_steer_applied(
    state: &Arc<dyn ChatRuntime>,
    store: Option<&Arc<SessionStore>>,
    session_key: &str,
    run_id: &str,
    notes: Vec<SteerNote>,
) -> Value {
    if let Some(board) = state.steer_board() {
        board.mark_applied(session_key, &notes);
    }
    let queued: Vec<&SteerNote> = notes.iter().filter(|note| note.seq.is_some()).collect();
    if let Some(store) = store {
        for note in &queued {
            let message = steered_user_message(note, run_id);
            if let Err(error) = store.append(session_key, &message.to_value()).await {
                warn!(session = %session_key, %error, "failed to persist steered message");
            }
        }
    }
    serde_json::json!({
        "runId": run_id,
        "sessionKey": session_key,
        "state": "steer_applied",
        "messages": queued
            .iter()
            .map(|note| serde_json::json!({ "seq": note.seq, "text": note.text }))
            .collect::<Vec<_>>(),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn steered_message_keeps_the_client_seq_and_run() {
        let value =
            steered_user_message(&SteerNote::from_queued("shorter please", 9), "run-1").to_value();
        assert_eq!(value["role"], "user");
        assert_eq!(value["content"], "shorter please");
        assert_eq!(value["seq"], 9);
        assert_eq!(value["run_id"], "run-1");
        assert_eq!(value["steered"], true);
    }
}
