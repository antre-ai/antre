//! Messages waiting behind a session's active run, stored in SQLite so a
//! restart replays them instead of dropping them.

use std::collections::BTreeMap;

use {
    serde_json::Value,
    sqlx::{Row, SqlitePool},
};

use crate::Result;

/// One waiting message, in its session's queue order.
#[derive(Debug, Clone, PartialEq)]
pub struct QueuedTurn {
    /// The `chat.send` params the turn will be replayed with.
    pub params: Value,
    /// Handed to the running reply as guidance; it may already be in the
    /// session history when the run used it before the restart.
    pub steering: bool,
    pub queued_at_ms: i64,
}

/// Each session's waiting messages, in order.
pub type QueuedTurns = BTreeMap<String, Vec<QueuedTurn>>;

/// SQLite storage for queued turns.
#[derive(Debug, Clone)]
pub struct QueuedTurnStore {
    pool: SqlitePool,
}

impl QueuedTurnStore {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Replace the stored queue of `session_key`; an empty slice clears it.
    #[tracing::instrument(skip(self, turns), fields(count = turns.len()))]
    pub async fn replace(&self, session_key: &str, turns: &[QueuedTurn]) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM queued_turns WHERE session_key = ?")
            .bind(session_key)
            .execute(&mut *tx)
            .await?;
        for (position, turn) in turns.iter().enumerate() {
            sqlx::query(
                "INSERT INTO queued_turns (session_key, position, params, steering, queued_at) \
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(session_key)
            .bind(i64::try_from(position).unwrap_or(i64::MAX))
            .bind(turn.params.to_string())
            .bind(turn.steering)
            .bind(turn.queued_at_ms)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Every stored queue, for replay at startup. Rows whose params no longer
    /// parse are skipped.
    pub async fn load(&self) -> Result<QueuedTurns> {
        let rows = sqlx::query(
            "SELECT session_key, params, steering, queued_at FROM queued_turns \
             ORDER BY session_key, position",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut queues = QueuedTurns::new();
        for row in rows {
            let session_key: String = row.get("session_key");
            let Ok(params) = serde_json::from_str(row.get::<&str, _>("params")) else {
                tracing::warn!(session = %session_key, "skipping unreadable queued turn");
                continue;
            };
            queues.entry(session_key).or_default().push(QueuedTurn {
                params,
                steering: row.get("steering"),
                queued_at_ms: row.get("queued_at"),
            });
        }
        Ok(queues)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    async fn store() -> QueuedTurnStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        crate::run_migrations(&pool).await.unwrap();
        QueuedTurnStore::new(pool)
    }

    fn turn(text: &str, steering: bool) -> QueuedTurn {
        QueuedTurn {
            params: json!({ "text": text, "_tool_audience": "public" }),
            steering,
            queued_at_ms: 1_000,
        }
    }

    #[tokio::test]
    async fn queues_round_trip_in_order_per_session() {
        let store = store().await;
        let a = vec![turn("a1", true), turn("a2", false), turn("a3", false)];
        store.replace("a", &a).await.unwrap();
        store.replace("b", &[turn("b1", false)]).await.unwrap();
        let loaded = store.load().await.unwrap();
        assert_eq!(loaded["a"], a);
        assert_eq!(loaded["b"], vec![turn("b1", false)]);
    }

    #[tokio::test]
    async fn replacing_drops_what_left_the_queue() {
        let store = store().await;
        store
            .replace("a", &[turn("a1", false), turn("a2", false)])
            .await
            .unwrap();
        store.replace("a", &[turn("a2", false)]).await.unwrap();
        assert_eq!(store.load().await.unwrap()["a"], vec![turn("a2", false)]);
        store.replace("a", &[]).await.unwrap();
        assert!(store.load().await.unwrap().is_empty());
    }
}
