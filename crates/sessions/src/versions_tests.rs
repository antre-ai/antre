#![allow(clippy::unwrap_used, clippy::expect_used)]

use {super::*, serde_json::json};

fn user(text: &str) -> Value {
    json!({ "role": "user", "content": text })
}

fn reply(text: &str) -> Value {
    json!({ "role": "assistant", "content": text })
}

fn texts(history: &[Value]) -> Vec<String> {
    history
        .iter()
        .map(|message| message["content"].as_str().unwrap_or_default().to_string())
        .collect()
}

const KEY: &str = "main";

struct Fixture {
    _dir: tempfile::TempDir,
    history: SessionStore,
    versions: SessionVersionStore,
}

impl Fixture {
    async fn new(messages: &[Value]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let history = SessionStore::new(dir.path().to_path_buf());
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        crate::run_migrations(&pool).await.unwrap();
        let fixture = Self {
            _dir: dir,
            history,
            versions: SessionVersionStore::new(pool),
        };
        fixture.send(messages).await;
        fixture
    }

    async fn send(&self, messages: &[Value]) {
        for message in messages {
            self.history.append(KEY, message).await.unwrap();
        }
    }

    async fn texts(&self) -> Vec<String> {
        texts(&self.history.read(KEY).await.unwrap())
    }

    async fn truncate(&self, keep: usize) -> TruncateOutcome {
        self.versions
            .truncate(&self.history, KEY, keep, &TruncateCheck::default(), false)
            .await
            .unwrap()
    }

    /// Rewind to `anchor` then send `messages`, like an edit followed by a send.
    async fn edit(&self, anchor: usize, messages: &[Value]) {
        self.truncate(anchor).await;
        self.send(messages).await;
    }

    async fn switch(&self, anchor: usize, position: u32) -> Result<usize> {
        self.versions
            .switch(&self.history, KEY, anchor, position, false)
            .await
            .map(|outcome| outcome.count)
    }

    async fn groups(&self) -> Vec<VersionGroup> {
        self.versions.list(&self.history, KEY).await.unwrap()
    }

    async fn anchors(&self) -> Vec<usize> {
        self.groups()
            .await
            .iter()
            .map(|group| group.anchor)
            .collect()
    }
}

#[tokio::test]
async fn an_edit_keeps_the_old_branch_as_a_version() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b"), reply("B")]).await;
    fx.edit(2, &[user("b2"), reply("B2")]).await;

    assert_eq!(fx.texts().await, ["a", "A", "b2", "B2"]);
    assert_eq!(fx.groups().await, vec![VersionGroup {
        anchor: 2,
        positions: vec![1, 2],
        active: 2,
        user_rank_from_end: Some(0),
    }]);

    assert_eq!(fx.switch(2, 1).await.unwrap(), 4);
    assert_eq!(fx.texts().await, ["a", "A", "b", "B"]);
    assert_eq!(fx.groups().await[0].active, 1);

    fx.switch(2, 2).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "A", "b2", "B2"]);
    assert_eq!(fx.groups().await[0].active, 2);
}

#[tokio::test]
async fn a_third_edit_adds_a_third_version() {
    let fx = Fixture::new(&[user("a"), reply("A")]).await;
    fx.edit(0, &[user("a2"), reply("A2")]).await;
    fx.edit(0, &[user("a3"), reply("A3")]).await;

    let group = &fx.groups().await[0];
    assert_eq!(group.positions, vec![1, 2, 3]);
    assert_eq!(group.active, 3);
    fx.switch(0, 2).await.unwrap();
    assert_eq!(fx.texts().await, ["a2", "A2"]);
}

#[tokio::test]
async fn switching_carries_the_versions_further_down_the_branch() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b"), reply("B")]).await;
    // Versions at message 2 inside the first branch.
    fx.edit(2, &[user("b2"), reply("B2")]).await;
    // Then the first message is edited: the whole tree above becomes version 1.
    fx.edit(0, &[user("x"), reply("X")]).await;
    assert_eq!(fx.anchors().await, vec![0]);

    fx.switch(0, 1).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "A", "b2", "B2"]);
    assert_eq!(fx.anchors().await, vec![0, 2]);

    fx.switch(2, 1).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "A", "b", "B"]);
    fx.switch(0, 2).await.unwrap();
    assert_eq!(fx.texts().await, ["x", "X"]);
    fx.switch(0, 1).await.unwrap();
    assert_eq!(
        fx.texts().await,
        ["a", "A", "b", "B"],
        "the inner choice is kept"
    );
}

#[tokio::test]
async fn a_rewind_without_a_new_message_is_dropped_when_switching_away() {
    let fx = Fixture::new(&[user("a"), reply("A")]).await;
    fx.truncate(0).await;
    assert!(fx.texts().await.is_empty());

    fx.switch(0, 1).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "A"]);
    assert!(fx.groups().await.is_empty(), "an empty version is not kept");
}

