use std::collections::HashMap;

use crate::{
    Result,
    credential_store::{
        ApiKeyEntry, ApiKeyVerification, CredentialStore,
        openai_scopes::is_openai_scope_set,
        util::{generate_token, hmac_sha256_hex, sha256_hex},
    },
};

impl CredentialStore {
    /// Generate a new API key with optional scopes. Returns (id, raw_key).
    /// The raw key is only shown once, we store its HMAC-SHA256 hash with a per-key random salt.
    pub async fn create_api_key(
        &self,
        label: &str,
        scopes: Option<&[String]>,
    ) -> Result<(i64, String)> {
        let raw_key = format!("mk_{}", generate_token());
        let prefix = &raw_key[..raw_key.len().min(11)];
        let salt = generate_token();
        let hash = hmac_sha256_hex(&raw_key, &salt);

        let scopes_json = scopes
            .filter(|s| !s.is_empty())
            .map(|s| serde_json::to_string(s).unwrap_or_default());

        let result = sqlx::query(
            "INSERT INTO api_keys (label, key_hash, key_prefix, scopes, key_salt) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(label)
        .bind(&hash)
        .bind(prefix)
        .bind(&scopes_json)
        .bind(&salt)
        .execute(&self.pool)
        .await?;
        Ok((result.last_insert_rowid(), raw_key))
    }

    /// Whether at least one active (non-revoked) API key exists.
    pub async fn has_api_keys(&self) -> Result<bool> {
        let row: Option<(i64,)> =
            sqlx::query_as("SELECT 1 FROM api_keys WHERE revoked_at IS NULL LIMIT 1")
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.is_some())
    }

    /// List all API keys (active only, not revoked).
    pub async fn list_api_keys(&self) -> Result<Vec<ApiKeyEntry>> {
        let rows: Vec<(i64, String, String, String, Option<String>)> = sqlx::query_as(
            "SELECT id, label, key_prefix, strftime('%Y-%m-%dT%H:%M:%SZ', created_at), scopes FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, label, key_prefix, created_at, scopes_json)| {
                let scopes = scopes_json
                    .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
                    .filter(|v| !v.is_empty());
                ApiKeyEntry {
                    id,
                    label,
                    key_prefix,
                    created_at,
                    scopes,
                }
            })
            .collect())
    }

    /// Labels of every API key, revoked ones included: sessions a key
    /// created keep showing its name after the key is revoked.
    pub async fn api_key_labels(&self) -> Result<HashMap<i64, String>> {
        let rows: Vec<(i64, String)> = sqlx::query_as("SELECT id, label FROM api_keys")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().collect())
    }

    /// Revoke an API key by id.
    pub async fn revoke_api_key(&self, key_id: i64) -> Result<()> {
        sqlx::query(
            "UPDATE api_keys SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL",
        )
        .bind(key_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Verify a raw operator API key. Returns `Some(ApiKeyVerification)` if
    /// valid, `None` if invalid, revoked, or made for the OpenAI-compatible
    /// API (those keys never reach operator surfaces).
    pub async fn verify_api_key(&self, raw_key: &str) -> Result<Option<ApiKeyVerification>> {
        Ok(self
            .find_api_key(raw_key)
            .await?
            .filter(|key| !is_openai_scope_set(&key.scopes)))
    }

    /// Verify a raw key made for the OpenAI-compatible API. Operator keys,
    /// unscoped keys included, are refused.
    pub async fn verify_openai_api_key(&self, raw_key: &str) -> Result<Option<ApiKeyVerification>> {
        Ok(self
            .find_api_key(raw_key)
            .await?
            .filter(|key| is_openai_scope_set(&key.scopes)))
    }

    /// Supports both salted (HMAC-SHA256) and legacy unsalted (SHA-256) keys.
    async fn find_api_key(&self, raw_key: &str) -> Result<Option<ApiKeyVerification>> {
        let rows: Vec<(i64, String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT id, key_hash, scopes, key_salt FROM api_keys WHERE revoked_at IS NULL",
        )
        .fetch_all(&self.pool)
        .await?;

        for (key_id, stored_hash, scopes_json, salt) in rows {
            let candidate = match salt {
                Some(ref s) => hmac_sha256_hex(raw_key, s),
                None => sha256_hex(raw_key),
            };
            if constant_time_eq(candidate.as_bytes(), stored_hash.as_bytes()) {
                let scopes = scopes_json
                    .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
                    .unwrap_or_default();
                return Ok(Some(ApiKeyVerification { key_id, scopes }));
            }
        }
        Ok(None)
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0_u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}
