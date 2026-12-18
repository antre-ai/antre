//! Copies of the live databases, cleaned for an archive.

use std::path::Path;

use {
    antre_accounts::{SecretVault, open_credentials},
    secrecy::ExposeSecret,
    sqlx::{
        Connection, SqliteConnection,
        sqlite::{SqliteConnectOptions, SqliteJournalMode},
    },
    tempfile::NamedTempFile,
    tracing::debug,
};

use crate::{
    config_toml::url_without_credentials,
    provider_secrets::{ProviderSecrets, Variable},
};

/// Auth tables to clear from the exported antre.db snapshot.
const AUTH_TABLES_TO_CLEAR: &[&str] = &[
    "auth_password",
    "auth_sessions",
    "api_keys",
    "passkeys",
    "device_pairing",
    "session_shares",
];

/// Tables that only mean something on this machine.
const LOCAL_TABLES_TO_CLEAR: &[&str] = &["provider_credential_imports", "provider_account_limits"];

/// Create a consistent snapshot of a SQLite database via `VACUUM INTO`,
/// deleted when dropped.
pub(crate) async fn vacuum_snapshot(db_path: &Path) -> anyhow::Result<NamedTempFile> {
    let directory = db_path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("{} has no directory", db_path.display()))?;
    // SQLite accepts an empty file as the target; this one is readable by
    // its owner only.
    let snapshot = tempfile::Builder::new()
        .prefix(".antre-export-")
        .suffix(".db")
        .tempfile_in(directory)?;
    let options = SqliteConnectOptions::new()
        .filename(db_path)
        .read_only(true)
        .busy_timeout(super::merge::BUSY_TIMEOUT);
    let mut conn = SqliteConnection::connect_with(&options).await?;
    sqlx::query("VACUUM INTO ?")
        .bind(snapshot.path().to_string_lossy().into_owned())
        .execute(&mut conn)
        .await?;
    conn.close().await?;
    debug!(path = %snapshot.path().display(), "created db snapshot");
    Ok(snapshot)
}

/// A copy of antre.db without what must stay here, its provider credentials
/// written in clear. The ones `vault` cannot open now are left out and
/// returned.
pub(crate) async fn snapshot_with_keys(
    db_path: &Path,
    vault: Option<&dyn SecretVault>,
) -> anyhow::Result<(NamedTempFile, Vec<String>)> {
    let (snapshot, mut conn) = local_copy(db_path).await?;
    let mut left_out = Vec::new();
    if has_table(&mut conn, "main", "provider_credentials").await? {
        left_out = open_credentials(&mut conn, vault).await?;
    }
    finish(conn).await?;
    Ok((snapshot, left_out))
}

/// The variables saved in the settings that an export without keys left out.
#[derive(Default)]
pub(crate) struct LeftOut {
    pub names: Vec<String>,
    /// Encrypted with a locked vault, so nobody can tell what they hold.
    pub unreadable: Vec<String>,
}

/// A copy of antre.db without any provider key. `secrets` learns the ones
/// of the database, then follows them in `variables` (`[env]`) and in the
/// saved ones. Fails when a key is locked: its copies cannot be found.
pub(crate) async fn snapshot_without_keys(
    db_path: &Path,
    vault: Option<&dyn SecretVault>,
    secrets: &mut ProviderSecrets,
    variables: Vec<Variable>,
) -> anyhow::Result<(NamedTempFile, LeftOut)> {
    let (snapshot, mut conn) = local_copy(db_path).await?;
    if has_table(&mut conn, "main", "provider_credentials").await? {
        let locked = open_credentials(&mut conn, vault).await?;
        if !locked.is_empty() {
            return Err(locked_error(&locked));
        }
        let stored: Vec<String> =
            sqlx::query_scalar("SELECT secret FROM provider_credentials WHERE secret IS NOT NULL")
                .fetch_all(&mut conn)
                .await?;
        for secret in stored {
            secrets.learn_stored(&secret);
        }
        let names: Vec<String> =
            sqlx::query_scalar("SELECT reference FROM provider_credentials WHERE origin = 'env'")
                .fetch_all(&mut conn)
                .await?;
        for name in names {
            secrets.learn_name(name);
        }
        for table in ["providers", "provider_accounts"] {
            clean_endpoints(&mut conn, table, secrets).await?;
        }
        clear_table(&mut conn, "provider_credentials").await?;
    }
    let left_out = forget_variables(&mut conn, vault, secrets, variables).await?;
    finish(conn).await?;
    Ok((snapshot, left_out))
}

fn locked_error(names: &[String]) -> anyhow::Error {
    anyhow::anyhow!(
        "these provider keys are locked, so their copies cannot be found and left out: {}. \
         Unlock the vault in the web UI and export from there",
        names.join(", ")
    )
}

