//! Matching the stored accounts with the ones declared elsewhere.

use std::collections::HashSet;

use {sqlx::SqliteConnection, uuid::Uuid};

use crate::{
    error::Result,
    model::{Account, CUSTOM_PREFIX, Credential, Origin},
    sources::{Declared, SyncInput, declared, free_slug, key_hint},
    store::{AccountRow, AccountStore, Sources, now_ms, read_accounts},
    view::AccountView,
};

/// Added to positions while they are rewritten, to stay clear of the ones
/// still in use.
const POSITION_OFFSET: i64 = 1_000_000;

pub(crate) fn new_account_id() -> String {
    format!(
        "{}{}",
        antre_config::ACCOUNT_ID_PREFIX,
        Uuid::new_v4().simple()
    )
}

/// Make sure `id` exists, and is live again if it was removed.
pub(crate) async fn ensure_provider(
    conn: &mut SqliteConnection,
    id: &str,
    in_file: bool,
    now: i64,
) -> Result<()> {
    let custom = id.starts_with(CUSTOM_PREFIX);
    let (kind, origin) = match (custom, in_file) {
        (false, _) => ("builtin", "builtin"),
        (true, _) => ("custom", "config"),
    };
    sqlx::query(
        "INSERT INTO providers (id, kind, origin, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT (id) DO UPDATE SET removed_at = NULL, updated_at = ?4
         WHERE removed_at IS NOT NULL",
    )
    .bind(id)
    .bind(kind)
    .bind(origin)
    .bind(now)
    .execute(conn)
    .await?;
    Ok(())
}

