//! When automatic compaction gives up on a session, and when it starts again.

use super::*;

/// Over the trigger (103,968) of a 128K window.
const OVER_TRIGGER: u32 = 110_000;

impl Fixture {
    /// Every answer says the context is full, whatever was compacted.
    async fn always_full() -> Self {
        let fixture = Self::new(128_000, "").await;
        fixture.seed_history(3_000, 200_000).await;
        fixture
            .behaviour
            .reported_input
            .store(OVER_TRIGGER, Ordering::SeqCst);
        fixture
    }

    async fn send_times(&self, count: usize) {
        for _ in 0..count {
            self.send(json!({})).await;
        }
    }

    async fn starts(&self) -> usize {
        let phases = self.runtime.auto_compact_phases().await;
        phases.iter().filter(|phase| *phase == "start").count()
    }

    async fn pause(&self) -> Value {
        let context = self.service.context(json!({"_session_key": SESSION})).await;
        context.unwrap()["tokenUsage"]["autoCompactionPaused"].clone()
    }

    async fn notices(&self) -> Vec<Value> {
        let mut stored = self.store.read(SESSION).await.unwrap();
        stored.retain(|entry| entry["role"] == "notice");
        stored
    }
}

#[tokio::test]
async fn a_context_that_refills_three_times_in_a_row_stops_compacting_and_says_so() {
    let fixture = Fixture::always_full().await;
    fixture.send_times(3).await;
    assert_eq!(fixture.starts().await, 3);
    assert!(fixture.pause().await.is_null());

    fixture.send_times(1).await;
    assert_eq!(fixture.starts().await, 3, "no fourth compaction");
    assert_eq!(fixture.pause().await, "refilling");
    let notices = fixture.notices().await;
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0]["compaction_pause"], "refilling");
    assert!(notices[0]["content"].as_str().unwrap().contains("/compact"));

    // The reply still names its place, one further because of the notice.
    let stored = fixture.store.read(SESSION).await.unwrap();
    assert_eq!(stored.last().unwrap()["role"], "assistant");
    let events = fixture.runtime.events.read().await;
    let last = events
        .iter()
        .rfind(|event| event["state"] == "final")
        .unwrap();
    assert_eq!(last["messageIndex"], stored.len() - 1);
    let paused = events.iter().filter(|event| event["phase"] == "paused");
    assert_eq!(paused.count(), 1);
}

#[tokio::test]
async fn a_paused_session_tries_again_after_a_few_turns() {
    let fixture = Fixture::always_full().await;
    // Three compactions, then three turns while paused.
    fixture.send_times(6).await;
    assert_eq!(fixture.starts().await, 3);
    assert_eq!(fixture.notices().await.len(), 1, "said once");
    fixture.send_times(1).await;
    assert_eq!(fixture.starts().await, 4);
}

#[tokio::test]
async fn compact_and_clear_re_arm_at_once() {
    let fixture = Fixture::always_full().await;
    fixture.send_times(4).await;
    assert_eq!(fixture.pause().await, "refilling");
    let params = json!({"_session_key": SESSION});
    fixture.service.compact(params.clone()).await.unwrap();
    assert!(fixture.pause().await.is_null());
    // The compaction asked for counts as the one these turns follow.
    fixture.send_times(3).await;
    assert_eq!(fixture.starts().await, 5);
    fixture.send_times(1).await;
    assert_eq!(fixture.pause().await, "refilling");
    fixture.service.clear(params).await.unwrap();
    assert!(fixture.pause().await.is_null());
}

#[tokio::test]
async fn a_compaction_that_frees_nothing_writes_nothing_and_is_not_repeated() {
    // The seeded messages are about as long as their summary and its note.
    let fixture = Fixture::new(128_000, "max_context_tokens = 120").await;
    fixture.seed_history(3_000, 0).await;
    fixture.send_times(2).await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "paused"
    ]);
    assert_eq!(fixture.pause().await, "no_room");
    assert!(fixture.compact_events().await.is_empty());
    assert_eq!(fixture.summaries().len(), 1);
    // 24 seeded, two turns, the notice.
    assert_eq!(fixture.stored_messages().await, 29);
}

#[tokio::test]
async fn an_overflow_while_paused_shows_the_error_of_the_provider() {
    let fixture = Fixture::always_full().await;
    fixture.send_times(4).await;
    fixture
        .behaviour
        .overflow_next_turn
        .store(true, Ordering::SeqCst);
    let sent = fixture
        .service
        .send_sync(json!({
            "sessionKey": SESSION, "model": "test::compaction",
            "message": "next question", "stream_only": false,
        }))
        .await;
    assert!(sent.is_err());
    assert_eq!(fixture.starts().await, 3);
    let events = fixture.runtime.events.read().await;
    let error = events
        .iter()
        .rfind(|event| event["state"] == "error")
        .unwrap();
    assert!(error.to_string().contains("context"), "{error}");
}

#[tokio::test]
async fn the_model_is_told_how_to_read_what_follows_the_summary() {
    let fixture = Fixture::always_full().await;
    fixture.send_times(1).await;
    let context = fixture.store.read_context(SESSION).await.unwrap().messages;
    let summary = context[0]["content"].as_str().unwrap();
    assert!(summary.contains("[End of summary]"), "{summary}");
    assert!(summary.contains("word for word"), "{summary}");
    // This agent has no tool that reads sessions.
    assert!(!summary.contains("sessions_history"), "{summary}");
    let stored = fixture.store.read(SESSION).await.unwrap();
    let boundary = stored
        .iter()
        .find(|entry| entry["role"] == "compaction")
        .unwrap();
    assert_eq!(boundary["summary"], "## Current Work\nNOTES");
}
