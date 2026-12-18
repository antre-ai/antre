//! Account limits, kept so that they survive a restart.

use antre_common::AccountLimitKind;

use crate::{
    error::{Error, Result},
    store::{AccountStore, now_ms},
};

const MAX_MESSAGE: usize = 500;

/// Why an account is skipped, and until when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredLimit {
    pub account_id: String,
    pub kind: AccountLimitKind,
    /// Unix milliseconds.
    pub retry_at: i64,
    /// `false` when `retry_at` is only when the account is tried again.
    pub reset_known: bool,
    pub reported_at: i64,
    /// What the provider said.
    pub message: String,
}

type LimitRow = (String, String, i64, bool, i64, String);

impl AccountStore {
    /// Limits that have not lifted yet; the others are deleted.
    pub async fn limits(&self) -> Result<Vec<StoredLimit>> {
        let now = now_ms();
        sqlx::query("DELETE FROM provider_account_limits WHERE retry_at <= ?")
            .bind(now)
            .execute(&self.inner.pool)
            .await?;
        let rows: Vec<LimitRow> = sqlx::query_as(
            "SELECT account_id, kind, retry_at, reset_known, reported_at, message
             FROM provider_account_limits ORDER BY account_id, kind",
        )
        .fetch_all(&self.inner.pool)
        .await?;
        rows.into_iter()
            .map(
                |(account_id, kind, retry_at, reset_known, reported_at, message)| {
                    Ok(StoredLimit {
                        kind: AccountLimitKind::parse(&kind)
                            .ok_or_else(|| Error::Corrupt(format!("limit kind {kind:?}")))?,
                        account_id,
                        retry_at,
                        reset_known,
                        reported_at,
                        message,
                    })
                },
            )
            .collect()
    }

    /// Remember a limit, in place of the account's last one of that kind.
    /// Ignored when the account was deleted meanwhile.
    pub async fn record_limit(&self, limit: &StoredLimit) -> Result<()> {
        let message: String = limit.message.chars().take(MAX_MESSAGE).collect();
        sqlx::query(
            "INSERT INTO provider_account_limits
                 (account_id, kind, retry_at, reset_known, reported_at, message)
             SELECT id, ?2, ?3, ?4, ?5, ?6 FROM provider_accounts
                 WHERE id = ?1 AND removed_at IS NULL
             ON CONFLICT (account_id, kind) DO UPDATE SET retry_at = excluded.retry_at,
                 reset_known = excluded.reset_known, reported_at = excluded.reported_at,
                 message = excluded.message",
        )
        .bind(&limit.account_id)
        .bind(limit.kind.as_str())
        .bind(limit.retry_at.max(limit.reported_at))
        .bind(limit.reset_known && !limit.kind.is_credential_problem())
        .bind(limit.reported_at)
        .bind(message)
        .execute(&self.inner.pool)
        .await?;
        Ok(())
    }

    /// Forget every limit of an account.
    pub async fn clear_limits(&self, account_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM provider_account_limits WHERE account_id = ?")
            .bind(account_id)
            .execute(&self.inner.pool)
            .await?;
        Ok(())
    }
}
