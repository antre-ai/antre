#![allow(clippy::unwrap_used, clippy::expect_used)]

use {super::*, serde_json::json};

fn user(text: &str) -> Value {
    json!({ "role": "user", "content": text })
}

fn reply(text: &str) -> Value {
    json!({ "role": "assistant", "content": text })
}

fn texts(history: &[Value]) -> Vec<&str> {
    history
        .iter()
        .map(|message| message["content"].as_str().unwrap_or_default())
        .collect()
}

/// Rewind to `anchor` then append `messages`, like an edit followed by a send.
fn edit(
    rows: Vec<VersionRow>,
    history: &[Value],
    anchor: usize,
    messages: &[Value],
) -> (Vec<VersionRow>, Vec<Value>) {
    let rows = stash(rows, history, anchor, 0);
    let mut next = history[..anchor].to_vec();
    next.extend_from_slice(messages);
    (rows, next)
}

#[test]
fn an_edit_keeps_the_old_branch_as_a_version() {
    let history = vec![user("a"), reply("A"), user("b"), reply("B")];
    let (rows, history) = edit(Vec::new(), &history, 2, &[user("b2"), reply("B2")]);

    assert_eq!(texts(&history), ["a", "A", "b2", "B2"]);
    assert_eq!(groups(&rows, &history), vec![VersionGroup {
        anchor: 2,
        positions: vec![1, 2],
        active: 2,
        user_rank_from_end: Some(0),
    }]);

    let (rows, history) = switch(rows, &history, 2, 1).unwrap();
    assert_eq!(texts(&history), ["a", "A", "b", "B"]);
    assert_eq!(groups(&rows, &history)[0].active, 1);

    let (rows, history) = switch(rows, &history, 2, 2).unwrap();
    assert_eq!(texts(&history), ["a", "A", "b2", "B2"]);
    assert_eq!(groups(&rows, &history)[0].active, 2);
}

#[test]
fn a_third_edit_adds_a_third_version() {
    let history = vec![user("a"), reply("A")];
    let (rows, history) = edit(Vec::new(), &history, 0, &[user("a2"), reply("A2")]);
    let (rows, history) = edit(rows, &history, 0, &[user("a3"), reply("A3")]);

    let group = &groups(&rows, &history)[0];
    assert_eq!(group.positions, vec![1, 2, 3]);
    assert_eq!(group.active, 3);
    let (_, history) = switch(rows, &history, 0, 2).unwrap();
    assert_eq!(texts(&history), ["a2", "A2"]);
}

#[test]
fn switching_carries_the_versions_further_down_the_branch() {
    let history = vec![user("a"), reply("A"), user("b"), reply("B")];
    // Versions at message 2 inside the first branch.
    let (rows, history) = edit(Vec::new(), &history, 2, &[user("b2"), reply("B2")]);
    // Then the first message is edited: the whole tree above becomes version 1.
    let (rows, history) = edit(rows, &history, 0, &[user("x"), reply("X")]);
    assert_eq!(
        groups(&rows, &history)
            .iter()
            .map(|group| group.anchor)
            .collect::<Vec<_>>(),
        vec![0]
    );

    let (rows, history) = switch(rows, &history, 0, 1).unwrap();
    assert_eq!(texts(&history), ["a", "A", "b2", "B2"]);
    let anchors: Vec<_> = groups(&rows, &history)
        .iter()
        .map(|group| group.anchor)
        .collect();
    assert_eq!(anchors, vec![0, 2]);

    let (rows, history) = switch(rows, &history, 2, 1).unwrap();
    assert_eq!(texts(&history), ["a", "A", "b", "B"]);
    let (rows, history) = switch(rows, &history, 0, 2).unwrap();
    assert_eq!(texts(&history), ["x", "X"]);
    let (_, history) = switch(rows, &history, 0, 1).unwrap();
    assert_eq!(
        texts(&history),
        ["a", "A", "b", "B"],
        "the inner choice is kept"
    );
}

#[test]
fn a_rewind_without_a_new_message_is_dropped_when_switching_away() {
    let history = vec![user("a"), reply("A")];
    let rows = stash(Vec::new(), &history, 0, 0);
    let history: Vec<Value> = Vec::new();
    assert!(
        groups(&rows, &history).is_empty()
            || groups(&rows, &history)[0].user_rank_from_end.is_none()
    );

    let (rows, history) = switch(rows, &history, 0, 1).unwrap();
    assert_eq!(texts(&history), ["a", "A"]);
    assert!(rows.is_empty(), "an empty version is not kept");
}

