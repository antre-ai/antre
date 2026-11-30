use super::*;

#[tokio::test]
async fn a_fork_gets_its_own_copy_of_session_images() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    metadata.upsert("main", None).await.unwrap();
    let original = vec![7u8; 4096];
    store
        .save_media("main", "image-1.jpg", &original)
        .await
        .unwrap();
    for message in [
        serde_json::json!({"role": "user", "content": [
            {"type": "text", "text": "look"},
            {"type": "media_image", "filename": "image-1.jpg", "media_type": "image/jpeg"},
            {"type": "media_image", "filename": "missing.jpg", "media_type": "image/jpeg"},
        ]}),
        serde_json::json!({"role": "assistant", "content": "a photo"}),
    ] {
        store.append("main", &message).await.unwrap();
    }
    let svc = LiveSessionService::new(Arc::clone(&store), metadata);

    let result = svc
        .fork(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();

    let fork = result["sessionKey"].as_str().unwrap();
    assert_eq!(
        store.read_media(fork, "image-1.jpg").await.unwrap(),
        original
    );
    assert_eq!(store.read(fork).await.unwrap().len(), 2);
}
