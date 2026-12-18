#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

async fn migrated() -> (sqlx::SqlitePool, SqliteSessionMetadata) {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::query("CREATE TABLE projects (id TEXT PRIMARY KEY)")
        .execute(&pool)
        .await
        .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    crate::run_migrations(&pool).await.unwrap();
    insert_test_account(&pool, "acc_work").await;
    let metadata = SqliteSessionMetadata::new(pool.clone());
    metadata.upsert("main", None).await.unwrap();
    (pool, metadata)
}

async fn account(metadata: &SqliteSessionMetadata) -> Option<String> {
    metadata.get("main").await.unwrap().account_id
}

#[tokio::test]
async fn the_account_stays_with_its_provider() {
    let (_pool, metadata) = migrated().await;
    metadata
        .set_model("main", Some("kimi-code::k3".into()))
        .await;
    metadata
        .set_account_id("main", Some("acc_work"))
        .await
        .unwrap();
    metadata
        .set_model("main", Some("kimi-code::k2".into()))
        .await;
    assert_eq!(account(&metadata).await.as_deref(), Some("acc_work"));
    metadata
        .set_model("main", Some("zai::glm-5.3".into()))
        .await;
    assert_eq!(account(&metadata).await, None);

    metadata
        .set_model_and_account(
            "main",
            Some("kimi-code::k3".into()),
            Some("acc_work".into()),
        )
        .await
        .unwrap();
    let entry = metadata.get("main").await.unwrap();
    assert_eq!(entry.model.as_deref(), Some("kimi-code::k3"));
    assert_eq!(entry.account_id.as_deref(), Some("acc_work"));
}

#[tokio::test]
async fn unknown_accounts_are_refused_and_deleted_ones_leave_automatic() {
    let (pool, metadata) = migrated().await;
    assert!(
        metadata
            .set_account_id("main", Some("acc_nope"))
            .await
            .is_err()
    );
    metadata
        .set_account_id("main", Some("acc_work"))
        .await
        .unwrap();
    sqlx::query("DELETE FROM provider_accounts")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(account(&metadata).await, None);
}

#[test]
fn the_json_index_follows_the_same_rule() {
    let dir = tempfile::tempdir().unwrap();
    let mut metadata = SessionMetadata::load(dir.path().join("meta.json")).unwrap();
    metadata.upsert("main", None);
    metadata.set_model("main", Some("kimi-code::k3".into()));
    metadata.set_account_id("main", Some("acc_work".into()));
    metadata.set_model("main", Some("kimi-code::k2".into()));
    assert!(metadata.get("main").unwrap().account_id.is_some());
    metadata.set_model("main", Some("zai::glm-5.3".into()));
    assert!(metadata.get("main").unwrap().account_id.is_none());
}
