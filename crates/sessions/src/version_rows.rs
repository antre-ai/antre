//! The `session_versions` rows. A branch is kept as the JSON text it was
//! stored as and only read when it enters the history, so listing or cutting
//! a conversation never loads the other versions.

use {
    serde::{Deserialize, Serialize},
    serde_json::value::RawValue,
    sqlx::{Sqlite, Transaction},
};

use crate::{Error, Result};

/// A row without its branch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RowMeta {
    pub anchor: usize,
    pub position: u32,
    /// Hash of the message before the anchor: a history rewritten since
    /// (compaction, clear) no longer matches and its versions are dropped.
    pub prefix_hash: String,
    /// The version in the history file (its branch is NULL).
    pub active: bool,
}

/// A row with its branch as raw JSON, the form a branch nests its rows in.
#[derive(Debug, Serialize, Deserialize)]
pub(super) struct StoredRow {
    pub anchor: usize,
    pub position: u32,
    pub prefix_hash: String,
    pub branch: Option<Box<RawValue>>,
    pub created_at: i64,
}

/// A stored branch: its messages, borrowed from the stored text, and the
/// versions diverging inside it.
#[derive(Debug, Deserialize)]
pub(super) struct BranchView<'a> {
    #[serde(borrow)]
    pub messages: Vec<&'a RawValue>,
    #[serde(default)]
    pub nested: Vec<StoredRow>,
}

fn anchor_of(value: i64) -> Result<usize> {
    usize::try_from(value).map_err(|_| Error::message("negative anchor"))
}

fn position_of(value: i64) -> Result<u32> {
    u32::try_from(value).map_err(|_| Error::message("invalid version position"))
}

fn sql_anchor(anchor: usize) -> Result<i64> {
    i64::try_from(anchor).map_err(|_| Error::message("anchor too large"))
}

pub(super) async fn metas(pool: &sqlx::SqlitePool, key: &str) -> Result<Vec<RowMeta>> {
    let rows: Vec<(i64, i64, String, bool)> = sqlx::query_as(
        "SELECT anchor, position, prefix_hash, branch IS NULL \
         FROM session_versions WHERE session_key = ?",
    )
    .bind(key)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|(anchor, position, prefix_hash, active)| {
            Ok(RowMeta {
                anchor: anchor_of(anchor)?,
                position: position_of(position)?,
                prefix_hash,
                active,
            })
        })
        .collect()
}

/// The distinct anchors of `metas`.
pub(super) fn anchors(metas: &[RowMeta]) -> Vec<usize> {
    let mut anchors: Vec<usize> = metas.iter().map(|meta| meta.anchor).collect();
    anchors.sort_unstable();
    anchors.dedup();
    anchors
}

pub(super) async fn delete_each(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    rows: &[&RowMeta],
) -> Result<()> {
    for row in rows {
        sqlx::query(
            "DELETE FROM session_versions WHERE session_key = ? AND anchor = ? AND position = ?",
        )
        .bind(key)
        .bind(sql_anchor(row.anchor)?)
        .bind(i64::from(row.position))
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Remove the rows diverging after `anchor` and return them, to nest them in
/// the branch that holds them.
pub(super) async fn take_below(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    anchor: usize,
) -> Result<Vec<StoredRow>> {
    let rows: Vec<(i64, i64, String, Option<String>, i64)> = sqlx::query_as(
        "SELECT anchor, position, prefix_hash, branch, created_at \
         FROM session_versions WHERE session_key = ? AND anchor > ? \
         ORDER BY anchor, position",
    )
    .bind(key)
    .bind(sql_anchor(anchor)?)
    .fetch_all(&mut **tx)
    .await?;
    sqlx::query("DELETE FROM session_versions WHERE session_key = ? AND anchor > ?")
        .bind(key)
        .bind(sql_anchor(anchor)?)
        .execute(&mut **tx)
        .await?;
    rows.into_iter()
        .map(|(anchor, position, prefix_hash, branch, created_at)| {
            Ok(StoredRow {
                anchor: anchor_of(anchor)?,
                position: position_of(position)?,
                prefix_hash,
                branch: branch.map(RawValue::from_string).transpose()?,
                created_at,
            })
        })
        .collect()
}

pub(super) async fn set_branch(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    anchor: usize,
    position: u32,
    branch: Option<&str>,
) -> Result<()> {
    sqlx::query(
        "UPDATE session_versions SET branch = ? \
         WHERE session_key = ? AND anchor = ? AND position = ?",
    )
    .bind(branch)
    .bind(key)
    .bind(sql_anchor(anchor)?)
    .bind(i64::from(position))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(super) async fn insert(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    anchor: usize,
    position: u32,
    prefix_hash: &str,
    branch: Option<&str>,
    created_at: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO session_versions \
         (session_key, anchor, position, prefix_hash, branch, created_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(key)
    .bind(sql_anchor(anchor)?)
    .bind(i64::from(position))
    .bind(prefix_hash)
    .bind(branch)
    .bind(created_at)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(super) async fn insert_stored(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    row: &StoredRow,
) -> Result<()> {
    insert(
        tx,
        key,
        row.anchor,
        row.position,
        &row.prefix_hash,
        row.branch.as_deref().map(RawValue::get),
        row.created_at,
    )
    .await
}

pub(super) async fn branch_text(
    pool: &sqlx::SqlitePool,
    key: &str,
    anchor: usize,
    position: u32,
) -> Result<Option<String>> {
    let branch: Option<(Option<String>,)> = sqlx::query_as(
        "SELECT branch FROM session_versions \
         WHERE session_key = ? AND anchor = ? AND position = ?",
    )
    .bind(key)
    .bind(sql_anchor(anchor)?)
    .bind(i64::from(position))
    .fetch_optional(pool)
    .await?;
    Ok(branch.and_then(|(branch,)| branch))
}

/// Drop groups left with a single version: there is nothing to switch to.
pub(super) async fn delete_singletons(tx: &mut Transaction<'_, Sqlite>, key: &str) -> Result<()> {
    sqlx::query(
        "DELETE FROM session_versions WHERE session_key = ? AND anchor IN \
         (SELECT anchor FROM session_versions WHERE session_key = ? \
          GROUP BY anchor HAVING COUNT(*) = 1)",
    )
    .bind(key)
    .bind(key)
    .execute(&mut **tx)
    .await?;
    Ok(())
}
