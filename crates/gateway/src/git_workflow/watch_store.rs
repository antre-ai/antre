//! Pull requests watched per session (`pr_watches`).

use {
    serde::Serialize,
    sqlx::{FromRow, SqlitePool},
};

/// Where a watched pull request stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WatchStatus {
    Open,
    Merged,
    Closed,
}

impl WatchStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Merged => "merged",
            Self::Closed => "closed",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "merged" => Self::Merged,
            "closed" => Self::Closed,
            _ => Self::Open,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrWatch {
    pub session_key: String,
    pub host: String,
    pub owner: String,
    pub repo: String,
    pub number: u64,
    pub url: String,
    pub autofix: bool,
    pub status: WatchStatus,
    /// Highest comment id already seen, per kind (ids grow per kind).
    #[serde(skip)]
    pub last_inline_id: u64,
    #[serde(skip)]
    pub last_conversation_id: u64,
    #[serde(skip)]
    pub last_review_id: u64,
    /// `<sha>:<failing checks>` of the last CI failure reported.
    #[serde(skip)]
    pub reported_failure: Option<String>,
    /// Head commit of the last conflict reported.
    #[serde(skip)]
    pub reported_conflict: Option<String>,
    /// Times auto-fix woke the agent for this pull request.
    pub wakes: u32,
}

#[derive(FromRow)]
struct Row {
    session_key: String,
    host: String,
    owner: String,
    repo: String,
    number: i64,
    url: String,
    autofix: i64,
    status: String,
    last_inline_id: i64,
    last_conversation_id: i64,
    last_review_id: i64,
    reported_failure: Option<String>,
    reported_conflict: Option<String>,
    wakes: i64,
}

fn unsigned(value: i64) -> u64 {
    u64::try_from(value).unwrap_or_default()
}

fn signed(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

impl From<Row> for PrWatch {
    fn from(row: Row) -> Self {
        Self {
            session_key: row.session_key,
            host: row.host,
            owner: row.owner,
            repo: row.repo,
            number: unsigned(row.number),
            url: row.url,
            autofix: row.autofix != 0,
            status: WatchStatus::parse(&row.status),
            last_inline_id: unsigned(row.last_inline_id),
            last_conversation_id: unsigned(row.last_conversation_id),
            last_review_id: unsigned(row.last_review_id),
            reported_failure: row.reported_failure,
            reported_conflict: row.reported_conflict,
            wakes: u32::try_from(row.wakes).unwrap_or_default(),
        }
    }
}

const COLUMNS: &str = "session_key, host, owner, repo, number, url, autofix, status, \
    last_inline_id, last_conversation_id, last_review_id, reported_failure, \
    reported_conflict, wakes";

#[derive(Debug, Clone)]
pub struct PrWatchStore {
    pool: SqlitePool,
}

impl PrWatchStore {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    pub async fn get(&self, session_key: &str) -> sqlx::Result<Option<PrWatch>> {
        let row: Option<Row> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM pr_watches WHERE session_key = ?"
        ))
        .bind(session_key)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(PrWatch::from))
    }

    pub async fn open(&self) -> sqlx::Result<Vec<PrWatch>> {
        let rows: Vec<Row> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM pr_watches WHERE status = 'open'"
        ))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(PrWatch::from).collect())
    }

    /// Every watch, ended ones too.
    pub async fn all(&self) -> sqlx::Result<Vec<PrWatch>> {
        let rows: Vec<Row> = sqlx::query_as(&format!("SELECT {COLUMNS} FROM pr_watches"))
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(PrWatch::from).collect())
    }

    /// Insert or replace the whole watch.
    pub async fn save(&self, watch: &PrWatch) -> sqlx::Result<()> {
        sqlx::query(&format!(
            "INSERT OR REPLACE INTO pr_watches ({COLUMNS}, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))"
        ))
        .bind(&watch.session_key)
        .bind(&watch.host)
        .bind(&watch.owner)
        .bind(&watch.repo)
        .bind(signed(watch.number))
        .bind(&watch.url)
        .bind(i64::from(watch.autofix))
        .bind(watch.status.as_str())
        .bind(signed(watch.last_inline_id))
        .bind(signed(watch.last_conversation_id))
        .bind(signed(watch.last_review_id))
        .bind(&watch.reported_failure)
        .bind(&watch.reported_conflict)
        .bind(i64::from(watch.wakes))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn delete(&self, session_key: &str) -> sqlx::Result<()> {
        sqlx::query("DELETE FROM pr_watches WHERE session_key = ?")
            .bind(session_key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    pub(crate) async fn store() -> PrWatchStore {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(include_str!(
            "../../migrations/20261201180000_pr_watches.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        PrWatchStore::new(pool)
    }

    fn watch(key: &str) -> PrWatch {
        PrWatch {
            session_key: key.into(),
            host: "github.com".into(),
            owner: "o".into(),
            repo: "r".into(),
            number: 7,
            url: "https://github.com/o/r/pull/7".into(),
            autofix: false,
            status: WatchStatus::Open,
            last_inline_id: 0,
            last_conversation_id: 0,
            last_review_id: 0,
            reported_failure: None,
            reported_conflict: None,
            wakes: 0,
        }
    }

    #[tokio::test]
    async fn watches_round_trip_and_closed_ones_leave_the_open_list() {
        let store = store().await;
        assert!(store.get("s1").await.unwrap().is_none());
        let mut first = watch("s1");
        first.autofix = true;
        first.last_review_id = 42;
        first.reported_failure = Some("abc:lint".into());
        first.wakes = 2;
        store.save(&first).await.unwrap();
        store.save(&watch("s2")).await.unwrap();
        assert_eq!(store.get("s1").await.unwrap().unwrap(), first);
        assert_eq!(store.open().await.unwrap().len(), 2);

        first.status = WatchStatus::Merged;
        store.save(&first).await.unwrap();
        let open = store.open().await.unwrap();
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].session_key, "s2");
        assert_eq!(store.all().await.unwrap().len(), 2);
        assert_eq!(
            store.get("s1").await.unwrap().unwrap().status,
            WatchStatus::Merged
        );

        store.delete("s2").await.unwrap();
        assert!(store.open().await.unwrap().is_empty());
    }
}
