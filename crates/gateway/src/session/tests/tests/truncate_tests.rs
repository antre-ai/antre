use super::*;

async fn seeded_service() -> (LiveSessionService, Arc<SessionStore>, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    metadata.upsert("main", None).await.unwrap();
    for (role, content) in [
        ("user", "one"),
        ("assistant", "first reply"),
        ("user", "two"),
        ("assistant", "second reply"),
    ] {
        store
            .append(
                "main",
                &serde_json::json!({ "role": role, "content": content }),
            )
            .await
            .unwrap();
    }
    let svc = LiveSessionService::new(Arc::clone(&store), metadata);
    (svc, store, dir)
}

#[tokio::test]
async fn truncate_keeps_the_first_messages() {
    let (svc, store, _dir) = seeded_service().await;
    let result = svc
        .truncate(serde_json::json!({ "key": "main", "keep": 2 }))
        .await
        .unwrap();
    assert_eq!(result["messageCount"], 2);
    assert_eq!(result["removed"], 2);
    let messages = store.read("main").await.unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[1]["content"], "first reply");
}

#[tokio::test]
async fn truncate_to_current_length_is_a_no_op() {
    let (svc, store, _dir) = seeded_service().await;
    let result = svc
        .truncate(serde_json::json!({ "key": "main", "keep": 4 }))
        .await
        .unwrap();
    assert_eq!(result["removed"], 0);
    assert_eq!(store.read("main").await.unwrap().len(), 4);
}

#[tokio::test]
async fn truncate_rejects_keep_beyond_history_and_missing_params() {
    let (svc, store, _dir) = seeded_service().await;
    assert!(
        svc.truncate(serde_json::json!({ "key": "main", "keep": 9 }))
            .await
            .is_err()
    );
    assert!(
        svc.truncate(serde_json::json!({ "key": "main" }))
            .await
            .is_err()
    );
    assert_eq!(store.read("main").await.unwrap().len(), 4);
}

#[tokio::test]
async fn rewind_points_group_runs_under_their_user_message() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    for message in [
        serde_json::json!({"role": "user", "content": "one", "run_id": "r1", "created_at": 10}),
        serde_json::json!({"role": "assistant", "content": "", "run_id": "r1"}),
        serde_json::json!({"role": "tool_result", "run_id": "r1"}),
        serde_json::json!({"role": "assistant", "content": "done", "run_id": "r1"}),
        serde_json::json!({"role": "notice", "content": "compacted"}),
        serde_json::json!({"role": "user", "content": [
            {"type": "text", "text": "look"},
            {"type": "image_url", "image_url": {"url": "data:"}}
        ]}),
        serde_json::json!({"role": "assistant", "content": "a cat", "run_id": "r2"}),
    ] {
        store.append("main", &message).await.unwrap();
    }
    let svc = LiveSessionService::new(Arc::clone(&store), metadata);
    let result = svc
        .rewind_points(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    assert_eq!(result["messageCount"], 7);
    assert_eq!(
        result["points"],
        serde_json::json!([
            {
                "index": 0, "text": "one", "hasAttachments": false, "runIds": ["r1"],
                "filesChanged": false, "createdAt": 10, "usersAfter": 1
            },
            {
                "index": 5, "text": "look", "hasAttachments": true, "runIds": ["r2"],
                "filesChanged": false, "usersAfter": 0
            },
        ])
    );
}

