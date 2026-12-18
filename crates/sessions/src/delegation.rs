//! Background sub-agent tasks persisted in SQLite, so they survive a
//! restart: the spec to run them again, their outcome, and a transcript of
//! what they did.

use {
    serde::{Deserialize, Serialize},
    sqlx::{Row, SqlitePool, sqlite::SqliteRow},
};

use crate::Result;

/// Where a delegated task stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DelegationStatus {
    Running,
    Completed,
    Failed,
    Cancelled,
}

impl DelegationStatus {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    /// Statuses read back from the database. Unknown values come from a newer
    /// build; they are treated as failed so nothing tries to run them.
    #[must_use]
    pub fn parse(value: &str) -> Self {
        match value {
            "running" => Self::Running,
            "completed" => Self::Completed,
            "cancelled" => Self::Cancelled,
            _ => Self::Failed,
        }
    }
}

/// One delegated task as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelegatedTaskRecord {
    pub id: String,
    pub parent_session_key: Option<String>,
    pub task: String,
    pub model: String,
    /// Provider account the task was told to use; `None` is Automatic.
    pub account_id: Option<String>,
    pub preset: Option<String>,
    pub status: DelegationStatus,
    /// The `spawn_agent` parameters, enough to run the task again.
    pub spec: Option<String>,
    /// Runs so far, counting the first one.
    pub attempts: u32,
    pub started_at_ms: i64,
    pub finished_at_ms: Option<i64>,
    pub result_text: Option<String>,
    pub iterations: u32,
    pub tool_calls_made: u32,
    pub error: Option<String>,
    /// The parent read the outcome or it was posted to the parent session.
    pub delivered: bool,
}

/// A step in a delegated task's transcript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TranscriptEntry {
    ToolCall {
        name: String,
        arguments: String,
    },
    ToolResult {
        name: String,
        success: bool,
        summary: String,
    },
    Text {
        text: String,
    },
    /// Lifecycle notes: started, resumed after a restart, cancelled.
    Note {
        text: String,
    },
}

/// A transcript entry with its position and time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEvent {
    pub seq: i64,
    pub at_ms: i64,
    #[serde(flatten)]
    pub entry: TranscriptEntry,
}

/// SQLite storage for delegated tasks.
#[derive(Debug, Clone)]
pub struct DelegationStore {
    pool: SqlitePool,
}

impl DelegationStore {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Insert or replace a task.
    #[tracing::instrument(skip(self, record), fields(id = %record.id))]
    pub async fn save(&self, record: &DelegatedTaskRecord) -> Result<()> {
        sqlx::query(
            "INSERT INTO delegated_tasks (id, parent_session_key, task, model, account_id, preset, status, \
             spec, attempts, started_at, finished_at, result_text, iterations, tool_calls_made, \
             error, delivered) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT(id) DO UPDATE SET parent_session_key = excluded.parent_session_key, \
             task = excluded.task, model = excluded.model, \
             account_id = excluded.account_id, preset = excluded.preset, \
             status = excluded.status, spec = excluded.spec, attempts = excluded.attempts, \
             started_at = excluded.started_at, finished_at = excluded.finished_at, \
             result_text = excluded.result_text, iterations = excluded.iterations, \
             tool_calls_made = excluded.tool_calls_made, error = excluded.error, \
             delivered = excluded.delivered",
        )
        .bind(&record.id)
        .bind(&record.parent_session_key)
        .bind(&record.task)
        .bind(&record.model)
        .bind(&record.account_id)
        .bind(&record.preset)
        .bind(record.status.as_str())
        .bind(&record.spec)
        .bind(i64::from(record.attempts))
        .bind(record.started_at_ms)
        .bind(record.finished_at_ms)
        .bind(&record.result_text)
        .bind(i64::from(record.iterations))
        .bind(i64::from(record.tool_calls_made))
        .bind(&record.error)
        .bind(record.delivered)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Every stored task, oldest first.
    pub async fn load_all(&self) -> Result<Vec<DelegatedTaskRecord>> {
        let rows = sqlx::query("SELECT * FROM delegated_tasks ORDER BY started_at")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.iter().map(record_from_row).collect())
    }

