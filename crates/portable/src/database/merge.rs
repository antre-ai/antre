//! Merging an archive's antre.db into the live one.

use std::{collections::HashMap, path::Path, time::Duration};

use {
    antre_config::ACCOUNT_ID_PREFIX,
    serde_json::Value,
    sqlx::{
        SqliteConnection,
        sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    },
    tracing::{debug, warn},
};

use {
    super::{accounts::merge_accounts, snapshot::has_table},
    crate::{config_files::write_private, import::ConflictStrategy},
};

pub(super) const BUSY_TIMEOUT: Duration = Duration::from_secs(10);

/// A table to merge, after the ones it refers to.
struct MergeTable {
    name: &'static str,
    /// Rows have a number of their own that another database reuses for
    /// something else; they are recognised by another unique column.
    own_numbering: bool,
    /// Which rows to take.
    only: &'static str,
}

const fn table(name: &'static str) -> MergeTable {
    MergeTable {
        name,
        own_numbering: false,
        only: "1",
    }
}

/// Auth tables are intentionally excluded.
const MERGE_TABLES: &[MergeTable] = &[
    table("projects"),
    table("sessions"),
    table("channel_sessions"),
    MergeTable {
        // An unfinished task would start running here.
        only: "finished_at IS NOT NULL",
        ..table("delegated_tasks")
    },
    table("cron_jobs"),
    table("cron_runs"),
    MergeTable {
        own_numbering: true,
        ..table("env_variables")
    },
    table("channels"),
    table("agents"),
    MergeTable {
        own_numbering: true,
        ..table("webhooks")
    },
    table("message_log"),
];

/// Tables whose `account_id` is a provider account. `channels` has a column
/// of that name too, for its own accounts.
const TABLES_WITH_ACCOUNT: &[&str] = &["sessions", "delegated_tasks", "webhooks"];

/// Columns holding JSON that can name a provider account.
const JSON_WITH_ACCOUNT: &[(&str, &str)] = &[
    ("cron_jobs", "data"),
    ("channels", "config"),
    ("delegated_tasks", "spec"),
];

#[derive(Debug, Default)]
pub(crate) struct Merged {
    pub counts: Vec<(String, u64)>,
    pub warnings: Vec<String>,
}

/// Merge rows from an imported antre.db into the live database.
pub(crate) async fn merge_antre_db(
    data_dir: &Path,
    imported_data: &[u8],
    conflict: ConflictStrategy,
) -> anyhow::Result<Merged> {
    let live_db = data_dir.join("antre.db");
    if !live_db.exists() {
        // No live DB — just write the imported one directly.
        write_private(&live_db, imported_data)?;
        return Ok(Merged {
            counts: vec![("(full copy)".into(), 1)],
            warnings: Vec::new(),
        });
    }

    let imported = tempfile::Builder::new()
        .prefix(".antre-import-")
        .suffix(".db")
        .tempfile_in(data_dir)?;
    std::fs::write(imported.path(), imported_data)?;

    // One connection: an attached database is only visible on its own.
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&live_db)
                .foreign_keys(true)
                .busy_timeout(BUSY_TIMEOUT)
                .pragma("secure_delete", "ON"),
        )
        .await?;
    antre_accounts::run_migrations(&pool).await?;
    let mut conn = pool.acquire().await?;
    sqlx::query("ATTACH DATABASE ? AS import_db")
        .bind(imported.path().to_string_lossy().into_owned())
        .execute(&mut *conn)
        .await?;
    let merged = merge_attached(&mut conn, conflict).await;
    sqlx::query("DETACH DATABASE import_db")
        .execute(&mut *conn)
        .await?;
    drop(conn);
    pool.close().await;
    merged
}

