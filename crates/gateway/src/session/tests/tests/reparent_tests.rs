use super::*;

async fn service(keys: &[&str]) -> (LiveSessionService, Arc<SqliteSessionMetadata>) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    for key in keys {
        metadata.upsert(key, None).await.unwrap();
    }
    (
        LiveSessionService::new(store, Arc::clone(&metadata)),
        metadata,
    )
}

#[tokio::test]
async fn patch_nests_and_detaches_a_session() {
    let (svc, metadata) = service(&["a", "b"]).await;

    let nested = svc
        .patch(serde_json::json!({ "key": "b", "parentSessionKey": "a" }))
        .await
        .unwrap();
    assert_eq!(nested["parentSessionKey"], "a");

    let detached = svc
        .patch(serde_json::json!({ "key": "b", "parentSessionKey": null }))
        .await
        .unwrap();
    assert!(detached["parentSessionKey"].is_null());
    assert!(
        metadata
            .get("b")
            .await
            .unwrap()
            .parent_session_key
            .is_none()
    );
}

#[tokio::test]
async fn patch_refuses_a_cycle_without_applying_other_fields() {
    let (svc, metadata) = service(&["a", "b"]).await;
    svc.patch(serde_json::json!({ "key": "b", "parentSessionKey": "a" }))
        .await
        .unwrap();

    let refused = svc
        .patch(serde_json::json!({ "key": "a", "parentSessionKey": "b", "label": "Renamed" }))
        .await;
    assert!(refused.is_err());
    let entry = metadata.get("a").await.unwrap();
    assert!(entry.parent_session_key.is_none());
    assert_ne!(entry.label.as_deref(), Some("Renamed"));
}

#[tokio::test]
async fn patch_refuses_unknown_parents_and_cron_sessions() {
    let (svc, _metadata) = service(&["a", "cron:daily"]).await;
    assert!(
        svc.patch(serde_json::json!({ "key": "a", "parentSessionKey": "ghost" }))
            .await
            .is_err()
    );
    assert!(
        svc.patch(serde_json::json!({ "key": "cron:daily", "parentSessionKey": "a" }))
            .await
            .is_err()
    );
}