#[tokio::test]
async fn versions_of_a_rewritten_history_are_dropped() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b"), reply("B")]).await;
    fx.edit(2, &[user("b2")]).await;
    fx.history
        .replace_history(KEY, vec![
            json!({ "role": "user", "content": "summary" }),
            user("b2"),
        ])
        .await
        .unwrap();

    assert!(fx.groups().await.is_empty());
    assert!(fx.switch(2, 1).await.is_err());
}

#[tokio::test]
async fn truncating_at_the_end_changes_nothing() {
    let fx = Fixture::new(&[user("a")]).await;
    assert_eq!(fx.truncate(1).await, TruncateOutcome {
        kept: 1,
        removed: 0,
        branch: None,
    });
    assert!(fx.groups().await.is_empty());
}

#[tokio::test]
async fn a_repeated_truncation_does_not_cut_twice() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b"), reply("B")]).await;
    fx.truncate(2).await;
    assert_eq!(fx.truncate(2).await.removed, 0);
    assert_eq!(fx.texts().await, ["a", "A"]);
    assert_eq!(fx.groups().await[0].positions, vec![1, 2]);
}

#[tokio::test]
async fn rank_counts_the_user_messages_after_the_anchor() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b"), reply("B")]).await;
    fx.edit(0, &[user("a2"), reply("A2"), user("c"), reply("C")])
        .await;
    assert_eq!(fx.groups().await[0].user_rank_from_end, Some(1));
}

#[tokio::test]
async fn truncate_past_the_end_is_refused() {
    let fx = Fixture::new(&[user("a")]).await;
    assert!(
        fx.versions
            .truncate(&fx.history, KEY, 2, &TruncateCheck::default(), false)
            .await
            .is_err()
    );
    assert_eq!(fx.texts().await, ["a"]);
}

#[tokio::test]
async fn clear_forgets_every_version() {
    let fx = Fixture::new(&[user("a"), reply("A")]).await;
    fx.edit(0, &[user("b")]).await;
    fx.versions.clear(KEY).await.unwrap();
    assert!(fx.groups().await.is_empty());
}

fn stamped(role: &str, text: &str, created_at: i64) -> Value {
    json!({ "role": role, "content": text, "created_at": created_at })
}

#[tokio::test]
async fn a_cut_at_a_message_that_is_not_the_chosen_one_is_refused() {
    let fx = Fixture::new(&[
        stamped("user", "a", 1),
        stamped("assistant", "A", 2),
        stamped("user", "b", 3),
        stamped("assistant", "B", 4),
    ])
    .await;
    let check = |created_at, users_after| TruncateCheck {
        created_at: Some(created_at),
        role: Some("user".to_string()),
        users_after: Some(users_after),
    };
    let wrong_time = fx
        .versions
        .truncate(&fx.history, KEY, 2, &check(1, 0), false)
        .await;
    assert!(wrong_time.is_err());
    // What a partial read made look like the last user message.
    let not_the_last = fx
        .versions
        .truncate(&fx.history, KEY, 0, &check(1, 0), false)
        .await;
    assert!(not_the_last.is_err());
    let not_a_user = fx
        .versions
        .truncate(&fx.history, KEY, 1, &check(2, 1), false)
        .await;
    assert!(not_a_user.is_err());
    assert_eq!(fx.texts().await, ["a", "A", "b", "B"]);
    assert!(fx.groups().await.is_empty());

    let outcome = fx
        .versions
        .truncate(&fx.history, KEY, 2, &check(3, 0), false)
        .await
        .unwrap();
    assert_eq!((outcome.kept, outcome.removed), (2, 2));
}

#[tokio::test]
async fn the_digest_names_the_messages_cut_off_and_their_runs() {
    let messages = [
        user("a"),
        json!({ "role": "user", "content": "b", "run_id": "r1" }),
        json!({ "role": "assistant", "content": "B", "run_id": "r1" }),
        json!({ "role": "assistant", "content": "B2", "run_id": "r2" }),
    ];
    let fx = Fixture::new(&messages).await;
    let outcome = fx
        .versions
        .truncate(&fx.history, KEY, 1, &TruncateCheck::default(), true)
        .await
        .unwrap();
    let digest = outcome.branch.unwrap();
    assert_eq!(digest, branch_digest(KEY, 1, &messages[1..]));
    assert_eq!(digest.run_ids, ["r1", "r2"]);
    assert_eq!(digest.len, 3);

    fx.send(&[user("c")]).await;
    let switched = fx
        .versions
        .switch(&fx.history, KEY, 1, 1, true)
        .await
        .unwrap();
    assert_eq!(switched.entered, Some(digest));
    assert_eq!(switched.left, Some(branch_digest(KEY, 1, &[user("c")])));
}

