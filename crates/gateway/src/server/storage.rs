//! Opening `antre.db`. It holds credentials, so only its owner may read it.

use std::path::{Path, PathBuf};

use {
    anyhow::Context,
    sqlx::{
        SqlitePool,
        sqlite::{SqliteConnectOptions, SqliteJournalMode, SqliteSynchronous},
    },
    tracing::debug,
};

const BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Open `antre.db` of `data_dir`, created when missing.
pub(crate) async fn open_database(
    data_dir: &Path,
    max_connections: u32,
) -> anyhow::Result<SqlitePool> {
    let path = data_dir.join("antre.db");
    let existed = path.exists();
    restrict_to_owner(&path)
        .with_context(|| format!("failed to restrict access to {}", path.display()))?;

    let mut options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .foreign_keys(true)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(BUSY_TIMEOUT);
    if !existed {
        options = options.journal_mode(SqliteJournalMode::Wal);
    }
    let started = std::time::Instant::now();
    let pool = sqlx::pool::PoolOptions::new()
        .max_connections(max_connections)
        .connect_with(options)
        .await
        .with_context(|| format!("failed to open {}", path.display()))?;
    debug!(
        path = %path.display(),
        existed,
        elapsed_ms = started.elapsed().as_millis(),
        "startup sqlite pool connected"
    );
    Ok(pool)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// SQLite gives `-wal` and `-shm` the mode of the database when it makes
/// them, so the database is made first; ones left by an earlier version keep
/// theirs and are changed here.
#[cfg(unix)]
fn restrict_to_owner(database: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(database)?;
    for path in [
        database.to_path_buf(),
        with_suffix(database, "-wal"),
        with_suffix(database, "-shm"),
    ] {
        match std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
            _ => {},
        }
    }
    Ok(())
}

#[cfg(not(unix))]
fn restrict_to_owner(_database: &Path) -> std::io::Result<()> {
    Ok(())
}

#[cfg(all(test, unix))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, std::os::unix::fs::PermissionsExt};

    async fn write_something(pool: &SqlitePool) {
        sqlx::query("CREATE TABLE IF NOT EXISTS notes (text TEXT)")
            .execute(pool)
            .await
            .unwrap();
    }

    fn assert_private(dir: &Path) {
        for name in ["antre.db", "antre.db-wal", "antre.db-shm"] {
            let mode = std::fs::metadata(dir.join(name))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600, "{name}");
        }
    }

    #[tokio::test]
    async fn a_new_database_is_private_and_uses_wal() {
        let dir = tempfile::tempdir().unwrap();
        let pool = open_database(dir.path(), 2).await.unwrap();
        write_something(&pool).await;
        assert_private(dir.path());
    }

    #[tokio::test]
    async fn the_files_of_an_earlier_version_become_private() {
        let dir = tempfile::tempdir().unwrap();
        let first = open_database(dir.path(), 1).await.unwrap();
        write_something(&first).await;
        for name in ["antre.db", "antre.db-wal", "antre.db-shm"] {
            let open = std::fs::Permissions::from_mode(0o644);
            std::fs::set_permissions(dir.path().join(name), open).unwrap();
        }
        let second = open_database(dir.path(), 1).await.unwrap();
        write_something(&second).await;
        assert_private(dir.path());
    }
}
