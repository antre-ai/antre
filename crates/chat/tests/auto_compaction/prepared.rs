//! The summary written ahead of the trigger, from warm-up to switch.

use std::time::Duration;

use super::*;

/// Between the warm-up (83,174) and the trigger (103,968) of a 128K window.
const NEAR_TRIGGER: u32 = 90_000;
const OVER_TRIGGER: u32 = 110_000;

impl Fixture {
    pub(super) fn summaries(&self) -> Vec<String> {
        [&self.session_requests, &self.summary_requests]
            .iter()
            .flat_map(|requests| requests.lock().unwrap().clone())
            .filter(|text| is_summary_request(text))
            .collect()
    }

    fn report(&self, input_tokens: u32) {
        self.behaviour
            .reported_input
            .store(input_tokens, Ordering::SeqCst);
    }

    pub(super) fn hold_summaries(&self) {
        self.behaviour
            .summaries
            .forget_permits(Semaphore::MAX_PERMITS);
    }

    async fn wait_for(&self, what: &str, condition: impl AsyncFn() -> bool) {
        let waited = tokio::time::timeout(Duration::from_secs(10), async {
            while !condition().await {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        });
        assert!(waited.await.is_ok(), "timed out waiting for {what}");
    }

    pub(super) async fn wait_for_summaries(&self, count: usize) {
        self.wait_for("summaries", async || self.summaries().len() >= count)
            .await;
    }

    pub(super) async fn compact_events(&self) -> Vec<Value> {
        self.runtime
            .events
            .read()
            .await
            .iter()
            .filter(|event| event["state"] == "compact")
            .cloned()
            .collect()
    }

    async fn context(&self) -> Vec<Value> {
        self.store.read_context(SESSION).await.unwrap().messages
    }

    /// Seeded history, then a turn that ends just over the warm-up point.
    pub(super) async fn warmed_up(&self) {
        self.seed_history(1_000, 0).await;
        self.report(NEAR_TRIGGER);
        self.send(json!({})).await;
        self.wait_for_summaries(1).await;
    }
}

fn contents(messages: &[Value]) -> Vec<&str> {
    messages
        .iter()
        .filter_map(|message| message["content"].as_str())
        .collect()
}

#[tokio::test]
async fn a_prepared_summary_is_used_at_the_trigger_and_later_turns_stay_verbatim() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.warmed_up().await;
    assert!(fixture.runtime.auto_compact_phases().await.is_empty());

    fixture.report(OVER_TRIGGER);
    fixture.send(json!({"message": "second turn"})).await;
    fixture.report(10);
    fixture.send(json!({"message": "third turn"})).await;

    assert_eq!(fixture.summaries().len(), 1, "one summary, written once");
    assert!(!fixture.summaries()[0].contains("second turn"));
    let events = fixture.compact_events().await;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["mode"], "structured");
    assert_eq!(events[0]["precomputed"], true);

    let context = fixture.context().await;
    let contents = contents(&context);
    assert!(contents[0].contains("NOTES"), "{contents:?}");
    assert!(contents[1].contains("Plan (1/2 done)"), "{contents:?}");
    assert!(contents.ends_with(&["second turn", "ANSWER", "third turn", "ANSWER"]));
}

#[tokio::test]
async fn chat_send_returns_while_the_session_compacts() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.hold_summaries();
    fixture.seed_history(3_000, 200_000).await;
    let sent = tokio::time::timeout(
        Duration::from_secs(10),
        fixture.service.send(json!({
            "sessionKey": SESSION, "model": "test::compaction",
            "message": "next question", "stream_only": true,
        })),
    )
    .await
    .expect("chat.send must not wait for the summary")
    .unwrap();
    assert!(sent["runId"].is_string());

    fixture.wait_for_summaries(1).await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, ["start"]);
    // The message is safe on disk before the compaction ends.
    let stored = fixture.store.read(SESSION).await.unwrap();
    assert_eq!(stored.last().unwrap()["content"], "next question");

    fixture.behaviour.summaries.add_permits(10);
    fixture
        .wait_for("the reply", async || fixture.stored_messages().await == 27)
        .await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
    assert_eq!(fixture.compact_events().await[0]["precomputed"], false);
    let context = fixture.context().await;
    assert!(contents(&context).ends_with(&["next question", "ANSWER"]));
}

#[tokio::test]
async fn a_summary_not_ready_at_the_trigger_is_awaited_not_written_twice() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.hold_summaries();
    fixture.warmed_up().await;
    fixture.report(OVER_TRIGGER);
    fixture.send(json!({"message": "second turn"})).await;

    let (_, written) = tokio::join!(fixture.send(json!({"message": "third turn"})), async {
        fixture
            .wait_for("the compaction", async || {
                !fixture.runtime.auto_compact_phases().await.is_empty()
            })
            .await;
        fixture.behaviour.summaries.add_permits(10);
        fixture
            .wait_for("the end of the compaction", async || {
                fixture
                    .runtime
                    .auto_compact_phases()
                    .await
                    .contains(&"done".into())
            })
            .await;
        fixture.summaries().len()
    });
    // Counted when the compaction ends: the third turn still reports a context
    // over the trigger, so the summary it then prepares for later is right.
    assert_eq!(written, 1);
    assert_eq!(fixture.compact_events().await[0]["mode"], "structured");
}

