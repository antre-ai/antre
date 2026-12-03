//! Per-key, per-day usage counters for API keys.

use serde::{Deserialize, Serialize};

use crate::{Result, credential_store::CredentialStore};

/// One request made with an API key, as recorded in `api_key_usage`.
#[derive(Debug, Clone, Default)]
pub struct ApiKeyUsageEvent<'a> {
    pub key_id: i64,
    /// Model id or `agent:<id>` the request targeted.
    pub model: &'a str,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub failed: bool,
}

/// Aggregated usage of one key for one model over the requested period.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiKeyUsageRow {
    pub key_id: i64,
    pub model: String,
    pub requests: i64,
    pub errors: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    /// Last day (UTC, `YYYY-MM-DD`) with a request.
    pub last_day: String,
}

impl CredentialStore {
    pub(super) async fn init_api_key_usage(&self) -> Result<()> {
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS api_key_usage (
                key_id        INTEGER NOT NULL,
                day           TEXT    NOT NULL,
                model         TEXT    NOT NULL,
                requests      INTEGER NOT NULL DEFAULT 0,
                errors        INTEGER NOT NULL DEFAULT 0,
                input_tokens  INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (key_id, day, model)
            )",
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Add one request to today's counters of `event.key_id`.
    pub async fn record_api_key_usage(&self, event: &ApiKeyUsageEvent<'_>) -> Result<()> {
        sqlx::query(
            "INSERT INTO api_key_usage (key_id, day, model, requests, errors, input_tokens, output_tokens)
             VALUES (?, date('now'), ?, 1, ?, ?, ?)
             ON CONFLICT(key_id, day, model) DO UPDATE SET
                requests      = requests + 1,
                errors        = errors + excluded.errors,
                input_tokens  = input_tokens + excluded.input_tokens,
                output_tokens = output_tokens + excluded.output_tokens",
        )
        .bind(event.key_id)
        .bind(event.model)
        .bind(i64::from(event.failed))
        .bind(saturating_i64(event.input_tokens))
        .bind(saturating_i64(event.output_tokens))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Usage per key and model over the last `days` days, today included.
    pub async fn api_key_usage(&self, days: u32) -> Result<Vec<ApiKeyUsageRow>> {
        let offset = format!("-{} days", days.saturating_sub(1));
        let rows: Vec<(i64, String, i64, i64, i64, i64, String)> = sqlx::query_as(
            "SELECT key_id, model, SUM(requests), SUM(errors), SUM(input_tokens),
                    SUM(output_tokens), MAX(day)
             FROM api_key_usage
             WHERE day >= date('now', ?)
             GROUP BY key_id, model
             ORDER BY key_id, SUM(requests) DESC",
        )
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(
                |(key_id, model, requests, errors, input_tokens, output_tokens, last_day)| {
                    ApiKeyUsageRow {
                        key_id,
                        model,
                        requests,
                        errors,
                        input_tokens,
                        output_tokens,
                        last_day,
                    }
                },
            )
            .collect())
    }
}

fn saturating_i64(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}