#[tokio::test]
async fn truncate_refuses_a_message_that_is_not_the_one_chosen() {
    let (svc, store, _dir) = seeded_service().await;
    // A regeneration chose message 0 as the last user message (a partial
    // view of the history), but message 2 follows it.
    let refused = svc
        .truncate(serde_json::json!({
            "key": "main", "keep": 0, "expect": { "role": "user", "usersAfter": 0 }
        }))
        .await;
    assert!(refused.is_err());
    assert_eq!(store.read("main").await.unwrap().len(), 4);

    let result = svc
        .truncate(serde_json::json!({
            "key": "main", "keep": 2, "expect": { "role": "user", "usersAfter": 0 }
        }))
        .await
        .unwrap();
    assert_eq!(result["messageCount"], 2);
    // The same request again (a retry) cuts nothing more.
    let again = svc
        .truncate(serde_json::json!({
            "key": "main", "keep": 2, "expect": { "role": "user", "usersAfter": 0 }
        }))
        .await
        .unwrap();
    assert_eq!(again["removed"], 0);
    assert_eq!(store.read("main").await.unwrap().len(), 2);
    assert!(
        svc.truncate(
            serde_json::json!({ "key": "main", "keep": 1, "expect": { "usersAfter": "x" } })
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn rewind_points_rpc_lists_user_turns() {
    let (svc, _store, _dir) = seeded_service().await;
    let result = svc
        .rewind_points(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    assert_eq!(result["messageCount"], 4);
    let points = result["points"].as_array().unwrap();
    assert_eq!(points.len(), 2);
    assert_eq!(points[1]["index"], 2);
    assert_eq!(points[1]["text"], "two");
}

#[tokio::test]
async fn an_edit_keeps_the_old_branch_as_a_version() {
    let (svc, store, _dir) = seeded_service().await;
    svc.truncate(serde_json::json!({ "key": "main", "keep": 2 }))
        .await
        .unwrap();
    for (role, content) in [("user", "two, edited"), ("assistant", "new reply")] {
        store
            .append(
                "main",
                &serde_json::json!({ "role": role, "content": content }),
            )
            .await
            .unwrap();
    }

    let listed = svc
        .versions(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    let group = &listed["groups"][0];
    assert_eq!(group["anchor"], 2);
    assert_eq!(group["positions"], serde_json::json!([1, 2]));
    assert_eq!(group["active"], 2);
    assert_eq!(group["userRankFromEnd"], 0);

    let switched = svc
        .switch_version(serde_json::json!({ "key": "main", "anchor": 2, "position": 1 }))
        .await
        .unwrap();
    assert_eq!(switched["messageCount"], 4);
    let messages = store.read("main").await.unwrap();
    assert_eq!(messages[2]["content"], "two");
    assert_eq!(messages[3]["content"], "second reply");

    assert!(
        svc.switch_version(serde_json::json!({ "key": "main", "anchor": 2, "position": 9 }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn reset_forgets_the_versions() {
    let (svc, store, _dir) = seeded_service().await;
    svc.truncate(serde_json::json!({ "key": "main", "keep": 0 }))
        .await
        .unwrap();
    store
        .append(
            "main",
            &serde_json::json!({ "role": "user", "content": "again" }),
        )
        .await
        .unwrap();
    svc.reset(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    store
        .append(
            "main",
            &serde_json::json!({ "role": "user", "content": "fresh" }),
        )
        .await
        .unwrap();
    let listed = svc
        .versions(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    assert_eq!(listed["groups"], serde_json::json!([]));
}

/// The agent writes `content` to `file` in run `run_id`, as the
/// auto-checkpoint hook records it.
async fn agent_writes(data: &std::path::Path, run_id: &str, file: &std::path::Path, content: &str) {
    let manager = antre_tools::checkpoints::CheckpointManager::new(data.to_path_buf());
    let record = manager.checkpoint_path(file, "before write").await.unwrap();
    std::fs::write(file, content).unwrap();
    manager
        .append_turn(&antre_tools::checkpoints::TurnRecord {
            run_id: run_id.into(),
            session_key: "main".into(),
            created_at: time::OffsetDateTime::now_utc().unix_timestamp(),
            checkpoint_ids: vec![record.id],
            source_paths: vec![file.display().to_string()],
        })
        .unwrap();
}

async fn append_turn(store: &SessionStore, run_id: &str, text: &str) {
    for role in ["user", "assistant"] {
        store
            .append(
                "main",
                &serde_json::json!({ "role": role, "content": text, "run_id": run_id }),
            )
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn versions_carry_their_files() {
    let dir = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let metadata = Arc::new(SqliteSessionMetadata::new(sqlite_pool().await));
    metadata.upsert("main", None).await.unwrap();
    let svc = LiveSessionService::new(Arc::clone(&store), metadata).with_code_states(data.path());
    let file = data.path().join("work.txt");
    std::fs::write(&file, "original").unwrap();

    append_turn(&store, "r1", "make it v1").await;
    agent_writes(data.path(), "r1", &file, "v1").await;

    // Edit the message, undoing its file changes.
    let edited = svc
        .truncate(serde_json::json!({ "key": "main", "keep": 0, "files": "restore" }))
        .await
        .unwrap();
    assert_eq!(edited["files"]["restored"], 1);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "original");

    append_turn(&store, "r2", "make it v2").await;
    agent_writes(data.path(), "r2", &file, "v2").await;

    let back = svc
        .switch_version(serde_json::json!({
            "key": "main", "anchor": 0, "position": 1, "files": "restore"
        }))
        .await
        .unwrap();
    assert_eq!(back["files"]["missingSnapshot"], false);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "v1");

    let forward = svc
        .switch_version(serde_json::json!({
            "key": "main", "anchor": 0, "position": 2, "files": "restore"
        }))
        .await
        .unwrap();
    assert_eq!(forward["files"]["missingSnapshot"], false);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "v2");

    // Without `files`, a switch leaves them alone.
    svc.switch_version(serde_json::json!({ "key": "main", "anchor": 0, "position": 1 }))
        .await
        .unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "v2");

    assert!(
        svc.truncate(serde_json::json!({ "key": "main", "keep": 0, "files": "both" }))
            .await
            .is_err()
    );
}
