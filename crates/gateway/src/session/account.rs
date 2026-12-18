//! The provider account of a session: checked when it is chosen, named again
//! once it was deleted.

use {
    antre_common::model_provider::leaves_provider, antre_service_traits::ServiceError,
    antre_sessions::metadata::SessionEntry,
};

use {super::LiveSessionService, crate::account_choice};

impl LiveSessionService {
    /// The name of the account `entry` was on, when it was deleted.
    pub(super) async fn account_removed_label(&self, entry: &SessionEntry) -> Option<String> {
        let providers = self.providers.as_ref()?;
        account_choice::removed_label(
            providers,
            entry.model.as_deref(),
            entry.account_id.as_deref(),
        )
        .await
    }

    /// The model and account to save for a patch, or `None` when it changes
    /// neither. A model of another provider puts the session on Automatic
    /// unless the patch also names an account.
    pub(super) async fn model_choice(
        &self,
        entry: &SessionEntry,
        model: Option<&str>,
        account: Option<&Option<String>>,
    ) -> Result<Option<(Option<String>, Option<String>)>, ServiceError> {
        let next = model.or(entry.model.as_deref());
        let moved = leaves_provider(entry.model.as_deref(), next);
        let Some(account) = account else {
            return Ok(model.map(|model| {
                (
                    Some(model.to_string()),
                    entry.account_id.clone().filter(|_| !moved),
                )
            }));
        };
        let account = account.as_deref().filter(|account| !account.is_empty());
        // The agent's model and account apply as long as the session has
        // neither, so an explicit Automatic has to keep the model.
        let preset = next
            .is_none()
            .then(|| antre_chat::preset_model(entry))
            .flatten()
            .filter(|preset| preset.account.is_some());
        let model = next
            .map(str::to_string)
            .or_else(|| preset.and_then(|preset| preset.model));
        let unchanged = !moved && entry.account_id.as_deref() == account;
        let account_id = match &self.providers {
            Some(providers) if !unchanged => {
                account_choice::id_to_store(providers, model.as_deref(), account)
                    .await
                    .map_err(ServiceError::message)?
            },
            _ => account.map(str::to_string),
        };
        Ok(Some((model, account_id)))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::Arc;

    use {
        antre_service_traits::SessionService,
        antre_sessions::{metadata::SqliteSessionMetadata, store::SessionStore},
        serde_json::{Value, json},
    };

    use crate::{
        account_choice::test_support::{MODEL, OTHER_MODEL, registry},
        session::LiveSessionService,
    };

    async fn service() -> (tempfile::TempDir, LiveSessionService) {
        let dir = tempfile::tempdir().unwrap();
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_projects::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        for sql in [
            "INSERT INTO providers (id, kind, origin, created_at, updated_at) \
             VALUES ('deepseek', 'builtin', 'builtin', 0, 0)",
            "INSERT INTO provider_accounts (id, provider_id, slug, credential, origin, position, \
             created_at, updated_at) VALUES \
             ('acc_work', 'deepseek', 'work', 'api_key', 'ui', 0, 0, 0), \
             ('acc_old', 'deepseek', 'old', 'api_key', 'ui', 1, 0, 0)",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        let metadata = Arc::new(SqliteSessionMetadata::new(pool));
        metadata.upsert("main", None).await.unwrap();
        let store = Arc::new(SessionStore::new(dir.path().join("sessions")));
        let service = LiveSessionService::new(store, metadata).with_providers(registry());
        (dir, service)
    }

    async fn patched(service: &LiveSessionService, mut fields: Value) -> Value {
        fields["key"] = json!("main");
        service.patch(fields).await.unwrap()
    }

    #[tokio::test]
    async fn the_account_is_saved_by_id_and_cleared_with_its_provider() {
        let (_dir, service) = service().await;
        let entry = patched(&service, json!({ "model": MODEL, "accountId": "work" })).await;
        assert_eq!(entry["accountId"], "acc_work");
        let entry = patched(&service, json!({ "label": "Renamed" })).await;
        assert_eq!(entry["accountId"], "acc_work");
        let entry = patched(
            &service,
            json!({ "model": format!("{MODEL}@reasoning-high") }),
        )
        .await;
        assert_eq!(entry["accountId"], "acc_work");
        let entry = patched(&service, json!({ "model": OTHER_MODEL })).await;
        assert_eq!(entry["accountId"], Value::Null);
    }

    #[tokio::test]
    async fn null_and_empty_are_automatic() {
        let (_dir, service) = service().await;
        for automatic in [json!(null), json!("")] {
            patched(&service, json!({ "model": MODEL, "accountId": "acc_work" })).await;
            let entry = patched(&service, json!({ "accountId": automatic })).await;
            assert_eq!(entry["accountId"], Value::Null);
            assert_eq!(entry["model"], MODEL);
        }
    }

    #[tokio::test]
    async fn an_unknown_account_changes_nothing() {
        let (_dir, service) = service().await;
        let error = service
            .patch(json!({ "key": "main", "label": "No", "model": MODEL, "accountId": "nope" }))
            .await
            .unwrap_err();
        assert!(
            error.to_string().contains("unknown account 'nope'"),
            "{error}"
        );
        let entry = patched(&service, json!({})).await;
        assert_eq!(entry["model"], Value::Null);
        assert_ne!(entry["label"], "No");
    }

    #[tokio::test]
    async fn a_deleted_account_is_named_and_a_fork_keeps_it() {
        let (_dir, service) = service().await;
        patched(&service, json!({ "model": MODEL, "accountId": "acc_work" })).await;
        service
            .metadata
            .set_account_id("main", Some("acc_old"))
            .await
            .unwrap();
        let entry = patched(&service, json!({ "accountId": "acc_old" })).await;
        assert_eq!(entry["accountId"], "acc_old");
        assert_eq!(entry["accountRemovedLabel"], "Old");
        let list = service.list().await.unwrap();
        assert_eq!(list[0]["accountRemovedLabel"], "Old");

        service
            .store
            .append("main", &json!({ "role": "user", "content": "hi" }))
            .await
            .unwrap();
        let fork = service.fork(json!({ "key": "main" })).await.unwrap();
        let key = fork["sessionKey"].as_str().unwrap();
        let entry = service.metadata.get(key).await.unwrap();
        assert_eq!(entry.account_id.as_deref(), Some("acc_old"));
    }
}