async fn merge_attached(
    conn: &mut SqliteConnection,
    conflict: ConflictStrategy,
) -> anyhow::Result<Merged> {
    let mut merged = Merged::default();
    sqlx::query("CREATE TEMP TABLE account_ids (old TEXT PRIMARY KEY, new TEXT NOT NULL)")
        .execute(&mut *conn)
        .await?;
    let ids = if has_table(conn, "import_db", "provider_accounts").await? {
        match merge_accounts(conn, conflict).await {
            Ok(accounts) => {
                merged
                    .counts
                    .push(("provider_accounts".into(), accounts.changed));
                merged.warnings.extend(accounts.warnings);
                accounts.ids
            },
            Err(error) => {
                warn!(%error, "failed to merge provider accounts");
                merged.warnings.push(format!(
                    "provider accounts were not imported ({error}); what used them is on Automatic"
                ));
                HashMap::new()
            },
        }
    } else {
        HashMap::new()
    };
    for (old, new) in &ids {
        sqlx::query("INSERT INTO temp.account_ids (old, new) VALUES (?, ?)")
            .bind(old)
            .bind(new)
            .execute(&mut *conn)
            .await?;
    }
    for (table, column) in JSON_WITH_ACCOUNT {
        if has_table(conn, "import_db", table).await? {
            remap_json(conn, table, column, &ids).await?;
        }
    }

    for table in MERGE_TABLES {
        let name = table.name;
        if !has_table(conn, "import_db", name).await? || !has_table(conn, "main", name).await? {
            debug!(table = name, "table not in both databases, skipping");
            continue;
        }
        match merge_table(conn, table, conflict).await {
            Ok(rows) => {
                debug!(table = name, rows, "merged table");
                merged.counts.push((name.to_owned(), rows));
            },
            Err(error) => {
                warn!(table = name, %error, "failed to merge table");
                merged
                    .warnings
                    .push(format!("table {name} was not imported: {error}"));
            },
        }
    }
    Ok(merged)
}

/// The columns both databases have for `table`, which may come from two
/// versions of Antre.
pub(super) async fn shared_columns(
    conn: &mut SqliteConnection,
    table: &str,
) -> anyhow::Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT name FROM pragma_table_info(?1, 'main')
         WHERE name IN (SELECT name FROM pragma_table_info(?1, 'import_db'))
         ORDER BY cid",
    )
    .bind(table)
    .fetch_all(conn)
    .await?)
}

async fn merge_table(
    conn: &mut SqliteConnection,
    table: &MergeTable,
    conflict: ConflictStrategy,
) -> anyhow::Result<u64> {
    let insert = match conflict {
        ConflictStrategy::Skip => "INSERT OR IGNORE",
        ConflictStrategy::Overwrite => "INSERT OR REPLACE",
    };
    let columns: Vec<String> = shared_columns(conn, table.name)
        .await?
        .into_iter()
        .filter(|column| !(table.own_numbering && column == "id"))
        .collect();
    let named = |expression: &dyn Fn(&String) -> String| {
        columns
            .iter()
            .map(expression)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let targets = named(&|column| format!("[{column}]"));
    let has_account = TABLES_WITH_ACCOUNT.contains(&table.name);
    let values = named(&|column| {
        if has_account && column == "account_id" {
            "(SELECT new FROM temp.account_ids WHERE old = source.account_id)".to_owned()
        } else {
            format!("source.[{column}]")
        }
    });
    let sql = format!(
        "{insert} INTO main.[{name}] ({targets})
         SELECT {values} FROM import_db.[{name}] AS source WHERE {only}",
        name = table.name,
        only = table.only,
    );
    Ok(sqlx::query(&sql).execute(conn).await?.rows_affected())
}

/// Point the JSON of a table at the accounts of this instance.
async fn remap_json(
    conn: &mut SqliteConnection,
    table: &str,
    column: &str,
    ids: &HashMap<String, String>,
) -> anyhow::Result<()> {
    let rows: Vec<(i64, String)> = sqlx::query_as(&format!(
        "SELECT rowid, [{column}] FROM import_db.[{table}]
         WHERE instr([{column}], '{ACCOUNT_ID_PREFIX}') > 0"
    ))
    .fetch_all(&mut *conn)
    .await?;
    for (rowid, text) in rows {
        // An encrypted configuration is not JSON, and not readable here.
        let Ok(mut value) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if !remap_value(&mut value, ids) {
            continue;
        }
        sqlx::query(&format!(
            "UPDATE import_db.[{table}] SET [{column}] = ? WHERE rowid = ?"
        ))
        .bind(serde_json::to_string(&value)?)
        .bind(rowid)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Replace the account ids in `value`; an unknown one becomes Automatic.
/// Slugs are names people gave, and stay.
pub(super) fn remap_value(value: &mut Value, ids: &HashMap<String, String>) -> bool {
    match value {
        Value::Object(fields) => {
            let mut changed = false;
            for (name, field) in fields.iter_mut() {
                let old = match field.as_str() {
                    Some(text)
                        if matches!(name.as_str(), "accountId" | "account_id" | "account")
                            && text.starts_with(ACCOUNT_ID_PREFIX) =>
                    {
                        text
                    },
                    _ => {
                        changed |= remap_value(field, ids);
                        continue;
                    },
                };
                let new = ids
                    .get(old)
                    .map_or(Value::Null, |id| Value::from(id.clone()));
                changed |= *field != new;
                *field = new;
            }
            changed
        },
        Value::Array(items) => items
            .iter_mut()
            .fold(false, |changed, item| remap_value(item, ids) | changed),
        _ => false,
    }
}