#[tokio::test]
async fn a_message_appended_during_the_cut_is_kept() {
    let fx = Fixture::new(&[user("a"), reply("A"), user("b")]).await;
    let path = fx.history.path_for(KEY);
    let index = full_read_turn(&path).await;
    let (index, end) = on_index(index, path.clone(), |index, _| {
        Ok(index.byte_start(index.len()))
    })
    .await
    .unwrap();
    fx.send(&[reply("late")]).await;
    let keep = index.byte_start(2);
    let (index, appended) = on_index(index, path, move |_, path| {
        rewrite_after(path, keep, end, &[], None)
    })
    .await
    .unwrap();
    drop(index);
    assert_eq!(appended, 1);
    assert_eq!(fx.texts().await, ["a", "A", "late"]);
}

#[tokio::test]
async fn reads_during_a_cut_see_the_whole_history_before_or_after_it() {
    let messages: Vec<Value> = (0..400)
        .flat_map(|turn| {
            let filler = "x".repeat(2_000);
            [
                stamped("user", &format!("q{turn} {filler}"), turn * 2),
                stamped("assistant", &format!("a{turn} {filler}"), turn * 2 + 1),
            ]
        })
        .collect();
    let fx = std::sync::Arc::new(Fixture::new(&messages).await);
    let reader = {
        let fx = std::sync::Arc::clone(&fx);
        tokio::spawn(async move {
            let mut seen = std::collections::BTreeSet::new();
            for _ in 0..20 {
                seen.insert(fx.history.read(KEY).await.unwrap().len());
                tokio::task::yield_now().await;
            }
            seen
        })
    };
    fx.truncate(10).await;
    let seen = reader.await.unwrap();
    assert!(
        seen.iter().all(|len| *len == 800 || *len == 10),
        "a read saw a partial history: {seen:?}"
    );
}

#[tokio::test]
async fn branches_stored_by_the_earlier_format_still_switch() {
    let fx = Fixture::new(&[user("a"), user("b2")]).await;
    let hash = hash_entry(&user("a"));
    let mut tx = fx.versions.pool.begin().await.unwrap();
    let old_branch = json!({
        "messages": [user("b"), reply("B")],
        "nested": [{
            "anchor": 2, "position": 1, "prefix_hash": hash_entry(&user("b")),
            "branch": { "messages": [reply("B0")] }, "created_at": 0
        }, {
            "anchor": 2, "position": 2, "prefix_hash": hash_entry(&user("b")),
            "branch": null, "created_at": 0
        }]
    })
    .to_string();
    rows::insert(&mut tx, KEY, 1, 1, &hash, Some(&old_branch), 0)
        .await
        .unwrap();
    rows::insert(&mut tx, KEY, 1, 2, &hash, None, 0)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    fx.switch(1, 1).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "b", "B"]);
    assert_eq!(fx.anchors().await, vec![1, 2]);
    fx.switch(2, 1).await.unwrap();
    assert_eq!(fx.texts().await, ["a", "b", "B0"]);
}

fn boundary(summary: &str, compacted: u32) -> Value {
    crate::compaction::CompactionBoundary::new(
        vec![user(&format!("[Conversation Summary]\n\n{summary}"))],
        compacted,
        None,
    )
    .to_value()
}

#[tokio::test]
async fn editing_above_a_boundary_drops_it_and_restores_the_full_context() {
    let history = vec![
        user("a"),
        reply("A"),
        boundary("s", 2),
        user("b"),
        reply("B"),
    ];
    let fx = Fixture::new(&history).await;
    fx.edit(0, &[user("a2")]).await;

    let edited = fx.history.read(KEY).await.unwrap();
    assert_eq!(texts(&edited), ["a2"]);
    assert_eq!(
        crate::compaction::model_context(&edited).as_ref(),
        &edited[..]
    );

    fx.switch(0, 1).await.unwrap();
    let restored = fx.history.read(KEY).await.unwrap();
    assert_eq!(restored, history);
    assert_eq!(texts(&crate::compaction::model_context(&restored)), [
        "[Conversation Summary]\n\ns",
        "b",
        "B"
    ]);
}

#[tokio::test]
async fn editing_below_a_boundary_keeps_the_compacted_context() {
    let history = vec![
        user("a"),
        reply("A"),
        boundary("s", 2),
        user("b"),
        reply("B"),
    ];
    let fx = Fixture::new(&history).await;
    fx.edit(3, &[user("b2")]).await;

    let edited = fx.history.read(KEY).await.unwrap();
    assert_eq!(edited[..3], history[..3]);
    assert_eq!(texts(&crate::compaction::model_context(&edited)), [
        "[Conversation Summary]\n\ns",
        "b2"
    ]);
}