/// Mark an account removed. The row stays, so a session can say which
/// account it lost; the credential and the limits go.
pub(crate) async fn remove_account(conn: &mut SqliteConnection, id: &str, now: i64) -> Result<()> {
    for sql in [
        "DELETE FROM provider_credentials WHERE account_id = ?",
        "DELETE FROM provider_account_limits WHERE account_id = ?",
        "DELETE FROM provider_aliases WHERE account_id = ?",
    ] {
        sqlx::query(sql).bind(id).execute(&mut *conn).await?;
    }
    sqlx::query("UPDATE provider_accounts SET removed_at = ?1, updated_at = ?1 WHERE id = ?2")
        .bind(now)
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Give a provider's live accounts the positions of `ids`.
pub(crate) async fn set_positions(
    conn: &mut SqliteConnection,
    provider: &str,
    ids: &[String],
) -> Result<()> {
    sqlx::query(
        "UPDATE provider_accounts SET position = position + ?
         WHERE provider_id = ? AND removed_at IS NULL",
    )
    .bind(POSITION_OFFSET)
    .bind(provider)
    .execute(&mut *conn)
    .await?;
    for (position, id) in (0_i64..).zip(ids) {
        sqlx::query("UPDATE provider_accounts SET position = ? WHERE id = ?")
            .bind(position)
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// File accounts in file order, then the user's, then the standby ones.
fn order_key(account: &Account, declared_index: usize) -> (bool, bool, usize, i64) {
    (
        account.standby,
        account.origin == Origin::Ui,
        declared_index,
        account.position,
    )
}

/// Put every provider's live accounts in the order Automatic tries them.
pub(crate) async fn reorder_all(
    conn: &mut SqliteConnection,
    declared_ids: &[String],
) -> Result<()> {
    let rows = read_accounts(conn).await?;
    let live: Vec<&Account> = rows
        .iter()
        .filter(|row| !row.removed)
        .map(|row| &row.account)
        .collect();
    let providers: HashSet<&str> = live.iter().map(|a| a.provider.as_str()).collect();
    for provider in providers {
        let mut accounts: Vec<&Account> = live
            .iter()
            .copied()
            .filter(|account| account.provider == provider)
            .collect();
        accounts.sort_by_key(|account| {
            let index = declared_ids
                .iter()
                .position(|id| *id == account.id)
                .unwrap_or(usize::MAX);
            order_key(account, index)
        });
        let in_order = (0_i64..)
            .zip(&accounts)
            .all(|(position, account)| account.position == position);
        if !in_order {
            let ids: Vec<String> = accounts.iter().map(|a| a.id.clone()).collect();
            set_positions(conn, provider, &ids).await?;
        }
    }
    Ok(())
}

impl AccountStore {
    /// Match the accounts with `antre.toml`, the environment and other
    /// tools' logins. Called at startup and after a config reload.
    pub async fn sync(&self, input: SyncInput<'_>) -> Result<()> {
        let mut current = self.inner.sources.lock().await;
        let mut tx = self.write().await?;
        let sources = match_declared(&mut tx, &input).await?;
        tx.commit().await?;

        *current = sources;
        self.reload_with(&current).await
    }

    /// The accounts as [`Self::sync`] would leave them, without changing
    /// anything. For commands run beside the server, whose own environment
    /// may lack the server's variables.
    pub async fn preview(&self, input: SyncInput<'_>) -> Result<AccountView> {
        let mut tx = self.write().await?;
        let sources = match_declared(&mut tx, &input).await?;
        let view = self.read_view(&mut tx, &sources).await?;
        tx.rollback().await?;
        Ok(view)
    }
}

/// Bring the rows up to date with what is declared; returns the secrets
/// found on the way.
async fn match_declared(conn: &mut SqliteConnection, input: &SyncInput<'_>) -> Result<Sources> {
    let wanted = declared(input);
    let mut sources = Sources {
        allow_subscription_tokens: input.providers.allow_claude_subscription_tokens,
        ..Sources::default()
    };
    let now = now_ms();
    for provider in input
        .providers
        .providers
        .keys()
        .filter(|id| crate::sources::is_provider_id(id))
    {
        ensure_provider(conn, provider, true, now).await?;
    }
    let mut kept: Vec<String> = Vec::new();
    for account in &wanted {
        ensure_provider(conn, &account.provider, false, now).await?;
        let id = match_account(conn, account, &kept, now).await?;
        if let Some(key) = &account.key {
            sources.keys.insert(id.clone(), key.clone());
        }
        if let Some(tokens) = &account.tokens {
            sources.logins.insert(id.clone(), tokens.clone());
        }
        kept.push(id);
    }
    if input.complete {
        for row in read_accounts(conn).await? {
            let account = row.account;
            if !row.removed && account.origin != Origin::Ui && !kept.contains(&account.id) {
                tracing::info!(
                    provider = %account.provider,
                    account = %account.slug,
                    "account is no longer declared"
                );
                remove_account(conn, &account.id, now).await?;
            }
        }
    }
    reorder_all(conn, &kept).await?;
    replace_aliases(conn, input, &wanted, &kept, now).await?;
    Ok(sources)
}

/// Find the row of a declared account, or add it, and bring it up to date.
async fn match_account(
    conn: &mut SqliteConnection,
    wanted: &Declared,
    kept: &[String],
    now: i64,
) -> Result<String> {
    let rows: Vec<AccountRow> = read_accounts(conn)
        .await?
        .into_iter()
        .filter(|row| row.account.provider == wanted.provider)
        .collect();
    let mut slug = wanted.slug.clone();
    let own = |row: &&AccountRow| {
        row.account.origin == wanted.origin
            && !kept.contains(&row.account.id)
            && (row.account.slug == wanted.slug
                || row.account.reference.as_deref() == Some(&wanted.reference))
    };
    let found = rows
        .iter()
        .filter(|row| !row.removed)
        .find(own)
        .or_else(|| rows.iter().rev().find(own));

    let taken: HashSet<String> = rows
        .iter()
        .filter(|row| !row.removed && found.is_none_or(|own| own.account.id != row.account.id))
        .map(|row| row.account.slug.clone())
        .collect();
    if taken.contains(&slug) {
        let holder = rows
            .iter()
            .find(|row| !row.removed && row.account.slug == slug)
            .filter(|row| !kept.contains(&row.account.id) && wanted.origin == Origin::Config);
        match holder {
            // The file names its accounts: the other one takes a new slug.
            Some(row) => {
                sqlx::query("UPDATE provider_accounts SET slug = ?, updated_at = ? WHERE id = ?")
                    .bind(free_slug(&slug, &taken))
                    .bind(now)
                    .bind(&row.account.id)
                    .execute(&mut *conn)
                    .await?;
            },
            None => slug = free_slug(&slug, &taken),
        }
    }

    let hint = wanted.key.as_ref().and_then(key_hint);
    let id = match found {
        Some(row) => {
            let account = &row.account;
            if account.credential != wanted.credential {
                sqlx::query("DELETE FROM provider_credentials WHERE account_id = ?")
                    .bind(&account.id)
                    .execute(&mut *conn)
                    .await?;
            }
            if account.key_hint != hint || account.credential != wanted.credential {
                sqlx::query("DELETE FROM provider_account_limits WHERE account_id = ?")
                    .bind(&account.id)
                    .execute(&mut *conn)
                    .await?;
            }
            let login = account
                .login
                .as_ref()
                .filter(|_| wanted.credential == Credential::Oauth);
            let position = if row.removed {
                next_position(conn, &wanted.provider).await?
            } else {
                account.position
            };
            let unchanged = !row.removed
                && account.slug == slug
                && account.label == wanted.label
                && account.credential == wanted.credential
                && account.standby == wanted.standby
                && account.enabled == wanted.enabled
                && account.endpoint == wanted.endpoint
                && account.key_hint == hint;
            if !unchanged {
                sqlx::query(
                    "UPDATE provider_accounts SET slug = ?1, label = ?2, credential = ?3,
                     standby = ?4, enabled = ?5, endpoint = ?6, login = ?7, key_hint = ?8,
                     position = ?9, removed_at = NULL, updated_at = ?10
                 WHERE id = ?11",
                )
                .bind(&slug)
                .bind(&wanted.label)
                .bind(wanted.credential.as_str())
                .bind(wanted.standby)
                .bind(wanted.enabled)
                .bind(&wanted.endpoint)
                .bind(login)
                .bind(&hint)
                .bind(position)
                .bind(now)
                .bind(&account.id)
                .execute(&mut *conn)
                .await?;
            }
            account.id.clone()
        },
        None => {
            let id = new_account_id();
            let position = next_position(conn, &wanted.provider).await?;
            sqlx::query(
                "INSERT INTO provider_accounts
                     (id, provider_id, slug, label, credential, origin, position, standby,
                      enabled, endpoint, key_hint, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            )
            .bind(&id)
            .bind(&wanted.provider)
            .bind(&slug)
            .bind(&wanted.label)
            .bind(wanted.credential.as_str())
            .bind(wanted.origin.as_str())
            .bind(position)
            .bind(wanted.standby)
            .bind(wanted.enabled)
            .bind(&wanted.endpoint)
            .bind(&hint)
            .bind(now)
            .execute(&mut *conn)
            .await?;
            id
        },
    };

    // A login declared in the file keeps its tokens here, and an account
    // without credential has no row.
    let referenced = match wanted.credential {
        Credential::None => false,
        Credential::Oauth => wanted.origin == Origin::External,
        _ => true,
    };
    if referenced {
        sqlx::query(
            "INSERT INTO provider_credentials
                 (account_id, credential, origin, reference, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (account_id) DO UPDATE SET reference = ?4, updated_at = ?5
             WHERE reference IS NOT ?4",
        )
        .bind(&id)
        .bind(wanted.credential.as_str())
        .bind(wanted.origin.as_str())
        .bind(&wanted.reference)
        .bind(now)
        .execute(conn)
        .await?;
    }
    Ok(id)
}

pub(crate) async fn next_position(conn: &mut SqliteConnection, provider: &str) -> Result<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM provider_accounts
         WHERE provider_id = ? AND removed_at IS NULL",
    )
    .bind(provider)
    .fetch_one(conn)
    .await?)
}

/// Old provider ids are declared with their account, so they are rewritten
/// with it. A provider still declared under the old id wins.
async fn replace_aliases(
    conn: &mut SqliteConnection,
    input: &SyncInput<'_>,
    wanted: &[Declared],
    ids: &[String],
    now: i64,
) -> Result<()> {
    if input.complete {
        sqlx::query("DELETE FROM provider_aliases WHERE origin = 'config'")
            .execute(&mut *conn)
            .await?;
    }
    for (account, id) in wanted.iter().zip(ids) {
        let Some((old, models)) = &account.replaces else {
            continue;
        };
        if input.providers.providers.contains_key(old)
            || *old == account.provider
            || !crate::sources::is_provider_id(old)
        {
            tracing::warn!(provider = %account.provider, replaces = %old, "cannot replace this provider");
            continue;
        }
        sqlx::query("DELETE FROM provider_aliases WHERE old_provider = ?")
            .bind(old)
            .execute(&mut *conn)
            .await?;
        sqlx::query(
            "INSERT INTO provider_aliases
                 (old_provider, provider_id, account_id, origin, created_at)
             VALUES (?, ?, ?, 'config', ?)",
        )
        .bind(old)
        .bind(&account.provider)
        .bind(id)
        .bind(now)
        .execute(&mut *conn)
        .await?;
        for (old_model, model) in models.iter().filter(|(old_model, model)| {
            !old_model.is_empty() && !model.is_empty() && !model.contains("::")
        }) {
            sqlx::query(
                "INSERT INTO provider_model_aliases (old_provider, old_model, model)
                 VALUES (?, ?, ?)",
            )
            .bind(old)
            .bind(old_model)
            .bind(model)
            .execute(&mut *conn)
            .await?;
        }
    }
    Ok(())
}
