//! After a restart, replay the messages that were waiting behind a run.
//!
//! The stored params already carry the deferred-turn restrictions applied
//! when they were queued (public context and tool policy for channel turns),
//! so the replay goes through the normal queue drain unchanged.

use {
    antre_sessions::queued_turns::{QueuedTurn, QueuedTurnStore, QueuedTurns},
    serde_json::Value,
    tracing::{info, warn},
};

use {
    super::queue_drain,
    crate::{
        service::{LiveChatService, queue_journal::QueuedTurnJournal, types::QueuedMessage},
        types::now_ms,
    },
};

const PREVIEW_CHARS: usize = 200;
const EXPIRED_TITLE: &str = "Message not answered";

#[derive(Debug, PartialEq, Eq)]
enum Fate {
    Replay,
    /// Waited longer than `chat.delivery.queued_turn_max_age_secs`.
    Expired,
    /// A steering message the run already used before the restart.
    Used,
}

fn fate(turn: &QueuedTurn, history: &[Value], now_ms: i64, max_age_ms: i64) -> Fate {
    if turn.steering && reached_the_run(turn, history) {
        return Fate::Used;
    }
    if now_ms.saturating_sub(turn.queued_at_ms) > max_age_ms {
        return Fate::Expired;
    }
    Fate::Replay
}

/// A steering message the run used is saved in the history with its client
/// `seq`. That seq restarts at 1 on a page reload, so only messages saved
/// after the turn was queued count.
fn reached_the_run(turn: &QueuedTurn, history: &[Value]) -> bool {
    let Some(seq) = turn.params.get("_seq").and_then(Value::as_u64) else {
        return false;
    };
    history.iter().any(|message| {
        message.get("role").and_then(Value::as_str) == Some("user")
            && message.get("steered").and_then(Value::as_bool) == Some(true)
            && message.get("seq").and_then(Value::as_u64) == Some(seq)
            && message
                .get("created_at")
                .and_then(Value::as_i64)
                .is_some_and(|at| at >= turn.queued_at_ms)
    })
}

fn expired_notice(params: &Value) -> String {
    let intro = "Antre restarted while this message was waiting for the previous reply, and it is \
                 now too old to answer. Send it again if you still need a reply.";
    let content_text = params
        .get("content")
        .and_then(Value::as_array)
        .and_then(|blocks| {
            blocks
                .iter()
                .find(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        })
        .and_then(|block| block.get("text"));
    let text = params
        .get("text")
        .or_else(|| params.get("message"))
        .or(content_text)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim();
    if text.is_empty() {
        return intro.to_string();
    }
    let mut preview: String = text.chars().take(PREVIEW_CHARS).collect();
    if text.chars().count() > PREVIEW_CHARS {
        preview.push('…');
    }
    format!("{intro}\n\n> {}", preview.replace('\n', "\n> "))
}

impl LiveChatService {
    /// Keep the session queues in `store` from now on, and replay what it
    /// held from before the restart. Messages too old to answer get a notice
    /// in their session and its channel instead.
    #[tracing::instrument(skip_all)]
    pub async fn restore_queued_turns(&self, store: QueuedTurnStore) {
        let stored = store.load().await.unwrap_or_else(|error| {
            warn!(%error, "failed to load queued turns; nothing to replay");
            QueuedTurns::new()
        });
        let max_age_ms = i64::try_from(
            self.config
                .chat
                .delivery
                .queued_turn_max_age_secs
                .saturating_mul(1000),
        )
        .unwrap_or(i64::MAX);
        let now = i64::try_from(now_ms()).unwrap_or(i64::MAX);

        let mut sessions = Vec::new();
        for (session_key, turns) in &stored {
            let history = if turns.iter().any(|turn| turn.steering) {
                self.session_store
                    .read(session_key)
                    .await
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            let mut replay = Vec::new();
            let mut expired = Vec::new();
            for turn in turns {
                match fate(turn, &history, now, max_age_ms) {
                    Fate::Replay => replay.push(QueuedMessage {
                        params: turn.params.clone(),
                        queued_at_ms: turn.queued_at_ms,
                    }),
                    Fate::Expired => expired.push(expired_notice(&turn.params)),
                    Fate::Used => {},
                }
            }
            if !replay.is_empty() {
                let mut queues = self.message_queue.write().await;
                let queue = queues.entry(session_key.clone()).or_default();
                // They arrived before anything queued since startup.
                for message in replay.into_iter().rev() {
                    queue.messages.push_front(message);
                }
            }
            info!(
                session = %session_key,
                stored = turns.len(),
                expired = expired.len(),
                "restoring queued turns"
            );
            sessions.push((session_key.clone(), expired));
        }

        // Attached once the stored turns are back in memory, so the first
        // snapshot holds them, and drops what is expired or already used.
        self.message_queue
            .attach(QueuedTurnJournal::spawn(store, stored));
        drop(self.message_queue.write().await);

        for (session_key, expired) in sessions {
            if expired.is_empty() {
                queue_drain::drain_and_replay(
                    &self.message_queue,
                    &session_key,
                    self.config.chat.message_queue_mode,
                    &self.state,
                )
                .await;
                continue;
            }
            let posted = self
                .with_session_lane(&session_key, async {
                    for text in &expired {
                        self.post_outside_run(&session_key, EXPIRED_TITLE, text, None)
                            .await?;
                    }
                    Ok(())
                })
                .await;
            if let Err(error) = posted {
                warn!(session = %session_key, %error, "failed to post the expired queued turn notice");
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "queue_restore_tests.rs"]
mod tests;
