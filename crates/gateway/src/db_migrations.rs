//! Migrations of the shared `antre.db`, in dependency order. Used by the
//! server at startup and by `antre db migrate`.

use {anyhow::Context, sqlx::SqlitePool};

/// Run every crate's migrations required by the gateway. The canvas ones are
/// left to [`run_canvas_migrations`]: a failure there disables the canvas
/// instead of stopping the server.
pub async fn run_main_db_migrations(pool: &SqlitePool) -> anyhow::Result<()> {
    #[cfg(feature = "canvas")]
    if antre_canvas::repair_shared_version(pool)
        .await
        .context("failed to check the canvas migration version")?
    {
        tracing::info!("moved the canvas comments migration off a version sessions also uses");
    }

    // First: rows of other crates name an account.
    antre_accounts::run_migrations(pool)
        .await
        .context("provider accounts migrations failed")?;
    antre_projects::run_migrations(pool)
        .await
        .context("projects migrations failed")?;
    antre_sessions::run_migrations(pool)
        .await
        .context("sessions migrations failed")?;
    antre_cron::run_migrations(pool)
        .await
        .context("cron migrations failed")?;
    antre_webhooks::run_migrations(pool)
        .await
        .context("webhooks migrations failed")?;
    antre_delivery::run_migrations(pool)
        .await
        .context("delivery migrations failed")?;
    crate::run_migrations(pool)
        .await
        .context("gateway migrations failed")?;
    #[cfg(feature = "vault")]
    antre_vault::run_migrations(pool)
        .await
        .context("vault migrations failed")?;
    Ok(())
}

/// Run the canvas migrations.
#[cfg(feature = "canvas")]
pub async fn run_canvas_migrations(pool: &SqlitePool) -> anyhow::Result<()> {
    antre_canvas::run_migrations(pool)
        .await
        .context("canvas migrations failed")
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn main_db_migrations_are_idempotent() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        run_main_db_migrations(&pool).await.unwrap();
        run_main_db_migrations(&pool).await.unwrap();
        for table in [
            "provider_accounts",
            "projects",
            "sessions",
            "cron_jobs",
            "channels",
        ] {
            let _: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
                .fetch_one(&pool)
                .await
                .unwrap();
        }
    }

    #[cfg(feature = "canvas")]
    #[tokio::test]
    async fn canvas_migrates_on_top_of_the_main_db() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        run_main_db_migrations(&pool).await.unwrap();
        run_canvas_migrations(&pool).await.unwrap();
        let comments: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM canvas_design_comments")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(comments, 0);
    }
}
