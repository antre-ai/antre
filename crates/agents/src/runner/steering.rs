//! Guidance the user sends while a run is active, injected between iterations.

use std::sync::Arc;

use tokio::sync::Mutex;

use crate::model::ChatMessage;

/// One piece of mid-run guidance. `seq` is the client sequence number of the
/// queued chat message it came from; channel `/steer` commands have none.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SteerNote {
    pub text: String,
    pub seq: Option<u64>,
}

impl SteerNote {
    #[must_use]
    pub fn new(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            seq: None,
        }
    }

    #[must_use]
    pub fn from_queued(text: impl Into<String>, seq: u64) -> Self {
        Self {
            text: text.into(),
            seq: Some(seq),
        }
    }
}

/// Shared inbox the agent loop drains between iterations.
pub type SteerInbox = Arc<Mutex<Vec<SteerNote>>>;

/// The system note the model sees for steering text. A system role avoids
/// consecutive user messages, which strict providers reject.
#[must_use]
pub fn steering_system_note(text: &str) -> String {
    format!("[Steering note from the user — adjust your approach accordingly]: {text}")
}

/// Move every pending note into `messages` as one system note and return the
/// notes taken, so the caller can report which ones reached the model.
pub(crate) async fn drain_steer_inbox(
    inbox: &SteerInbox,
    messages: &mut Vec<ChatMessage>,
) -> Vec<SteerNote> {
    let notes: Vec<SteerNote> = inbox.lock().await.drain(..).collect();
    if notes.is_empty() {
        return notes;
    }
    let combined = notes
        .iter()
        .map(|note| note.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    tracing::debug!(steer_bytes = combined.len(), "injecting steering guidance");
    messages.push(ChatMessage::system(steering_system_note(&combined)));
    notes
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn drain_joins_notes_into_one_system_message_and_empties_the_inbox() {
        let inbox: SteerInbox = Arc::new(Mutex::new(vec![
            SteerNote::new("use rust"),
            SteerNote::from_queued("and add tests", 7),
        ]));
        let mut messages = Vec::new();

        let taken = drain_steer_inbox(&inbox, &mut messages).await;

        assert_eq!(taken, vec![
            SteerNote::new("use rust"),
            SteerNote::from_queued("and add tests", 7)
        ]);
        assert!(inbox.lock().await.is_empty());
        assert_eq!(messages.len(), 1);
        let ChatMessage::System { content } = &messages[0] else {
            panic!("expected a system note");
        };
        assert!(content.ends_with("use rust\nand add tests"));
    }

    #[tokio::test]
    async fn drain_of_an_empty_inbox_adds_nothing() {
        let inbox: SteerInbox = Arc::new(Mutex::new(Vec::new()));
        let mut messages = Vec::new();
        assert!(drain_steer_inbox(&inbox, &mut messages).await.is_empty());
        assert!(messages.is_empty());
    }
}