#[tokio::test]
async fn an_edited_or_cleared_session_does_not_get_its_old_summary() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.warmed_up().await;
    let mut entries = fixture.store.read(SESSION).await.unwrap();
    entries[3]["content"] = json!("an edited answer");
    fixture
        .store
        .replace_history(SESSION, entries)
        .await
        .unwrap();
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    let summaries = fixture.summaries();
    assert_eq!(summaries.len(), 2);
    assert!(summaries[1].contains("an edited answer"));

    fixture
        .service
        .clear(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    fixture
        .store
        .append(SESSION, &json!({"role": "user", "content": "fresh"}))
        .await
        .unwrap();
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    let summaries = fixture.summaries();
    assert_eq!(summaries.len(), 3);
    assert!(!summaries[2].contains("question 0"));
}

#[tokio::test]
async fn a_fork_writes_its_own_summary() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.warmed_up().await;
    let entries = fixture.store.read(SESSION).await.unwrap();
    fixture
        .store
        .replace_history("fork", entries[..6].to_vec())
        .await
        .unwrap();
    fixture
        .service
        .compact(json!({"_session_key": "fork"}))
        .await
        .unwrap();
    let summaries = fixture.summaries();
    assert_eq!(summaries.len(), 2);
    assert!(!summaries[1].contains("question 5"));
}

#[tokio::test]
async fn manual_compaction_takes_the_prepared_summary_unless_asked_otherwise() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.warmed_up().await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION, "instructions": "keep the test names"}))
        .await
        .unwrap();
    let summaries = fixture.summaries();
    assert_eq!(summaries.len(), 2, "new instructions need a new summary");
    assert!(summaries[1].contains("keep the test names"));

    fixture.warmed_up_again().await;
    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    assert_eq!(fixture.summaries().len(), 3);
    assert_eq!(fixture.compact_events().await[1]["precomputed"], true);
}

impl Fixture {
    async fn warmed_up_again(&self) {
        let before = self.summaries().len();
        self.send(json!({})).await;
        self.wait_for_summaries(before + 1).await;
        // Give the finished summary time to reach its slot.
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn a_failed_preparation_is_retried_then_compacts_without_a_model() {
    let fixture = Fixture::new(128_000, "").await;
    fixture
        .behaviour
        .failing_summaries
        .store(true, Ordering::SeqCst);
    fixture.warmed_up().await;
    let after_warm_up = fixture.summaries().len();
    fixture.send(json!({"message": "second turn"})).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(
        fixture.summaries().len(),
        after_warm_up,
        "no retry each turn"
    );

    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    assert!(fixture.summaries().len() > after_warm_up);
    let done = &fixture.compact_events().await[0];
    assert_ne!(done["mode"], "structured");
    let reason = done["fallbackReason"].as_str().unwrap();
    assert!(reason.contains("summary model is down"), "{reason}");
    let transcript = fixture.store.read(SESSION).await.unwrap();
    assert_eq!(transcript.last().unwrap()["role"], "compaction");
}

#[tokio::test]
async fn only_private_contexts_save_memory_notes() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.seed(3_000, 200_000, true).await;
    fixture.report(NEAR_TRIGGER);
    fixture.send(json!({"_private_context": false})).await;
    fixture.wait_for_summaries(2).await;
    assert_eq!(fixture.behaviour.memory_turns.load(Ordering::SeqCst), 0);
    let notes = antre_config::agent_workspace_dir("main").join("memory");
    assert!(
        !notes.exists(),
        "a public summary reached the owner's memory"
    );
    // Every message was public, so a public turn still reads the summary but
    // never the owner's plan.
    let context = fixture.context().await;
    let summary = &context[0];
    assert!(summary["content"].as_str().unwrap().contains("NOTES"));
    assert_eq!(summary["channel"]["private_context"], false);
    assert!(!contents(&context).iter().any(|text| text.contains("Plan")));

    fixture
        .service
        .compact(json!({"_session_key": SESSION}))
        .await
        .unwrap();
    assert!(fixture.behaviour.memory_turns.load(Ordering::SeqCst) > 0);
    assert!(notes.exists());
}

#[tokio::test]
async fn a_run_that_overflows_takes_the_same_path() {
    for private in [true, false] {
        let fixture = Fixture::new(128_000, "").await;
        fixture.seed(1_000, 0, !private).await;
        fixture
            .behaviour
            .overflow_next_turn
            .store(true, Ordering::SeqCst);
        fixture
            .send(json!({"stream_only": false, "_private_context": private}))
            .await;
        assert_eq!(fixture.runtime.auto_compact_phases().await, [
            "start", "done"
        ]);
        assert_eq!(fixture.compact_events().await[0]["mode"], "structured");
        let memory_turns = fixture.behaviour.memory_turns.load(Ordering::SeqCst);
        assert_eq!(memory_turns > 0, private);
        // The reply's index counts the boundary written during the run.
        let events = fixture.runtime.events.read().await;
        let last = events
            .iter()
            .rev()
            .find(|event| event["state"] == "final")
            .unwrap();
        assert_eq!(last["messageIndex"], 26);
    }
}

#[tokio::test]
async fn a_second_compaction_updates_the_first_summary() {
    let fixture = Fixture::new(128_000, "").await;
    fixture.seed_history(1_000, 0).await;
    for _ in 0..2 {
        fixture
            .service
            .compact(json!({"_session_key": SESSION}))
            .await
            .unwrap();
        fixture.send(json!({})).await;
    }
    let summaries = fixture.summaries();
    assert!(!summaries[0].contains("<previous_notes>"));
    assert!(summaries[1].contains("<previous_notes>\n## Current Work\nNOTES"));
    let context = fixture.context().await;
    let kept = contents(&context)
        .iter()
        .filter(|text| text.starts_with("[Conversation Summary]"))
        .count();
    assert_eq!(kept, 1);
}
