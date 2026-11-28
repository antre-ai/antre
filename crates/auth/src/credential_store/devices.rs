use crate::{
    Result,
    credential_store::{
        CredentialStore, DeviceKind, DeviceLabel, SessionEntry, util::generate_token,
    },
};

/// Public session ids are 16 hex characters, like the migration backfills.
fn generate_session_id() -> String {
    let bytes: [u8; 8] = rand::random();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

impl CredentialStore {
    /// Create a session token (30-day expiry), named after `device` when the
    /// session belongs to a paired device.
    ///
    /// Enforces [`Self::MAX_SESSIONS`]: unnamed sessions are evicted first,
    /// then the oldest.
    pub async fn create_device_session(&self, device: Option<&DeviceLabel>) -> Result<String> {
        sqlx::query("DELETE FROM auth_sessions WHERE expires_at <= datetime('now')")
            .execute(&self.pool)
            .await?;

        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM auth_sessions")
            .fetch_one(&self.pool)
            .await?;
        if count.0 >= Self::MAX_SESSIONS {
            let to_delete = count.0 - Self::MAX_SESSIONS + 1;
            sqlx::query(
                "DELETE FROM auth_sessions WHERE token IN (
                    SELECT token FROM auth_sessions
                    ORDER BY (device_name IS NOT NULL) ASC, created_at ASC
                    LIMIT ?
                )",
            )
            .bind(to_delete)
            .execute(&self.pool)
            .await?;
        }

        let token = generate_token();
        sqlx::query(
            "INSERT INTO auth_sessions (token, id, device_name, device_kind, expires_at)
             VALUES (?, ?, ?, ?, datetime('now', '+30 days'))",
        )
        .bind(&token)
        .bind(generate_session_id())
        .bind(device.map(|device| device.name.as_str()))
        .bind(device.map(|device| device.kind.as_str()))
        .execute(&self.pool)
        .await?;
        Ok(token)
    }

    /// Active sessions, newest first.
    pub async fn list_sessions(&self) -> Result<Vec<SessionEntry>> {
        let rows: Vec<(
            Option<String>,
            Option<String>,
            Option<String>,
            String,
            Option<String>,
            String,
        )> = sqlx::query_as(
            "SELECT id, device_name, device_kind, created_at, last_seen_at, expires_at
             FROM auth_sessions
             WHERE expires_at > datetime('now') AND id IS NOT NULL
             ORDER BY created_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(
                |(id, device_name, device_kind, created_at, last_seen_at, expires_at)| {
                    Some(SessionEntry {
                        id: id?,
                        device_name,
                        device_kind: device_kind.as_deref().and_then(DeviceKind::parse),
                        created_at,
                        last_seen_at,
                        expires_at,
                    })
                },
            )
            .collect())
    }

    /// The public id of the session `token` opens, if it is still valid.
    pub async fn session_id(&self, token: &str) -> Result<Option<String>> {
        let row: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT id FROM auth_sessions WHERE token = ? AND expires_at > datetime('now')",
        )
        .bind(token)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.and_then(|(id,)| id))
    }

    /// Record that `token` was used. Writes at most every five minutes per
    /// session, so busy clients do not turn every request into a write.
    pub async fn touch_session(&self, token: &str) -> Result<()> {
        sqlx::query(
            "UPDATE auth_sessions SET last_seen_at = datetime('now')
             WHERE token = ?
               AND (last_seen_at IS NULL OR last_seen_at <= datetime('now', '-5 minutes'))",
        )
        .bind(token)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Delete the session with public id `id`. False when there was none.
    pub async fn revoke_session(&self, id: &str) -> Result<bool> {
        let result = sqlx::query("DELETE FROM auth_sessions WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, sqlx::SqlitePool};

    async fn store() -> CredentialStore {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        CredentialStore::new(pool).await.unwrap()
    }

    fn phone() -> DeviceLabel {
        DeviceLabel::new("Pixel", DeviceKind::Mobile).unwrap()
    }

    #[tokio::test]
    async fn a_device_session_is_listed_with_its_name() {
        let store = store().await;
        let token = store.create_device_session(Some(&phone())).await.unwrap();
        assert!(store.validate_session(&token).await.unwrap());

        let sessions = store.list_sessions().await.unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].device_name.as_deref(), Some("Pixel"));
        assert_eq!(sessions[0].device_kind, Some(DeviceKind::Mobile));
        assert_eq!(sessions[0].id.len(), 16);
        assert_eq!(
            store.session_id(&token).await.unwrap().as_deref(),
            Some(sessions[0].id.as_str())
        );
    }

    #[tokio::test]
    async fn revoking_a_session_signs_it_out() {
        let store = store().await;
        let token = store.create_device_session(Some(&phone())).await.unwrap();
        let other = store.create_session().await.unwrap();
        let id = store.session_id(&token).await.unwrap().unwrap();

        assert!(store.revoke_session(&id).await.unwrap());
        assert!(!store.validate_session(&token).await.unwrap());
        assert!(store.validate_session(&other).await.unwrap());
        assert!(!store.revoke_session(&id).await.unwrap());
    }

    #[tokio::test]
    async fn touching_records_last_seen_once() {
        let store = store().await;
        let token = store.create_session().await.unwrap();
        assert!(
            store.list_sessions().await.unwrap()[0]
                .last_seen_at
                .is_none()
        );
        store.touch_session(&token).await.unwrap();
        let first = store.list_sessions().await.unwrap()[0].last_seen_at.clone();
        assert!(first.is_some());
        store.touch_session(&token).await.unwrap();
        assert_eq!(store.list_sessions().await.unwrap()[0].last_seen_at, first);
    }

    #[tokio::test]
    async fn the_cap_evicts_unnamed_sessions_before_devices() {
        let store = store().await;
        let device = store.create_device_session(Some(&phone())).await.unwrap();
        for _ in 0..CredentialStore::MAX_SESSIONS + 5 {
            store.create_session().await.unwrap();
        }
        assert!(store.validate_session(&device).await.unwrap());
        assert_eq!(
            store.list_sessions().await.unwrap().len() as i64,
            CredentialStore::MAX_SESSIONS
        );
    }

    #[tokio::test]
    async fn unknown_tokens_have_no_session_id() {
        let store = store().await;
        assert!(store.session_id("nope").await.unwrap().is_none());
    }

    #[test]
    fn device_names_are_cleaned_up() {
        let label = DeviceLabel::new("  Work\u{7}laptop \n", DeviceKind::Desktop).unwrap();
        assert_eq!(label.name, "Worklaptop");
        assert!(DeviceLabel::new(" \t\n", DeviceKind::Desktop).is_none());
        let long = "x".repeat(200);
        assert_eq!(
            DeviceLabel::new(&long, DeviceKind::Browser)
                .unwrap()
                .name
                .chars()
                .count(),
            DeviceLabel::MAX_NAME_CHARS
        );
    }

    #[test]
    fn device_kinds_round_trip() {
        for kind in [DeviceKind::Desktop, DeviceKind::Mobile, DeviceKind::Browser] {
            assert_eq!(DeviceKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(DeviceKind::parse("toaster"), None);
    }
}