#[test]
fn versions_of_a_rewritten_history_are_dropped() {
    let history = vec![user("a"), reply("A"), user("b"), reply("B")];
    let (rows, _) = edit(Vec::new(), &history, 2, &[user("b2")]);
    let compacted = vec![json!({ "role": "user", "content": "summary" }), user("b2")];

    assert!(groups(&without_stale(rows.clone(), &compacted), &compacted).is_empty());
    assert!(switch(rows, &compacted, 2, 1).is_err());
}

#[test]
fn stash_at_the_end_changes_nothing() {
    let history = vec![user("a")];
    assert!(stash(Vec::new(), &history, 1, 0).is_empty());
}

#[test]
fn rank_counts_the_user_messages_after_the_anchor() {
    let history = vec![user("a"), reply("A"), user("b"), reply("B")];
    let (rows, history) = edit(Vec::new(), &history, 0, &[
        user("a2"),
        reply("A2"),
        user("c"),
        reply("C"),
    ]);
    assert_eq!(groups(&rows, &history)[0].user_rank_from_end, Some(1));
}

async fn stores() -> (tempfile::TempDir, SessionStore, SessionVersionStore) {
    let dir = tempfile::tempdir().unwrap();
    let history = SessionStore::new(dir.path().to_path_buf());
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    crate::run_migrations(&pool).await.unwrap();
    (dir, history, SessionVersionStore::new(pool))
}

#[tokio::test]
async fn truncate_and_switch_persist_across_the_file_and_the_database() {
    let (_dir, history, versions) = stores().await;
    for message in [user("a"), reply("A"), user("b"), reply("B")] {
        history.append("main", &message).await.unwrap();
    }

    assert_eq!(
        versions.truncate(&history, "main", 2).await.unwrap(),
        (2, 2)
    );
    history.append("main", &user("b2")).await.unwrap();
    history.append("main", &reply("B2")).await.unwrap();
    let listed = versions.list(&history, "main").await.unwrap();
    assert_eq!(listed[0].positions, vec![1, 2]);
    assert_eq!(listed[0].active, 2);

    assert_eq!(versions.switch(&history, "main", 2, 1).await.unwrap(), 4);
    assert_eq!(texts(&history.read("main").await.unwrap()), [
        "a", "A", "b", "B"
    ]);
    assert_eq!(versions.list(&history, "main").await.unwrap()[0].active, 1);

    versions.clear("main").await.unwrap();
    assert!(versions.list(&history, "main").await.unwrap().is_empty());
}

#[tokio::test]
async fn truncate_past_the_end_is_refused() {
    let (_dir, history, versions) = stores().await;
    history.append("main", &user("a")).await.unwrap();
    assert!(versions.truncate(&history, "main", 2).await.is_err());
    assert_eq!(
        versions.truncate(&history, "main", 1).await.unwrap(),
        (1, 0)
    );
    assert!(versions.list(&history, "main").await.unwrap().is_empty());
}

fn boundary(summary: &str, compacted: u32) -> Value {
    crate::compaction::CompactionBoundary::new(
        vec![user(&format!("[Conversation Summary]\n\n{summary}"))],
        compacted,
        None,
    )
    .to_value()
}

#[test]
fn editing_above_a_boundary_drops_it_and_restores_the_full_context() {
    let history = vec![
        user("a"),
        reply("A"),
        boundary("s", 2),
        user("b"),
        reply("B"),
    ];
    let (rows, edited) = edit(Vec::new(), &history, 0, &[user("a2")]);

    assert_eq!(texts(&edited), ["a2"]);
    assert_eq!(
        crate::compaction::model_context(&edited).as_ref(),
        &edited[..]
    );

    let (_, restored) = switch(rows, &edited, 0, 1).unwrap();
    assert_eq!(restored, history);
    assert_eq!(texts(&crate::compaction::model_context(&restored)), [
        "[Conversation Summary]\n\ns",
        "b",
        "B"
    ]);
}

#[test]
fn editing_below_a_boundary_keeps_the_compacted_context() {
    let history = vec![
        user("a"),
        reply("A"),
        boundary("s", 2),
        user("b"),
        reply("B"),
    ];
    let (_, edited) = edit(Vec::new(), &history, 3, &[user("b2")]);

    assert_eq!(edited[..3], history[..3]);
    assert_eq!(texts(&crate::compaction::model_context(&edited)), [
        "[Conversation Summary]\n\ns",
        "b2"
    ]);
}
