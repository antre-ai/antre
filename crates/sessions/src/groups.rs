//! How the user organizes the session list: custom groups shown as sidebar
//! sections, and per session its group and pin. See `docs/src/web-chat.md`.

use {
    serde::Serialize,
    std::{
        collections::BTreeMap,
        time::{SystemTime, UNIX_EPOCH},
    },
};

use crate::{Error, Result};

const MAX_NAME_CHARS: usize = 80;

/// A custom section of the session list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SessionGroup {
    pub id: String,
    pub name: String,
    pub position: i64,
}

/// Where one session sits in the list.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    pub pinned: bool,
}

/// Groups in display order and the placement of every placed session.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Organization {
    pub groups: Vec<SessionGroup>,
    pub placements: BTreeMap<String, Placement>,
}

#[derive(sqlx::FromRow)]
struct PlacementRow {
    session_key: String,
    group_id: Option<String>,
    pinned: bool,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or_default()
}

fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::message("group name is empty"));
    }
    Ok(name.chars().take(MAX_NAME_CHARS).collect())
}

/// SQLite-backed session organization, in the shared `antre.db`.
#[derive(Clone)]
pub struct SessionGroupStore {
    pool: sqlx::SqlitePool,
}

impl SessionGroupStore {
    pub fn new(pool: sqlx::SqlitePool) -> Self {
        Self { pool }
    }

    pub async fn organization(&self) -> Result<Organization> {
        let groups = sqlx::query_as::<_, SessionGroup>(
            "SELECT id, name, position FROM session_groups ORDER BY position, created_at",
        )
        .fetch_all(&self.pool)
        .await?;
        let placements = sqlx::query_as::<_, PlacementRow>(
            "SELECT session_key, group_id, pinned FROM session_placements",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|row| {
            (row.session_key, Placement {
                group_id: row.group_id,
                pinned: row.pinned,
            })
        })
        .collect();
        Ok(Organization { groups, placements })
    }

    /// Add a group after the existing ones.
    pub async fn create(&self, name: &str) -> Result<SessionGroup> {
        let name = clean_name(name)?;
        let position: i64 =
            sqlx::query_scalar("SELECT COALESCE(MAX(position), -1) + 1 FROM session_groups")
                .fetch_one(&self.pool)
                .await?;
        let group = SessionGroup {
            id: uuid::Uuid::new_v4().to_string(),
            name,
            position,
        };
        sqlx::query(
            "INSERT INTO session_groups (id, name, position, created_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&group.id)
        .bind(&group.name)
        .bind(group.position)
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        Ok(group)
    }

    pub async fn rename(&self, id: &str, name: &str) -> Result<()> {
        let name = clean_name(name)?;
        let done = sqlx::query("UPDATE session_groups SET name = ? WHERE id = ?")
            .bind(name)
            .bind(id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(Error::message(format!("no group {id}")));
        }
        Ok(())
    }

    /// Move a group to `position` (0-based) among the groups.
    pub async fn reorder(&self, id: &str, position: usize) -> Result<()> {
        let mut ids: Vec<String> =
            sqlx::query_scalar("SELECT id FROM session_groups ORDER BY position, created_at")
                .fetch_all(&self.pool)
                .await?;
        let from = ids
            .iter()
            .position(|existing| existing == id)
            .ok_or_else(|| Error::message(format!("no group {id}")))?;
        let moved = ids.remove(from);
        ids.insert(position.min(ids.len()), moved);
        let mut tx = self.pool.begin().await?;
        for (index, group_id) in ids.iter().enumerate() {
            sqlx::query("UPDATE session_groups SET position = ? WHERE id = ?")
                .bind(i64::try_from(index).unwrap_or(i64::MAX))
                .bind(group_id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Delete a group; its sessions go back to the ungrouped list.
    pub async fn delete(&self, id: &str) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE session_placements SET group_id = NULL WHERE group_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM session_groups WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Put a session in a group, or back in the ungrouped list with `None`.
    pub async fn move_session(&self, session_key: &str, group_id: Option<&str>) -> Result<()> {
        if let Some(id) = group_id {
            let exists: Option<String> =
                sqlx::query_scalar("SELECT id FROM session_groups WHERE id = ?")
                    .bind(id)
                    .fetch_optional(&self.pool)
                    .await?;
            if exists.is_none() {
                return Err(Error::message(format!("no group {id}")));
            }
        }
        sqlx::query(
            "INSERT INTO session_placements (session_key, group_id) VALUES (?, ?) \
             ON CONFLICT(session_key) DO UPDATE SET group_id = excluded.group_id",
        )
        .bind(session_key)
        .bind(group_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn set_pinned(&self, session_key: &str, pinned: bool) -> Result<()> {
        sqlx::query(
            "INSERT INTO session_placements (session_key, pinned) VALUES (?, ?) \
             ON CONFLICT(session_key) DO UPDATE SET pinned = excluded.pinned",
        )
        .bind(session_key)
        .bind(pinned)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Forget where a deleted session was.
    pub async fn forget(&self, session_key: &str) -> Result<()> {
        sqlx::query("DELETE FROM session_placements WHERE session_key = ?")
            .bind(session_key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "groups_tests.rs"]
mod tests;
