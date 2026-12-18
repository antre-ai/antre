//! The per-session message queues, with a copy in SQLite so a restart can
//! replay what was waiting.
//!
//! Every write guard records a snapshot of all queues when it is released,
//! still under the lock, so the snapshots reach the writer task in the order
//! the queues changed. The writer stores only the sessions whose queue
//! differs from what it last wrote.

use std::{
    collections::HashMap,
    ops::{Deref, DerefMut},
    sync::OnceLock,
};

use {
    antre_sessions::queued_turns::{QueuedTurn, QueuedTurnStore, QueuedTurns},
    tokio::sync::{RwLock, RwLockWriteGuard, mpsc},
    tracing::warn,
};

use super::{chat_impl::sync_waiters, types::SessionMessageQueue};

type Queues = HashMap<String, SessionMessageQueue>;

#[derive(Default)]
pub(in crate::service) struct MessageQueues {
    queues: RwLock<Queues>,
    journal: OnceLock<QueuedTurnJournal>,
}

impl From<Queues> for MessageQueues {
    fn from(queues: Queues) -> Self {
        Self {
            queues: RwLock::new(queues),
            journal: OnceLock::new(),
        }
    }
}

impl MessageQueues {
    pub(in crate::service) async fn read(&self) -> tokio::sync::RwLockReadGuard<'_, Queues> {
        self.queues.read().await
    }

    pub(in crate::service) async fn write(&self) -> QueuesWriteGuard<'_> {
        QueuesWriteGuard {
            guard: self.queues.write().await,
            journal: self.journal.get(),
        }
    }

    /// Record every later change in `journal`.
    pub(in crate::service) fn attach(&self, journal: QueuedTurnJournal) {
        if self.journal.set(journal).is_err() {
            warn!("queued turns are already being recorded; ignoring a second store");
        }
    }

    #[cfg(test)]
    pub(in crate::service) fn journal(&self) -> Option<&QueuedTurnJournal> {
        self.journal.get()
    }
}

pub(in crate::service) struct QueuesWriteGuard<'a> {
    guard: RwLockWriteGuard<'a, Queues>,
    journal: Option<&'a QueuedTurnJournal>,
}

impl Deref for QueuesWriteGuard<'_> {
    type Target = Queues;

    fn deref(&self) -> &Queues {
        &self.guard
    }
}

impl DerefMut for QueuesWriteGuard<'_> {
    fn deref_mut(&mut self) -> &mut Queues {
        &mut self.guard
    }
}

impl Drop for QueuesWriteGuard<'_> {
    fn drop(&mut self) {
        if let Some(journal) = self.journal {
            journal.record(snapshot(&self.guard));
        }
    }
}

/// What a restart should find: the steering messages first, since a run
/// that ends puts the unused ones back at the front. `send_sync` turns are
/// left out: their caller is gone after a restart and has its own retry.
pub(in crate::service) fn snapshot(queues: &Queues) -> QueuedTurns {
    queues
        .iter()
        .filter_map(|(session_key, queue)| {
            let turns: Vec<QueuedTurn> = queue
                .steering
                .iter()
                .map(|message| (message, true))
                .chain(queue.messages.iter().map(|message| (message, false)))
                .filter(|(message, _)| !sync_waiters::is_sync(&message.params))
                .map(|(message, steering)| QueuedTurn {
                    params: message.params.clone(),
                    steering,
                    queued_at_ms: message.queued_at_ms,
                })
                .collect();
            (!turns.is_empty()).then(|| (session_key.clone(), turns))
        })
        .collect()
}

enum Entry {
    Snapshot(QueuedTurns),
    #[cfg(test)]
    Flush(tokio::sync::oneshot::Sender<()>),
}

/// Hands queue snapshots to the task that writes them, in order.
pub(in crate::service) struct QueuedTurnJournal {
    sender: mpsc::UnboundedSender<Entry>,
}

impl QueuedTurnJournal {
    /// `stored` is what the store holds now.
    pub(in crate::service) fn spawn(store: QueuedTurnStore, stored: QueuedTurns) -> Self {
        let (sender, receiver) = mpsc::unbounded_channel();
        tokio::spawn(write_loop(store, receiver, stored));
        Self { sender }
    }

