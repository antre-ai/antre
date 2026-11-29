//! Canvas migrations on the shared `antre.db` pool.
//!
//! Every crate's migrations land in the one `_sqlx_migrations` table, so a
//! version must be unique across the workspace (guarded by a gateway test).

use crate::Result;

/// The version the comments migration first shipped under, which
/// `antre-sessions` also uses.
const SHARED_VERSION: i64 = 20261128120000;
const COMMENTS_VERSION: i64 = 20261128140000;
const COMMENTS_DESCRIPTION: &str = "canvas design comments";

/// Run the canvas migrations.
pub async fn run_migrations(pool: &sqlx::SqlitePool) -> Result<()> {
    sqlx::migrate!("./migrations")
        .set_ignore_missing(true)
        .run(pool)
        .await?;
    Ok(())
}

/// Move a comments migration recorded under the shared version to its own.
///
/// Must run before the sessions migrations: a database that applied the
/// canvas migration first would otherwise fail them with a checksum mismatch.
/// Returns whether a row was moved.
pub async fn repair_shared_version(pool: &sqlx::SqlitePool) -> Result<bool> {
    let has_table: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master \
         WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(pool)
    .await?;
    if !has_table {
        return Ok(false);
    }
    let moved = sqlx::query(
        "UPDATE _sqlx_migrations SET version = ?1 \
         WHERE version = ?2 AND description = ?3 \
         AND NOT EXISTS (SELECT 1 FROM _sqlx_migrations WHERE version = ?1)",
    )
    .bind(COMMENTS_VERSION)
    .bind(SHARED_VERSION)
    .bind(COMMENTS_DESCRIPTION)
    .execute(pool)
    .await?
    .rows_affected();
    Ok(moved > 0)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, sqlx::SqlitePool};

    async fn pool() -> SqlitePool {
        SqlitePool::connect("sqlite::memory:").await.unwrap()
    }

    async fn description_at(pool: &SqlitePool, version: i64) -> Option<String> {
        sqlx::query_scalar("SELECT description FROM _sqlx_migrations WHERE version = ?")
            .bind(version)
            .fetch_optional(pool)
            .await
            .unwrap()
    }

    async fn insert_foreign_row(pool: &SqlitePool, version: i64, description: &str) {
        sqlx::query(
            "INSERT INTO _sqlx_migrations \
             (version, description, success, checksum, execution_time) \
             VALUES (?, ?, 1, x'00', 0)",
        )
        .bind(version)
        .bind(description)
        .execute(pool)
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn repair_is_a_no_op_on_a_fresh_database() {
        let pool = pool().await;
        assert!(!repair_shared_version(&pool).await.unwrap());
        run_migrations(&pool).await.unwrap();
        assert!(!repair_shared_version(&pool).await.unwrap());
        assert_eq!(
            description_at(&pool, COMMENTS_VERSION).await.as_deref(),
            Some(COMMENTS_DESCRIPTION)
        );
    }

    #[tokio::test]
    async fn repair_moves_the_comments_row_off_the_shared_version() {
        let pool = pool().await;
        run_migrations(&pool).await.unwrap();
        sqlx::query("UPDATE _sqlx_migrations SET version = ? WHERE version = ?")
            .bind(SHARED_VERSION)
            .bind(COMMENTS_VERSION)
            .execute(&pool)
            .await
            .unwrap();

        assert!(repair_shared_version(&pool).await.unwrap());

        assert_eq!(description_at(&pool, SHARED_VERSION).await, None);
        assert_eq!(
            description_at(&pool, COMMENTS_VERSION).await.as_deref(),
            Some(COMMENTS_DESCRIPTION)
        );
        insert_foreign_row(&pool, SHARED_VERSION, "session auto approve").await;
        run_migrations(&pool).await.unwrap();
    }

    #[tokio::test]
    async fn canvas_migrates_after_sessions_took_the_shared_version() {
        let pool = pool().await;
        sqlx::query(
            "CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, \
             description TEXT NOT NULL, installed_on TIMESTAMP NOT NULL DEFAULT \
             CURRENT_TIMESTAMP, success BOOLEAN NOT NULL, checksum BLOB NOT NULL, \
             execution_time BIGINT NOT NULL)",
        )
        .execute(&pool)
        .await
        .unwrap();
        insert_foreign_row(&pool, SHARED_VERSION, "session auto approve").await;

        assert!(!repair_shared_version(&pool).await.unwrap());
        run_migrations(&pool).await.unwrap();

        assert_eq!(
            description_at(&pool, SHARED_VERSION).await.as_deref(),
            Some("session auto approve")
        );
        let comments: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM canvas_design_comments")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(comments, 0);
    }
}
