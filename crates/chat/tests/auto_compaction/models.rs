//! Which model writes the summary, whatever starts the compaction.

use super::*;

const GLOBAL: &str = "[auxiliary]\ncompaction = \"test::summary\"";
const AGENT: &str = "[agents.presets.main]\ncompaction_model = \"test::agent\"\n\
                     compaction_instructions = \"keep the agent's paths\"";

fn extra(agent_window: u32, agent_failing: bool) -> [ExtraModel; 2] {
    [
        ExtraModel {
            id: "argument",
            window: 128_000,
            failing: false,
        },
        ExtraModel {
            id: "agent",
            window: agent_window,
            failing: agent_failing,
        },
    ]
}

impl Fixture {
    async fn with_agent_model(window: u32, failing: bool) -> Self {
        let toml = format!("{GLOBAL}\n{AGENT}");
        Self::with_models(128_000, &toml, Failing::None, &extra(window, failing)).await
    }

    fn summary_models(&self) -> Vec<&'static str> {
        self.behaviour.summary_models.lock().unwrap().clone()
    }

    async fn compact_now(&self, extra: Value) {
        let mut params = json!({"_session_key": SESSION});
        if let (Some(params), Some(extra)) = (params.as_object_mut(), extra.as_object()) {
            params.extend(extra.clone());
        }
        self.service.compact(params).await.unwrap();
    }
}

#[tokio::test]
async fn the_argument_wins_then_the_agent_then_the_global_model_then_the_session() {
    let both = format!("{GLOBAL}\n{AGENT}");
    let argument = json!({"model": "test::argument"});
    for (toml, params, expected) in [
        (both.as_str(), argument, "argument"),
        (both.as_str(), json!({}), "agent"),
        (GLOBAL, json!({}), "summary"),
        ("", json!({}), "compaction"),
    ] {
        let fixture =
            Fixture::with_models(128_000, toml, Failing::None, &extra(128_000, false)).await;
        fixture.seed_history(3_000, 20_000).await;
        fixture.compact_now(params).await;
        assert_eq!(fixture.summary_models(), [expected]);
        assert_eq!(
            fixture.compact_events().await[0]["summaryModel"],
            format!("test::{expected}")
        );
    }
}

#[tokio::test]
async fn compaction_before_a_turn_uses_the_agent_model() {
    let fixture = Fixture::with_agent_model(128_000, false).await;
    fixture.seed_history(3_000, 200_000).await;
    fixture.send(json!({})).await;
    assert_eq!(fixture.summary_models(), ["agent"]);
    assert!(fixture.summaries()[0].contains("keep the agent's paths"));
}

#[tokio::test]
async fn compaction_in_the_middle_of_a_run_uses_the_agent_model() {
    let fixture = Fixture::with_agent_model(128_000, false).await;
    fixture.seed_history(1_000, 0).await;
    fixture
        .behaviour
        .overflow_next_turn
        .store(true, Ordering::SeqCst);
    fixture.send(json!({"stream_only": false})).await;
    assert_eq!(fixture.runtime.auto_compact_phases().await, [
        "start", "done"
    ]);
    assert_eq!(fixture.summary_models(), ["agent"]);
    assert!(fixture.summaries()[0].contains("keep the agent's paths"));
}

#[tokio::test]
async fn a_summary_prepared_by_the_agent_model_goes_stale_when_the_model_changes() {
    let fixture = Fixture::with_agent_model(128_000, false).await;
    fixture.warmed_up().await;
    assert_eq!(fixture.summary_models(), ["agent"]);
    assert!(fixture.summaries()[0].contains("keep the agent's paths"));

    antre_config::update_config(|config| {
        if let Some(preset) = config.agents.presets.get_mut("main") {
            preset.compaction_model = Some("test::argument".into());
        }
    })
    .unwrap();
    fixture.compact_now(json!({})).await;
    assert_eq!(fixture.summary_models(), ["agent", "argument"]);
    assert_eq!(fixture.compact_events().await[0]["precomputed"], false);
}

#[tokio::test]
async fn failover_follows_the_agent_model_and_the_notice_names_the_one_that_answered() {
    let fixture = Fixture::with_agent_model(128_000, true).await;
    fixture.seed_history(3_000, 20_000).await;
    fixture.compact_now(json!({})).await;
    let asked = fixture.summary_models();
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert_eq!(asked[0], "agent");
    let done = &fixture.compact_events().await[0];
    assert_eq!(done["mode"], "structured");
    assert_eq!(done["summaryModel"], format!("test::{}", asked[1]));
    assert!(done.get("fallbackReason").is_none());
}

#[tokio::test]
async fn a_window_too_small_for_the_memory_turn_leaves_it_to_the_session_model() {
    for (window, expected) in [(128_000, "agent"), (100, "compaction")] {
        let fixture = Fixture::with_agent_model(window, false).await;
        fixture.seed_history(3_000, 20_000).await;
        fixture.compact_now(json!({})).await;
        assert_eq!(fixture.summary_models(), ["agent"]);
        let memory = fixture.behaviour.memory_models.lock().unwrap().clone();
        assert_eq!(memory.first(), Some(&expected));
    }
}
