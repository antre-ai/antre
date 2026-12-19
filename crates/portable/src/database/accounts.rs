//! Merging the provider accounts of an archive.

use std::{collections::HashMap, path::Path};

use {
    antre_accounts::{AccountStore, ImportSource},
    antre_config::{ACCOUNT_ID_PREFIX, schema::ProvidersConfig},
    sqlx::{Connection, SqliteConnection},
};

use {super::merge::shared_columns, crate::import::ConflictStrategy};

#[derive(Default)]
pub(super) struct MergedAccounts {
    /// Account id in the archive to the id here.
    pub ids: HashMap<String, String>,
    pub changed: u64,
    pub warnings: Vec<String>,
}

#[derive(sqlx::FromRow)]
struct ArchivedAccount {
    id: String,
    provider_id: String,
    slug: String,
    origin: String,
    credential: String,
    has_secret: bool,
}

#[derive(sqlx::FromRow)]
struct LiveAccount {
    id: String,
    origin: String,
    has_credential: bool,
}

/// Add the archive's accounts to this instance's. One with the same
/// provider and slug is the same account: its credential is only replaced
/// on overwrite, or filled in when this instance has none.
pub(super) async fn merge_accounts(
    conn: &mut SqliteConnection,
    conflict: ConflictStrategy,
) -> anyhow::Result<MergedAccounts> {
    let overwrite = conflict == ConflictStrategy::Overwrite;
    let mut merged = MergedAccounts::default();
    let mut tx = conn.begin().await?;
    merge_providers(&mut tx, overwrite).await?;

    let archived: Vec<ArchivedAccount> = sqlx::query_as(
        "SELECT a.id, a.provider_id, a.slug, a.origin, a.credential,
                COALESCE(c.secret IS NOT NULL AND c.protection = 'plain', 0) AS has_secret
         FROM import_db.provider_accounts a
         LEFT JOIN import_db.provider_credentials c ON c.account_id = a.id
         WHERE a.removed_at IS NULL ORDER BY a.provider_id, a.position",
    )
    .fetch_all(&mut *tx)
    .await?;
    for account in archived {
        let live: Option<LiveAccount> = sqlx::query_as(
            "SELECT a.id, a.origin,
                    a.credential = 'none' OR c.account_id IS NOT NULL AS has_credential
             FROM main.provider_accounts a
             LEFT JOIN main.provider_credentials c ON c.account_id = a.id
             WHERE a.removed_at IS NULL AND a.provider_id = ?1 AND (a.id = ?2 OR a.slug = ?3)
             ORDER BY a.id = ?2 DESC LIMIT 1",
        )
        .bind(&account.provider_id)
        .bind(&account.id)
        .bind(&account.slug)
        .fetch_optional(&mut *tx)
        .await?;
        let id = match live {
            Some(live) => {
                let replace = account.has_secret
                    && live.origin == account.origin
                    && (overwrite || !live.has_credential);
                if replace {
                    replace_credential(&mut tx, &account, &live.id).await?;
                    merged.changed += 1;
                }
                live.id
            },
            None => {
                let id = add_account(&mut tx, &account).await?;
                merged.changed += 1;
                if account.origin == "ui" && account.credential != "none" && !account.has_secret {
                    merged.warnings.push(format!(
                        "the archive has no credential for {}/{}: enter it again in Settings › Models and providers",
                        account.provider_id, account.slug
                    ));
                }
                id
            },
        };
        merged.ids.insert(account.id, id);
    }
    merge_aliases(&mut tx, &merged.ids).await?;
    tx.commit().await?;
    Ok(merged)
}

async fn merge_providers(conn: &mut SqliteConnection, overwrite: bool) -> anyhow::Result<()> {
    let columns = shared_columns(conn, "providers").await?.join(", ");
    sqlx::query(&format!(
        "INSERT OR IGNORE INTO main.providers ({columns})
         SELECT {columns} FROM import_db.providers WHERE removed_at IS NULL"
    ))
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "UPDATE main.providers SET
             (display_name, endpoint, wire_api, automatic, enabled, updated_at, removed_at) =
             (SELECT i.display_name, COALESCE(i.endpoint, providers.endpoint), i.wire_api,
                     i.automatic, i.enabled, i.updated_at, NULL
              FROM import_db.providers i WHERE i.id = providers.id)
         WHERE id IN (SELECT id FROM import_db.providers WHERE removed_at IS NULL)
             AND (?1 OR removed_at IS NOT NULL)",
    )
    .bind(overwrite)
    .execute(&mut *conn)
    .await?;
    if overwrite {
        sqlx::query(
            "DELETE FROM main.provider_models
             WHERE provider_id IN (SELECT provider_id FROM import_db.provider_models)",
        )
        .execute(&mut *conn)
        .await?;
    }
    sqlx::query(
        "INSERT INTO main.provider_models (provider_id, position, model)
         SELECT provider_id, position, model FROM import_db.provider_models
         WHERE provider_id NOT IN (SELECT provider_id FROM main.provider_models)
             AND provider_id IN (SELECT id FROM main.providers)",
    )
    .execute(conn)
    .await?;
    Ok(())
}

