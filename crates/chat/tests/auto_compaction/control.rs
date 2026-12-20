//! Sizes per model, and the compaction of conversations nobody uses.

use {super::*, antre_chat::IdleSessions};

const HOUR: u64 = 60 * 60 * 1_000;
const IDLE: &str = "idle_minutes = 60";

impl Fixture {
    /// A conversation of `cached` tokens, with the time it was last used.
    async fn left_with(&self, cached: u64) -> u64 {
        self.metadata
            .upsert(SESSION, None)
            .await
            .expect("session stored");
        self.seed_history(3_000, cached).await;
        self.metadata.touch(SESSION, 24).await;
        self.metadata.mark_seen(SESSION).await;
        self.metadata.get(SESSION).await.unwrap().updated_at
    }

    async fn check(&self, sessions: &mut IdleSessions, now: u64) -> usize {
        self.service.compact_idle_sessions(sessions, now).await
    }
}

#[tokio::test]
async fn a_size_saved_for_the_model_moves_its_trigger_only() {
    let sizes = |model: &str| format!("[chat.compaction.max_context_tokens_by_model]\n{model}");
    let fixture = Fixture::new(1_000_000, &sizes("compaction = 100000")).await;
    fixture.seed_history(3_000, 120_000).await;
    let context = fixture
        .service
        .context(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    let usage = &context["tokenUsage"];
    assert_eq!(usage["contextWindow"], 1_000_000);
    assert_eq!(usage["compactThreshold"], 100_000);
    assert_eq!(
        usage["autoCompactWindow"],
        json!({"model": "compaction", "tokens": 100_000, "source": "model"})
    );
    fixture.send(json!({})).await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);

    drop(fixture);
    let fixture = Fixture::new(1_000_000, &sizes("summary = 100000")).await;
    fixture.seed_history(3_000, 120_000).await;
    fixture.send(json!({})).await;
    assert!(fixture.runtime.auto_compact_phases().await.is_empty());
}

#[tokio::test]
async fn idle_conversations_are_left_alone_by_default() {
    let fixture = Fixture::new(1_000_000, "").await;
    let used = fixture.left_with(250_000).await;
    let mut sessions = IdleSessions::new(0);
    assert_eq!(fixture.check(&mut sessions, used + 48 * HOUR).await, 0);
    assert_eq!(fixture.context_messages().await, 24);
}

#[tokio::test]
async fn a_large_idle_conversation_is_compacted_once() {
    let fixture = Fixture::new(1_000_000, IDLE).await;
    let used = fixture.left_with(250_000).await;
    let mut sessions = IdleSessions::new(0);
    assert_eq!(fixture.check(&mut sessions, used + HOUR - 1).await, 0);
    assert_eq!(fixture.check(&mut sessions, used + HOUR).await, 1);
    assert!(fixture.context_messages().await < 24);
    let stored = fixture.stored_messages().await;
    assert_eq!(fixture.check(&mut sessions, used + 2 * HOUR).await, 0);
    assert_eq!(fixture.stored_messages().await, stored);
    // It keeps its place in the list, and has nothing new to read.
    let entry = fixture.metadata.get(SESSION).await.unwrap();
    assert_eq!(entry.updated_at, used);
    assert_eq!(entry.message_count as usize, stored);
    assert_eq!(entry.last_seen_message_count, entry.message_count);
}

#[tokio::test]
async fn small_old_and_archived_conversations_are_not_compacted() {
    let fixture = Fixture::new(1_000_000, IDLE).await;
    let used = fixture.left_with(120_000).await;
    let mut sessions = IdleSessions::new(0);
    assert_eq!(fixture.check(&mut sessions, used + HOUR).await, 0);

    drop(fixture);
    let fixture = Fixture::new(1_000_000, IDLE).await;
    let used = fixture.left_with(250_000).await;
    // Last used before the server started.
    let mut sessions = IdleSessions::new(used + 1);
    assert_eq!(fixture.check(&mut sessions, used + HOUR).await, 0);

    fixture.metadata.set_archived(SESSION, true).await;
    let mut sessions = IdleSessions::new(0);
    assert_eq!(fixture.check(&mut sessions, u64::MAX).await, 0);
    assert_eq!(fixture.context_messages().await, 24);
}

#[tokio::test]
async fn a_session_used_while_its_summary_is_written_is_not_compacted() {
    let fixture = Fixture::new(1_000_000, IDLE).await;
    let used = fixture.left_with(250_000).await;
    fixture.hold_summaries();
    let mut sessions = IdleSessions::new(0);
    let returns = async {
        fixture.wait_for_summaries(1).await;
        // The session is free while a model writes.
        fixture.send(json!({})).await;
        fixture.metadata.touch(SESSION, 26).await;
        fixture.behaviour.summaries.add_permits(10);
    };
    let (compacted, ()) = tokio::join!(fixture.check(&mut sessions, used + HOUR), returns);
    assert_eq!(compacted, 0);
    assert_eq!(fixture.context_messages().await, 26);
}

#[tokio::test]
async fn a_running_session_is_never_compacted_as_idle() {
    let fixture = Fixture::new(1_000_000, &format!("max_context_tokens = 210000\n{IDLE}")).await;
    let used = fixture.left_with(250_000).await;
    fixture.hold_summaries();
    let mut sessions = IdleSessions::new(0);
    let check = async {
        fixture.wait_for_summaries(1).await;
        let compacted = fixture.check(&mut sessions, u64::MAX).await;
        fixture.behaviour.summaries.add_permits(10);
        compacted
    };
    let ((), compacted) = tokio::join!(fixture.send(json!({})), check);
    assert_eq!(compacted, 0, "last used at {used}");
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
}