async fn local_copy(db_path: &Path) -> anyhow::Result<(NamedTempFile, SqliteConnection)> {
    let snapshot = vacuum_snapshot(db_path).await?;
    let options = SqliteConnectOptions::new()
        .filename(snapshot.path())
        .foreign_keys(false)
        .journal_mode(SqliteJournalMode::Memory)
        .pragma("secure_delete", "ON");
    let mut conn = SqliteConnection::connect_with(&options).await?;
    for table in AUTH_TABLES_TO_CLEAR.iter().chain(LOCAL_TABLES_TO_CLEAR) {
        clear_table(&mut conn, table).await?;
    }
    Ok((snapshot, conn))
}

async fn finish(mut conn: SqliteConnection) -> anyhow::Result<()> {
    // Deleted rows can survive in free pages, and an export is shared.
    sqlx::query("VACUUM").execute(&mut conn).await?;
    conn.close().await?;
    Ok(())
}

async fn clean_endpoints(
    conn: &mut SqliteConnection,
    table: &str,
    secrets: &mut ProviderSecrets,
) -> anyhow::Result<()> {
    let rows: Vec<(String, String)> = sqlx::query_as(&format!(
        "SELECT id, endpoint FROM {table} WHERE endpoint IS NOT NULL"
    ))
    .fetch_all(&mut *conn)
    .await?;
    for (id, endpoint) in rows {
        let Some(cleaned) = url_without_credentials(&endpoint, secrets) else {
            continue;
        };
        sqlx::query(&format!("UPDATE {table} SET endpoint = ? WHERE id = ?"))
            .bind(cleaned)
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

async fn forget_variables(
    conn: &mut SqliteConnection,
    vault: Option<&dyn SecretVault>,
    secrets: &mut ProviderSecrets,
    mut variables: Vec<Variable>,
) -> anyhow::Result<LeftOut> {
    if !has_table(conn, "main", "env_variables").await? {
        secrets.settle(&variables);
        return Ok(LeftOut::default());
    }
    // Databases from before the vault have no `encrypted` column.
    let has_flag: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pragma_table_info('env_variables') WHERE name = 'encrypted'",
    )
    .fetch_one(&mut *conn)
    .await?;
    let flag = if has_flag > 0 {
        "encrypted"
    } else {
        "0"
    };
    let rows: Vec<(String, String, i64)> =
        sqlx::query_as(&format!("SELECT key, value, {flag} FROM env_variables"))
            .fetch_all(&mut *conn)
            .await?;
    let mut saved = Vec::new();
    let mut unreadable = Vec::new();
    for (name, value, encrypted) in rows {
        if encrypted == 0 {
            saved.push(name.clone());
            variables.push(Variable { name, value });
            continue;
        }
        let opened = match vault {
            Some(vault) => vault.decrypt(&value, &format!("env:{name}")).await.ok(),
            None => None,
        };
        match opened {
            Some(value) => {
                saved.push(name.clone());
                variables.push(Variable {
                    name,
                    value: value.expose_secret().to_owned(),
                });
            },
            None => unreadable.push(name),
        }
    }
    secrets.settle(&variables);

    let (locked, unreadable): (Vec<String>, Vec<String>) = unreadable
        .into_iter()
        .partition(|name| secrets.is_name(name));
    if !locked.is_empty() {
        return Err(locked_error(&locked));
    }
    let names: Vec<String> = saved
        .into_iter()
        .filter(|name| secrets.is_name(name))
        .collect();
    for name in names.iter().chain(&unreadable) {
        sqlx::query("DELETE FROM env_variables WHERE key = ?")
            .bind(name)
            .execute(&mut *conn)
            .await?;
    }
    Ok(LeftOut { names, unreadable })
}

async fn clear_table(conn: &mut SqliteConnection, table: &str) -> anyhow::Result<()> {
    if !has_table(conn, "main", table).await? {
        return Ok(());
    }
    let cleared = sqlx::query(&format!("DELETE FROM [{table}]"))
        .execute(conn)
        .await?
        .rows_affected();
    debug!(table, rows = cleared, "cleared table in snapshot");
    Ok(())
}

pub(super) async fn has_table(
    conn: &mut SqliteConnection,
    schema: &str,
    table: &str,
) -> anyhow::Result<bool> {
    let found: i64 = sqlx::query_scalar(&format!(
        "SELECT COUNT(*) FROM {schema}.sqlite_master WHERE type = 'table' AND name = ?"
    ))
    .bind(table)
    .fetch_one(conn)
    .await?;
    Ok(found > 0)
}
