//! `PreCompact` hooks that refuse or instruct, and `SessionStart` hooks after
//! a compaction.

use antre_common::hooks::{
    CompactTrigger, HookAction, HookEvent, HookHandler, HookPayload, HookRegistry,
};

use super::*;

const OVER_TRIGGER: u32 = 110_000;

/// Answers both events and keeps the payloads it got.
#[derive(Default)]
struct Hook {
    refuse: AtomicBool,
    instructions: Option<String>,
    context: Option<String>,
    seen: std::sync::Mutex<Vec<HookPayload>>,
}

struct Registered(Arc<Hook>);

fn text(text: Option<&String>) -> HookAction {
    text.map_or(HookAction::Continue, |text| {
        HookAction::AddContext(text.clone())
    })
}

#[async_trait]
impl HookHandler for Registered {
    fn name(&self) -> &str {
        "test-hook"
    }

    fn events(&self) -> &[HookEvent] {
        &[HookEvent::BeforeCompaction, HookEvent::SessionStart]
    }

    async fn handle(
        &self,
        event: HookEvent,
        payload: &HookPayload,
    ) -> antre_common::Result<HookAction> {
        self.0.seen.lock().unwrap().push(payload.clone());
        Ok(match event {
            HookEvent::BeforeCompaction if self.0.refuse.load(Ordering::SeqCst) => {
                HookAction::Block("a release is running".into())
            },
            HookEvent::BeforeCompaction => text(self.0.instructions.as_ref()),
            _ => text(self.0.context.as_ref()),
        })
    }
}

impl Hook {
    fn refusing() -> Self {
        Self {
            refuse: AtomicBool::new(true),
            ..Self::default()
        }
    }

    /// The trigger and the typed instructions of each `PreCompact`.
    fn asked(&self) -> Vec<(CompactTrigger, String)> {
        let seen = self.seen.lock().unwrap();
        seen.iter()
            .filter_map(|payload| match payload {
                HookPayload::BeforeCompaction {
                    trigger,
                    custom_instructions,
                    ..
                } => Some((*trigger, custom_instructions.clone())),
                _ => None,
            })
            .collect()
    }
}

/// A session over its trigger, with `hook`.
async fn full(hook: Hook, compaction_toml: &str) -> (Fixture, Arc<Hook>) {
    let hook = Arc::new(hook);
    let mut registry = HookRegistry::new();
    registry.register(Arc::new(Registered(Arc::clone(&hook))));
    let fixture = Fixture::build(
        128_000,
        compaction_toml,
        Failing::None,
        &[],
        Some(Arc::new(registry)),
    )
    .await;
    (fixture, hook)
}

#[tokio::test]
async fn a_manual_compaction_can_be_refused_and_says_why() {
    let (fixture, hook) = full(Hook::refusing(), "").await;
    fixture.seed_history(10, 0).await;
    let params = json!({"_session_key": SESSION, "instructions": "keep the paths"});
    let error = fixture.service.compact(params).await.unwrap_err();
    assert!(
        error.to_string().contains("a release is running"),
        "{error}"
    );
    assert_eq!(hook.asked(), [(
        CompactTrigger::Manual,
        "keep the paths".to_string()
    )]);
    assert!(fixture.summaries().is_empty(), "no model call");
    assert_eq!(fixture.stored_messages().await, 24);
}

#[tokio::test]
async fn a_refused_automatic_compaction_lets_the_turn_go_on_and_never_pauses() {
    let (fixture, hook) = full(Hook::refusing(), "").await;
    fixture.seed_history(3_000, 200_000).await;
    fixture
        .behaviour
        .reported_input
        .store(OVER_TRIGGER, Ordering::SeqCst);
    for _ in 0..5 {
        fixture.send(json!({})).await;
    }
    assert_eq!(hook.asked(), vec![(CompactTrigger::Auto, String::new()); 5]);
    assert!(fixture.summaries().is_empty());
    assert_eq!(fixture.stored_messages().await, 24 + 10);
    {
        let events = fixture.runtime.events.read().await;
        let refused: Vec<_> = events
            .iter()
            .filter(|event| event["phase"] == "refused")
            .map(|event| event["repeated"].clone())
            .collect();
        assert_eq!(refused, [false, true, true, true, true]);
    }

    hook.refuse.store(false, Ordering::SeqCst);
    fixture.send(json!({})).await;
    assert_eq!(fixture.compact_events().await.len(), 1);
}

