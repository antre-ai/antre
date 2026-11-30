//! Message versions: the earlier branches of a conversation kept when a
//! message is edited or a reply regenerated (rewound), so the user can switch
//! back to them in the same session.
//!
//! The history file always holds the active branch, so the agent, channels
//! and forks only ever see that one. The other branches live in
//! `session_versions`, one row per version and divergence point (`anchor`).
//! A stored branch carries the versions diverging further down inside it, so
//! switching swaps the whole downstream tree. See `docs/src/web-chat.md`.

use {
    serde::{Deserialize, Serialize},
    serde_json::Value,
    sha2::{Digest, Sha256},
    std::time::{SystemTime, UNIX_EPOCH},
};

use crate::{Error, Result, store::SessionStore};

/// The messages of a version from its anchor on, with the versions that
/// diverge inside it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Branch {
    messages: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    nested: Vec<VersionRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct VersionRow {
    anchor: usize,
    position: u32,
    /// Hash of the message before the anchor: a history rewritten since
    /// (compaction, clear) no longer matches and its versions are dropped.
    prefix_hash: String,
    /// `None` for the version in the history file.
    branch: Option<Branch>,
    created_at: i64,
}

/// The versions of one divergence point, as shown to the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionGroup {
    /// History index of the first message that differs between versions.
    pub anchor: usize,
    /// Version ids in creation order; the user sees them as 1..=len.
    pub positions: Vec<u32>,
    /// The version in the history.
    pub active: u32,
    /// When the active version starts with a user message: how many user
    /// messages follow it, so clients can match it without a history index.
    pub user_rank_from_end: Option<usize>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or_default()
}

fn prefix_hash(history: &[Value], anchor: usize) -> String {
    let Some(before) = anchor.checked_sub(1).and_then(|index| history.get(index)) else {
        return String::new();
    };
    hex::encode(Sha256::digest(before.to_string().as_bytes()))
}

fn is_user(message: &Value) -> bool {
    message.get("role").and_then(Value::as_str) == Some("user")
}

/// Drop the groups whose prefix no longer matches the history.
fn without_stale(rows: Vec<VersionRow>, history: &[Value]) -> Vec<VersionRow> {
    rows.into_iter()
        .filter(|row| {
            row.anchor <= history.len() && row.prefix_hash == prefix_hash(history, row.anchor)
        })
        .collect()
}

/// Drop groups left with a single version: there is nothing to switch to.
fn without_singletons(mut rows: Vec<VersionRow>) -> Vec<VersionRow> {
    let anchors: Vec<usize> = rows.iter().map(|row| row.anchor).collect();
    rows.retain(|row| {
        anchors
            .iter()
            .filter(|anchor| **anchor == row.anchor)
            .count()
            > 1
    });
    rows
}

/// Keep `history[anchor..]` as a version before it is cut off.
fn stash(rows: Vec<VersionRow>, history: &[Value], anchor: usize, now: i64) -> Vec<VersionRow> {
    if anchor >= history.len() {
        return rows;
    }
    let (nested, mut rows): (Vec<_>, Vec<_>) = without_stale(rows, history)
        .into_iter()
        .partition(|row| row.anchor > anchor);
    let branch = Branch {
        messages: history[anchor..].to_vec(),
        nested,
    };
    let hash = prefix_hash(history, anchor);
    let next_position = rows
        .iter()
        .filter(|row| row.anchor == anchor)
        .map(|row| row.position)
        .max()
        .unwrap_or(0)
        + 1;
    match rows
        .iter_mut()
        .find(|row| row.anchor == anchor && row.branch.is_none())
    {
        Some(active) => active.branch = Some(branch),
        None => rows.push(VersionRow {
            anchor,
            position: next_position,
            prefix_hash: hash.clone(),
            branch: Some(branch),
            created_at: now,
        }),
    }
    let position = rows
        .iter()
        .filter(|row| row.anchor == anchor)
        .map(|row| row.position)
        .max()
        .unwrap_or(0)
        + 1;
    rows.push(VersionRow {
        anchor,
        position,
        prefix_hash: hash,
        branch: None,
        created_at: now,
    });
    rows
}

/// Make version `position` of `anchor` the active one. Returns the rows and
/// the new history.
fn switch(
    rows: Vec<VersionRow>,
    history: &[Value],
    anchor: usize,
    position: u32,
) -> Result<(Vec<VersionRow>, Vec<Value>)> {
    let (nested, mut rows): (Vec<_>, Vec<_>) = without_stale(rows, history)
        .into_iter()
        .partition(|row| row.anchor > anchor);
    let target_index = rows
        .iter()
        .position(|row| row.anchor == anchor && row.position == position)
        .ok_or_else(|| Error::message(format!("no version {position} at message {anchor}")))?;
    let Some(target) = rows[target_index].branch.take() else {
        return Ok((rows.into_iter().chain(nested).collect(), history.to_vec()));
    };

    let tail = history.get(anchor..).unwrap_or_default().to_vec();
    if let Some(active_index) = rows
        .iter()
        .position(|row| row.anchor == anchor && row.branch.is_none() && row.position != position)
    {
        if tail.is_empty() && nested.is_empty() {
            rows.remove(active_index);
        } else {
            rows[active_index].branch = Some(Branch {
                messages: tail,
                nested,
            });
        }
    }

    let mut next_history = history[..anchor.min(history.len())].to_vec();
    next_history.extend(target.messages);
    rows.extend(target.nested);
    Ok((without_singletons(rows), next_history))
}