    pub async fn get(&self, id: &str) -> Result<Option<DelegatedTaskRecord>> {
        let row = sqlx::query("SELECT * FROM delegated_tasks WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.as_ref().map(record_from_row))
    }

    /// Remove tasks and their transcripts.
    pub async fn delete(&self, ids: &[String]) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        for id in ids {
            sqlx::query("DELETE FROM delegated_task_events WHERE task_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM delegated_tasks WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Add a step to a task's transcript.
    pub async fn append_event(
        &self,
        task_id: &str,
        at_ms: i64,
        entry: &TranscriptEntry,
    ) -> Result<()> {
        let body = serde_json::to_string(entry)?;
        sqlx::query(
            "INSERT INTO delegated_task_events (task_id, seq, at, entry) VALUES (?, \
             (SELECT COALESCE(MAX(seq), 0) + 1 FROM delegated_task_events WHERE task_id = ?), ?, ?)",
        )
        .bind(task_id)
        .bind(task_id)
        .bind(at_ms)
        .bind(body)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The last `limit` transcript steps of a task, in order.
    pub async fn events(&self, task_id: &str, limit: u32) -> Result<Vec<TranscriptEvent>> {
        let rows = sqlx::query(
            "SELECT seq, at, entry FROM (SELECT seq, at, entry FROM delegated_task_events \
             WHERE task_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq",
        )
        .bind(task_id)
        .bind(i64::from(limit))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let entry: String = row.get("entry");
                let entry = serde_json::from_str(&entry).ok()?;
                Some(TranscriptEvent {
                    seq: row.get("seq"),
                    at_ms: row.get("at"),
                    entry,
                })
            })
            .collect())
    }
}

fn count(row: &SqliteRow, column: &str) -> u32 {
    u32::try_from(row.get::<i64, _>(column)).unwrap_or_default()
}

fn record_from_row(row: &SqliteRow) -> DelegatedTaskRecord {
    DelegatedTaskRecord {
        id: row.get("id"),
        parent_session_key: row.get("parent_session_key"),
        task: row.get("task"),
        model: row.get("model"),
        account_id: row.get("account_id"),
        preset: row.get("preset"),
        status: DelegationStatus::parse(row.get::<&str, _>("status")),
        spec: row.get("spec"),
        attempts: count(row, "attempts"),
        started_at_ms: row.get("started_at"),
        finished_at_ms: row.get("finished_at"),
        result_text: row.get("result_text"),
        iterations: count(row, "iterations"),
        tool_calls_made: count(row, "tool_calls_made"),
        error: row.get("error"),
        delivered: row.get("delivered"),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    async fn store() -> DelegationStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        crate::run_migrations(&pool).await.unwrap();
        DelegationStore::new(pool)
    }

    fn record(id: &str) -> DelegatedTaskRecord {
        DelegatedTaskRecord {
            id: id.into(),
            parent_session_key: Some("main".into()),
            task: "summarize the logs".into(),
            model: "mock".into(),
            account_id: None,
            preset: None,
            status: DelegationStatus::Running,
            spec: Some(r#"{"task":"summarize the logs"}"#.into()),
            attempts: 1,
            started_at_ms: 1_000,
            finished_at_ms: None,
            result_text: None,
            iterations: 0,
            tool_calls_made: 0,
            error: None,
            delivered: false,
        }
    }

    #[tokio::test]
    async fn tasks_round_trip_and_update_in_place() {
        let store = store().await;
        let mut task = record("t1");
        store.save(&task).await.unwrap();
        task.status = DelegationStatus::Completed;
        task.result_text = Some("done".into());
        task.finished_at_ms = Some(2_000);
        task.iterations = 3;
        task.delivered = true;
        store.save(&task).await.unwrap();

        assert_eq!(store.get("t1").await.unwrap(), Some(task.clone()));
        assert_eq!(store.load_all().await.unwrap(), vec![task]);
        assert_eq!(store.get("missing").await.unwrap(), None);
    }

    #[tokio::test]
    async fn tasks_remember_their_account_until_it_is_physically_deleted() {
        let store = store().await;
        crate::metadata::insert_test_account(&store.pool, "acc_work").await;
        let task = DelegatedTaskRecord {
            account_id: Some("acc_work".into()),
            ..record("t1")
        };
        store.save(&task).await.unwrap();
        assert_eq!(store.get("t1").await.unwrap(), Some(task));
        sqlx::query("DELETE FROM provider_accounts")
            .execute(&store.pool)
            .await
            .unwrap();
        assert_eq!(store.get("t1").await.unwrap(), Some(record("t1")));
    }

    #[tokio::test]
    async fn transcripts_keep_order_and_go_with_their_task() {
        let store = store().await;
        store.save(&record("t1")).await.unwrap();
        for index in 0..5 {
            store
                .append_event("t1", index, &TranscriptEntry::Text {
                    text: format!("step {index}"),
                })
                .await
                .unwrap();
        }
        let last_two = store.events("t1", 2).await.unwrap();
        assert_eq!(
            last_two.iter().map(|event| event.seq).collect::<Vec<_>>(),
            vec![4, 5]
        );
        assert_eq!(last_two[1].entry, TranscriptEntry::Text {
            text: "step 4".into()
        });

        store.delete(&["t1".to_string()]).await.unwrap();
        assert!(store.events("t1", 10).await.unwrap().is_empty());
        assert!(store.load_all().await.unwrap().is_empty());
    }

    #[test]
    fn statuses_round_trip_and_unknown_ones_fail_closed() {
        for status in [
            DelegationStatus::Running,
            DelegationStatus::Completed,
            DelegationStatus::Failed,
            DelegationStatus::Cancelled,
        ] {
            assert_eq!(DelegationStatus::parse(status.as_str()), status);
        }
        assert_eq!(DelegationStatus::parse("paused"), DelegationStatus::Failed);
    }

    #[test]
    fn transcript_entries_serialize_with_a_kind_tag() {
        let value = serde_json::to_value(TranscriptEntry::ToolResult {
            name: "exec".into(),
            success: false,
            summary: "exit 1".into(),
        })
        .unwrap();
        assert_eq!(value["kind"], "tool_result");
        assert_eq!(value["success"], false);
    }
}