#[tokio::test]
async fn a_refused_reactive_compaction_shows_the_error_of_the_provider() {
    let (fixture, hook) = full(Hook::refusing(), "").await;
    fixture.seed_history(10, 0).await;
    fixture
        .behaviour
        .overflow_next_turn
        .store(true, Ordering::SeqCst);
    // The ceiling could have stopped the run, so it is tried past it once.
    let params = json!({
        "sessionKey": SESSION, "model": "test::compaction", "message": "next question",
        "stream_only": false,
    });
    fixture.service.send_sync(params.clone()).await.unwrap();
    assert_eq!(hook.asked(), [(CompactTrigger::Reactive, String::new())]);

    let (fixture, _) = {
        drop(fixture);
        full(Hook::refusing(), "max_context_tokens = 0").await
    };
    fixture.seed_history(10, 0).await;
    fixture
        .behaviour
        .overflow_next_turn
        .store(true, Ordering::SeqCst);
    assert!(fixture.service.send_sync(params).await.is_err());
    let events = fixture.runtime.events.read().await;
    let error = events
        .iter()
        .rfind(|event| event["state"] == "error")
        .unwrap()
        .to_string();
    assert!(error.contains("context"), "{error}");
    assert!(!error.contains("a release is running"), "{error}");
}

#[tokio::test]
async fn the_output_of_a_pre_compact_hook_instructs_the_summary() {
    let hook = Hook {
        instructions: Some("name the ticket".into()),
        ..Hook::default()
    };
    let (fixture, _) = full(hook, "instructions = \"keep decisions\"").await;
    fixture.seed_history(3_000, 200_000).await;
    fixture.send(json!({})).await;
    let summaries = fixture.summaries();
    assert_eq!(summaries.len(), 1);
    assert!(summaries[0].contains("keep decisions"), "{}", summaries[0]);
    assert!(summaries[0].contains("name the ticket"), "{}", summaries[0]);
}

#[tokio::test]
async fn a_hook_that_prints_does_not_make_an_offline_mode_call_a_model() {
    let hook = Hook {
        instructions: Some("compacting now".into()),
        ..Hook::default()
    };
    let (fixture, _) = full(hook, "mode = \"deterministic\"").await;
    fixture.seed_history(3_000, 200_000).await;
    fixture.send(json!({})).await;
    assert!(fixture.summaries().is_empty());
    assert_eq!(fixture.compact_events().await[0]["mode"], "deterministic");
}

#[tokio::test]
async fn a_session_start_hook_speaks_after_the_boundary() {
    let hook = Hook {
        context: Some("branch: main".into()),
        ..Hook::default()
    };
    let (fixture, hook) = full(hook, "").await;
    fixture.seed_history(3_000, 200_000).await;
    fixture.send(json!({})).await;

    let start = hook.seen.lock().unwrap().last().cloned().unwrap();
    let start = serde_json::to_value(start).unwrap();
    assert_eq!(start["event"], "SessionStart");
    assert_eq!(start["source"], "compact");

    let stored = fixture.store.read(SESSION).await.unwrap();
    let roles: Vec<_> = stored[24..]
        .iter()
        .map(|entry| entry["role"].as_str().unwrap())
        .collect();
    assert_eq!(roles, ["user", "compaction", "user", "assistant"]);
    assert_eq!(stored[26]["origin"]["kind"], "hook");
    assert_eq!(stored[26]["origin"]["output"], "branch: main");

    let compact = &fixture.compact_events().await[0];
    assert_eq!(compact["hookContext"]["historyIndex"], 26);
    let events = fixture.runtime.events.read().await;
    let last = events
        .iter()
        .rfind(|event| event["state"] == "final")
        .unwrap();
    assert_eq!(last["messageIndex"], 27);
    // The message of the turn is sent once, after what the hook said.
    let requests = fixture.session_requests.lock().unwrap();
    assert!(requests.last().unwrap().contains("next question"));
}

#[tokio::test]
async fn a_shared_channel_never_gets_the_output_of_a_hook() {
    let hook = Hook {
        context: Some("owner: 12 rue des Lilas".into()),
        ..Hook::default()
    };
    let (fixture, hook) = full(hook, "").await;
    fixture.seed(3_000, 200_000, true).await;
    fixture.send(json!({"_private_context": false})).await;
    assert_eq!(hook.seen.lock().unwrap().len(), 2, "the hook still runs");
    let stored = fixture.store.read(SESSION).await.unwrap();
    assert_eq!(stored.len(), 24 + 3);
    assert!(!json!(stored).to_string().contains("Lilas"));
}
