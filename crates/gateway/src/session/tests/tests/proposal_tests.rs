use super::*;

use crate::session::proposals::{Proposal, find_proposal};

fn proposal_call(id: &str, title: &str, brief: &str) -> Value {
    serde_json::json!({
        "role": "tool_result",
        "tool_call_id": id,
        "tool_name": "propose_session",
        "arguments": { "title": title, "brief": brief },
        "success": true,
    })
}

#[test]
fn a_proposal_is_found_by_its_tool_call_id() {
    let history = vec![
        serde_json::json!({ "role": "user", "content": "go" }),
        proposal_call("call-1", " Fix the docs ", "Update docs/src/a.md"),
        serde_json::json!({
            "role": "tool_result",
            "tool_call_id": "call-2",
            "tool_name": "exec",
            "arguments": { "title": "x", "brief": "y" },
            "success": true,
        }),
    ];
    assert_eq!(
        find_proposal(&history, "call-1"),
        Some(Proposal {
            title: "Fix the docs".into(),
            brief: "Update docs/src/a.md".into(),
        })
    );
    assert_eq!(find_proposal(&history, "call-2"), None, "not a proposal");
    assert_eq!(find_proposal(&history, "call-3"), None);
}

#[test]
fn a_failed_or_empty_proposal_is_not_found() {
    let mut failed = proposal_call("call-1", "t", "b");
    failed["success"] = serde_json::json!(false);
    assert_eq!(find_proposal(&[failed], "call-1"), None);
    assert_eq!(
        find_proposal(&[proposal_call("call-1", "t", "  ")], "call-1"),
        None
    );
}

async fn service_with_state() -> (
    LiveSessionService,
    Arc<SqliteSessionMetadata>,
    tempfile::TempDir,
) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let pool = sqlite_pool().await;
    sqlx::raw_sql(include_str!(
        "../../../../../sessions/migrations/20260205120000_session_state.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    let metadata = Arc::new(SqliteSessionMetadata::new(pool.clone()));
    metadata.upsert("main", None).await.unwrap();
    for message in [
        serde_json::json!({ "role": "user", "content": "plan it" }),
        proposal_call("call-1", "Write the docs", "Document the feature"),
    ] {
        store.append("main", &message).await.unwrap();
    }
    let svc = LiveSessionService::new(store, Arc::clone(&metadata))
        .with_state_store(Arc::new(SessionStateStore::new(pool)));
    (svc, metadata, dir)
}

#[tokio::test]
async fn starting_a_proposal_links_a_new_session_once() {
    let (svc, metadata, _dir) = service_with_state().await;

    let started = svc
        .start_proposal(serde_json::json!({ "key": "main", "toolCallId": "call-1" }))
        .await
        .unwrap();
    assert_eq!(started["created"], true);
    assert_eq!(started["brief"], "Document the feature");
    let child = started["sessionKey"].as_str().unwrap().to_string();
    let entry = metadata.get(&child).await.unwrap();
    assert_eq!(entry.label.as_deref(), Some("Write the docs"));
    assert_eq!(entry.parent_session_key.as_deref(), Some("main"));
    assert_eq!(entry.message_count, 0, "the new session starts empty");

    let again = svc
        .start_proposal(serde_json::json!({ "key": "main", "toolCallId": "call-1" }))
        .await
        .unwrap();
    assert_eq!(again["created"], false);
    assert_eq!(again["sessionKey"], child.as_str());

    let listed = svc
        .proposals(serde_json::json!({ "key": "main" }))
        .await
        .unwrap();
    assert_eq!(listed["started"]["call-1"], child.as_str());
}

#[tokio::test]
async fn an_unknown_proposal_cannot_be_started() {
    let (svc, _metadata, _dir) = service_with_state().await;
    assert!(
        svc.start_proposal(serde_json::json!({ "key": "main", "toolCallId": "nope" }))
            .await
            .is_err()
    );
}
