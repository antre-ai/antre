#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    antre_sessions::metadata::SqliteSessionMetadata,
    serde_json::{Value, json},
    tokio::sync::mpsc,
};

use {
    super::*,
    crate::{
        auth::{AuthMode, ResolvedAuth},
        broadcast::broadcast,
        services::GatewayServices,
        state::tests::mock_client,
    },
};

const CONN: &str = "conn-1";

async fn state() -> (
    Arc<GatewayState>,
    Arc<SqliteSessionMetadata>,
    mpsc::Receiver<String>,
) {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_projects::run_migrations(&pool).await.unwrap();
    SqliteSessionMetadata::init(&pool).await.unwrap();
    let metadata = Arc::new(SqliteSessionMetadata::new(pool));
    for key in ["watched", "background"] {
        metadata.upsert(key, None).await.unwrap();
    }
    let services = GatewayServices::noop().with_session_metadata(Arc::clone(&metadata));
    let state = GatewayState::new(
        ResolvedAuth {
            mode: AuthMode::Token,
            token: None,
            password: None,
        },
        services,
    );
    let (client, rx) = mock_client(CONN);
    state.register_client(client).await;
    state
        .client_registry
        .write()
        .await
        .active_sessions
        .insert(CONN.into(), "watched".into());
    (state, metadata, rx)
}

fn rows_sent(rx: &mut mpsc::Receiver<String>) -> Vec<Value> {
    let mut rows = Vec::new();
    while let Ok(frame) = rx.try_recv() {
        let frame: Value = serde_json::from_str(&frame).unwrap();
        if frame["event"] == ROW_EVENT {
            rows.push(frame["payload"].clone());
        }
    }
    rows
}

async fn chat(state: &Arc<GatewayState>, key: &str, payload: Value) {
    let mut payload = payload;
    payload["sessionKey"] = json!(key);
    broadcast(state, "chat", payload, BroadcastOpts::default()).await;
}

#[tokio::test]
async fn replies_nobody_watches_count_until_the_session_is_opened() {
    let (state, metadata, mut rx) = state().await;
    chat(&state, "background", json!({ "state": "thinking" })).await;
    chat(
        &state,
        "background",
        json!({ "state": "final", "text": "one" }),
    )
    .await;
    chat(&state, "background", json!({ "state": "thinking" })).await;
    chat(
        &state,
        "background",
        json!({ "state": "final", "text": "two" }),
    )
    .await;
    // A silent end of turn is no reply to read.
    chat(
        &state,
        "background",
        json!({ "state": "final", "text": "" }),
    )
    .await;

    let sent = rows_sent(&mut rx);
    let last = sent.last().unwrap();
    assert_eq!(last["sessionKey"], "background");
    assert_eq!(last["unreadReplies"], 2);
    assert_eq!(last["activity"]["running"], false);
    assert_eq!(metadata.unread_replies().await.get("background"), Some(&2));
    let listed = rows(&state).await;
    assert_eq!(listed["rows"]["background"]["unreadReplies"], 2);

    // Opening the session resets the count, and says so to every tab.
    metadata.mark_seen("background").await;
    mark_seen(&state, "background").await;
    assert_eq!(rows_sent(&mut rx).last().unwrap()["unreadReplies"], 0);
    assert!(metadata.unread_replies().await.is_empty());
    assert!(rows(&state).await["rows"].get("background").is_none());
}

#[tokio::test]
async fn a_reply_someone_watches_arrive_is_never_unread() {
    let (state, metadata, mut rx) = state().await;
    metadata.touch("watched", 4).await;
    chat(&state, "watched", json!({ "state": "final", "text": "hi" })).await;
    assert_eq!(rows_sent(&mut rx).last().unwrap()["unreadReplies"], 0);
    let entry = metadata.get("watched").await.unwrap();
    assert_eq!(entry.last_seen_message_count, 4, "marked seen");
    assert!(metadata.unread_replies().await.is_empty());
}