fn groups(rows: &[VersionRow], history: &[Value]) -> Vec<VersionGroup> {
    let mut anchors: Vec<usize> = rows.iter().map(|row| row.anchor).collect();
    anchors.sort_unstable();
    anchors.dedup();
    anchors
        .into_iter()
        .filter_map(|anchor| {
            let mut versions: Vec<&VersionRow> =
                rows.iter().filter(|row| row.anchor == anchor).collect();
            versions.sort_by_key(|row| row.position);
            let active = versions.iter().find(|row| row.branch.is_none())?.position;
            let user_rank_from_end =
                history
                    .get(anchor)
                    .filter(|message| is_user(message))
                    .map(|_| {
                        history[anchor + 1..]
                            .iter()
                            .filter(|message| is_user(message))
                            .count()
                    });
            Some(VersionGroup {
                anchor,
                positions: versions.iter().map(|row| row.position).collect(),
                active,
                user_rank_from_end,
            })
        })
        .filter(|group| group.positions.len() > 1)
        .collect()
}

#[derive(sqlx::FromRow)]
struct Row {
    anchor: i64,
    position: i64,
    prefix_hash: String,
    branch: Option<String>,
    created_at: i64,
}

impl TryFrom<Row> for VersionRow {
    type Error = Error;

    fn try_from(row: Row) -> Result<Self> {
        Ok(Self {
            anchor: usize::try_from(row.anchor).map_err(|_| Error::message("negative anchor"))?,
            position: u32::try_from(row.position)
                .map_err(|_| Error::message("invalid version position"))?,
            prefix_hash: row.prefix_hash,
            branch: row
                .branch
                .as_deref()
                .map(serde_json::from_str)
                .transpose()?,
            created_at: row.created_at,
        })
    }
}

/// SQLite-backed message versions, in the shared `antre.db`.
#[derive(Clone)]
pub struct SessionVersionStore {
    pool: sqlx::SqlitePool,
}

impl SessionVersionStore {
    pub fn new(pool: sqlx::SqlitePool) -> Self {
        Self { pool }
    }

    async fn rows(&self, key: &str) -> Result<Vec<VersionRow>> {
        sqlx::query_as::<_, Row>(
            "SELECT anchor, position, prefix_hash, branch, created_at \
             FROM session_versions WHERE session_key = ?",
        )
        .bind(key)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(VersionRow::try_from)
        .collect()
    }

    async fn write_rows(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        key: &str,
        rows: &[VersionRow],
    ) -> Result<()> {
        sqlx::query("DELETE FROM session_versions WHERE session_key = ?")
            .bind(key)
            .execute(&mut **tx)
            .await?;
        for row in rows {
            let branch = row.branch.as_ref().map(serde_json::to_string).transpose()?;
            sqlx::query(
                "INSERT INTO session_versions \
                 (session_key, anchor, position, prefix_hash, branch, created_at) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(key)
            .bind(i64::try_from(row.anchor).map_err(|_| Error::message("anchor too large"))?)
            .bind(i64::from(row.position))
            .bind(&row.prefix_hash)
            .bind(branch)
            .bind(row.created_at)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    /// The version groups of the session's active history.
    pub async fn list(&self, history_store: &SessionStore, key: &str) -> Result<Vec<VersionGroup>> {
        let history = history_store.read(key).await?;
        let rows = self.rows(key).await?;
        Ok(groups(&without_stale(rows, &history), &history))
    }

    /// Keep the first `keep` messages; the rest becomes an earlier version.
    /// Returns (kept, removed). The caller makes sure no run is writing to
    /// the session.
    pub async fn truncate(
        &self,
        history_store: &SessionStore,
        key: &str,
        keep: usize,
    ) -> Result<(usize, usize)> {
        let history = history_store.read(key).await?;
        let total = history.len();
        if keep > total {
            return Err(Error::message(format!(
                "keep {keep} exceeds message count {total}"
            )));
        }
        if keep == total {
            return Ok((total, 0));
        }
        let rows = stash(self.rows(key).await?, &history, keep, now_ms());
        let mut tx = self.pool.begin().await?;
        Self::write_rows(&mut tx, key, &rows).await?;
        history_store
            .replace_history(key, history[..keep].to_vec())
            .await?;
        tx.commit().await?;
        Ok((keep, total - keep))
    }

    /// Make version `position` at `anchor` the session's history. Returns the
    /// new message count. The caller makes sure no run is writing to the
    /// session.
    pub async fn switch(
        &self,
        history_store: &SessionStore,
        key: &str,
        anchor: usize,
        position: u32,
    ) -> Result<usize> {
        let history = history_store.read(key).await?;
        let (rows, next_history) = switch(self.rows(key).await?, &history, anchor, position)?;
        let count = next_history.len();
        let mut tx = self.pool.begin().await?;
        Self::write_rows(&mut tx, key, &rows).await?;
        history_store.replace_history(key, next_history).await?;
        tx.commit().await?;
        Ok(count)
    }

    /// Forget every version of the session.
    pub async fn clear(&self, key: &str) -> Result<()> {
        sqlx::query("DELETE FROM session_versions WHERE session_key = ?")
            .bind(key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "versions_tests.rs"]
mod tests;