async fn add_account(
    conn: &mut SqliteConnection,
    account: &ArchivedAccount,
) -> anyhow::Result<String> {
    let used: Option<i64> = sqlx::query_scalar("SELECT 1 FROM main.provider_accounts WHERE id = ?")
        .bind(&account.id)
        .fetch_optional(&mut *conn)
        .await?;
    let id = match used {
        Some(_) => format!("{ACCOUNT_ID_PREFIX}{}", uuid::Uuid::new_v4().simple()),
        None => account.id.clone(),
    };
    let columns = shared_columns(conn, "provider_accounts").await?;
    let values: Vec<&str> = columns
        .iter()
        .map(|column| match column.as_str() {
            "id" => "?1",
            "position" => {
                "(SELECT COALESCE(MAX(position) + 1, 0) FROM main.provider_accounts
                  WHERE provider_id = ?2 AND removed_at IS NULL)"
            },
            column => column,
        })
        .collect();
    sqlx::query(&format!(
        "INSERT INTO main.provider_accounts ({})
         SELECT {} FROM import_db.provider_accounts WHERE id = ?3",
        columns.join(", "),
        values.join(", "),
    ))
    .bind(&id)
    .bind(&account.provider_id)
    .bind(&account.id)
    .execute(&mut *conn)
    .await?;
    copy_credential(conn, &account.id, &id).await?;
    Ok(id)
}

/// Copy a credential the archive holds in clear, or says where to read.
async fn copy_credential(
    conn: &mut SqliteConnection,
    archived_id: &str,
    id: &str,
) -> anyhow::Result<()> {
    let columns = shared_columns(conn, "provider_credentials").await?;
    let values: Vec<&str> = columns
        .iter()
        .map(|column| match column.as_str() {
            "account_id" => "?1",
            column => column,
        })
        .collect();
    sqlx::query(&format!(
        "INSERT INTO main.provider_credentials ({})
         SELECT {} FROM import_db.provider_credentials
         WHERE account_id = ?2 AND protection IS NOT 'vault'",
        columns.join(", "),
        values.join(", "),
    ))
    .bind(id)
    .bind(archived_id)
    .execute(conn)
    .await?;
    Ok(())
}

async fn replace_credential(
    conn: &mut SqliteConnection,
    account: &ArchivedAccount,
    id: &str,
) -> anyhow::Result<()> {
    for sql in [
        "DELETE FROM main.provider_credentials WHERE account_id = ?",
        "DELETE FROM main.provider_account_limits WHERE account_id = ?",
    ] {
        sqlx::query(sql).bind(id).execute(&mut *conn).await?;
    }
    if account.origin == "ui" {
        sqlx::query(
            "UPDATE main.provider_accounts SET
                 (label, credential, standby, enabled, endpoint, login, key_hint, updated_at) =
                 (SELECT label, credential, standby, enabled, endpoint, login, key_hint, updated_at
                  FROM import_db.provider_accounts WHERE id = ?1)
             WHERE id = ?2",
        )
        .bind(&account.id)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    }
    copy_credential(conn, &account.id, id).await
}

/// Old provider ids the archive knows, with the account they stand for.
async fn merge_aliases(
    conn: &mut SqliteConnection,
    ids: &HashMap<String, String>,
) -> anyhow::Result<()> {
    let aliases: Vec<(String, String, Option<String>, String, i64)> = sqlx::query_as(
        "SELECT old_provider, provider_id, account_id, origin, created_at
         FROM import_db.provider_aliases
         WHERE old_provider NOT IN (SELECT old_provider FROM main.provider_aliases)
             AND provider_id IN (SELECT id FROM main.providers)",
    )
    .fetch_all(&mut *conn)
    .await?;
    for (old_provider, provider, account, origin, created_at) in aliases {
        let account = match account {
            Some(account) => match ids.get(&account) {
                Some(id) => Some(id),
                None => continue,
            },
            None => None,
        };
        sqlx::query(
            "INSERT INTO main.provider_aliases
                 (old_provider, provider_id, account_id, origin, created_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(&old_provider)
        .bind(provider)
        .bind(account)
        .bind(origin)
        .bind(created_at)
        .execute(&mut *conn)
        .await?;
        sqlx::query(
            "INSERT INTO main.provider_model_aliases (old_provider, old_model, model)
             SELECT old_provider, old_model, model FROM import_db.provider_model_aliases
             WHERE old_provider = ?",
        )
        .bind(&old_provider)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Finish an import through the instance's own store: credential files of an
/// older archive move to the database, and keys are encrypted if the
/// settings ask. Returns what could not be done now.
pub async fn settle_accounts(
    store: &AccountStore,
    config_dir: &Path,
    providers: &ProvidersConfig,
) -> Vec<String> {
    let mut warnings = Vec::new();
    if let Err(error) = store
        .import_files(config_dir, ImportSource::Own, providers)
        .await
    {
        warnings.push(format!(
            "the keys of the archive's JSON files are not imported yet: {error}. \
             They are kept and imported at the next start"
        ));
    }
    if let Err(error) = store.protect_secrets().await {
        warnings.push(format!("imported keys could not be encrypted: {error}"));
    }
    if let Err(error) = store.reload().await {
        warnings.push(format!("imported accounts could not be read: {error}"));
    }
    warnings
}