    fn record(&self, snapshot: QueuedTurns) {
        if self.sender.send(Entry::Snapshot(snapshot)).is_err() {
            warn!("queued turn writer stopped; the queue is no longer saved");
        }
    }

    /// Wait until every change recorded so far is written.
    #[cfg(test)]
    pub(in crate::service) async fn flush(&self) {
        let (done, wait) = tokio::sync::oneshot::channel();
        if self.sender.send(Entry::Flush(done)).is_ok() {
            let _ = wait.await;
        }
    }
}

async fn write_loop(
    store: QueuedTurnStore,
    mut receiver: mpsc::UnboundedReceiver<Entry>,
    mut written: QueuedTurns,
) {
    while let Some(entry) = receiver.recv().await {
        match entry {
            Entry::Snapshot(snapshot) => write(&store, &mut written, snapshot).await,
            #[cfg(test)]
            Entry::Flush(done) => {
                let _ = done.send(());
            },
        }
    }
}

/// A failed write leaves `written` unchanged, so the next snapshot retries it.
async fn write(store: &QueuedTurnStore, written: &mut QueuedTurns, snapshot: QueuedTurns) {
    let emptied: Vec<String> = written
        .keys()
        .filter(|session_key| !snapshot.contains_key(*session_key))
        .cloned()
        .collect();
    for session_key in emptied {
        match store.replace(&session_key, &[]).await {
            Ok(()) => {
                written.remove(&session_key);
            },
            Err(error) => warn!(session = %session_key, %error, "failed to clear queued turns"),
        }
    }
    for (session_key, turns) in snapshot {
        if written.get(&session_key) == Some(&turns) {
            continue;
        }
        match store.replace(&session_key, &turns).await {
            Ok(()) => {
                written.insert(session_key, turns);
            },
            Err(error) => warn!(session = %session_key, %error, "failed to save queued turns"),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::{super::types::QueuedMessage, *},
        serde_json::json,
    };

    async fn memory_store() -> QueuedTurnStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        QueuedTurnStore::new(pool)
    }

    fn texts(stored: &QueuedTurns, session_key: &str) -> Vec<(String, bool)> {
        stored
            .get(session_key)
            .map(|turns| {
                turns
                    .iter()
                    .map(|turn| {
                        (
                            turn.params["text"].as_str().unwrap_or_default().to_string(),
                            turn.steering,
                        )
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    #[tokio::test]
    async fn every_change_under_the_lock_reaches_the_store() {
        let store = memory_store().await;
        let queues = MessageQueues::default();
        queues.attach(QueuedTurnJournal::spawn(store.clone(), QueuedTurns::new()));

        {
            let mut guard = queues.write().await;
            let queue = guard.entry("s".into()).or_default();
            queue
                .messages
                .push_back(QueuedMessage::new(json!({"text": "first"})));
            queue
                .messages
                .push_back(QueuedMessage::new(json!({"text": "second"})));
            queue
                .steering
                .push(QueuedMessage::new(json!({"text": "steer"})));
        }
        queues.journal().unwrap().flush().await;
        let stored = store.load().await.unwrap();
        assert_eq!(texts(&stored, "s"), [
            ("steer".to_string(), true),
            ("first".to_string(), false),
            ("second".to_string(), false),
        ]);

        queues
            .write()
            .await
            .get_mut("s")
            .unwrap()
            .messages
            .pop_front();
        queues.journal().unwrap().flush().await;
        assert_eq!(texts(&store.load().await.unwrap(), "s"), [
            ("steer".to_string(), true),
            ("second".to_string(), false),
        ]);

        queues.write().await.remove("s");
        queues.journal().unwrap().flush().await;
        assert!(store.load().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn waiting_send_sync_callers_are_not_saved() {
        let mut queues = Queues::new();
        let queue = queues.entry("s".into()).or_default();
        queue.messages.push_back(QueuedMessage::new(
            json!({"text": "cron", "_sync_waiter": "w"}),
        ));
        assert!(snapshot(&queues).is_empty());
    }
}