#[tokio::test]
async fn the_running_tool_and_a_failure_show_then_clear() {
    let (state, _metadata, mut rx) = state().await;
    chat(
        &state,
        "background",
        json!({
            "state": "tool_call_start",
            "toolName": "exec",
            "arguments": { "command": "cargo test" },
        }),
    )
    .await;
    let row = rows_sent(&mut rx).pop().unwrap();
    assert_eq!(row["activity"]["tool"]["detail"], "cargo test");
    assert_eq!(
        row["activity"]["tool"]["args"],
        json!({ "command": "cargo test" })
    );
    assert_eq!(
        rows(&state).await["rows"]["background"]["activity"]["running"],
        true
    );

    chat(
        &state,
        "background",
        json!({ "state": "error", "error": { "title": "Quota exceeded" } }),
    )
    .await;
    let row = rows_sent(&mut rx).pop().unwrap();
    assert_eq!(row["activity"]["error"], "Quota exceeded");
    assert!(row["activity"]["tool"].is_null());

    // A later successful turn clears it everywhere.
    chat(&state, "background", json!({ "state": "thinking" })).await;
    chat(
        &state,
        "background",
        json!({ "state": "final", "text": "fixed" }),
    )
    .await;
    let row = rows_sent(&mut rx).pop().unwrap();
    assert!(row["activity"]["error"].is_null());
    assert_eq!(
        rows(&state).await["rows"]["background"]["activity"],
        json!({ "running": false, "tool": null, "error": null })
    );
}

#[tokio::test]
async fn deltas_and_other_events_send_no_row() {
    let (state, _metadata, mut rx) = state().await;
    chat(&state, "background", json!({ "state": "thinking" })).await;
    rows_sent(&mut rx);
    chat(
        &state,
        "background",
        json!({ "state": "delta", "text": "a" }),
    )
    .await;
    chat(
        &state,
        "background",
        json!({ "state": "notice", "message": "n" }),
    )
    .await;
    broadcast(
        &state,
        "tick",
        json!({ "sessionKey": "background" }),
        BroadcastOpts::default(),
    )
    .await;
    assert!(rows_sent(&mut rx).is_empty());
}

#[tokio::test]
async fn a_polled_pull_request_goes_out_once() {
    use crate::git_workflow::github::{PrState, PullRequest};
    let (state, _metadata, mut rx) = state().await;
    let pull = PrRow::from_pull(&PullRequest {
        number: 7,
        url: "u".into(),
        title: "t".into(),
        state: PrState::Draft,
        base: "main".into(),
        head_sha: "abc".into(),
        conflicted: false,
    });
    record_pull(&state, "background", pull.clone()).await;
    record_pull(&state, "background", pull).await;
    let sent = rows_sent(&mut rx);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["git"]["pr"]["state"], "draft");
    assert_eq!(
        rows(&state).await["rows"]["background"]["git"]["pr"]["number"],
        7
    );
}

#[test]
fn named_cron_sessions_get_their_next_run() {
    use antre_cron::types::{
        CronJobState, CronPayload, CronSandboxConfig, CronSchedule, CronWakeMode,
    };
    let job = |id: &str, target: SessionTarget, enabled: bool, next: Option<u64>| CronJob {
        id: id.into(),
        name: id.into(),
        enabled,
        delete_after_run: false,
        schedule: CronSchedule::At { at_ms: 1000 },
        payload: CronPayload::SystemEvent { text: "hi".into() },
        session_target: target,
        state: CronJobState {
            next_run_at_ms: next,
            ..CronJobState::default()
        },
        sandbox: CronSandboxConfig::default(),
        wake_mode: CronWakeMode::default(),
        system: false,
        created_at_ms: 1000,
        updated_at_ms: 1000,
    };
    let runs = next_runs(&[
        job(
            "daily",
            SessionTarget::Named("veille".into()),
            true,
            Some(42),
        ),
        job("off", SessionTarget::Named("off".into()), false, Some(1)),
        job("tmp", SessionTarget::Isolated, true, Some(2)),
        job("idle", SessionTarget::Named("idle".into()), true, None),
    ]);
    assert_eq!(runs.len(), 1);
    assert_eq!(runs.get("cron:veille"), Some(&42));
}
