//! The no-progress guard from the saved turn to the goal's status: the real
//! goal store, session store and turn check, with a chat that only records
//! what it is asked. No model is available, so each check lets the goal go on
//! and only the guard can stop it.

use {
    super::*,
    antre_service_traits::{ChatService, NoopChatService, ServiceResult},
    antre_sessions::{message::PersistedMessage, store::SessionStore},
    async_trait::async_trait,
};

const STATUS: &str = "Both jobs are still in progress. I will check again shortly.";

#[derive(Default)]
struct RecordingChat {
    sent: Mutex<Vec<Value>>,
    injected: Mutex<Vec<Value>>,
}

impl RecordingChat {
    fn take_injected(&self) -> Vec<Value> {
        std::mem::take(&mut self.injected.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

#[async_trait]
impl ChatService for RecordingChat {
    async fn send(&self, params: Value) -> ServiceResult {
        self.sent
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(params);
        Ok(json!({}))
    }

    async fn inject(&self, params: Value) -> ServiceResult {
        self.injected
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(params);
        Ok(json!({}))
    }

    async fn abort(&self, params: Value) -> ServiceResult {
        NoopChatService.abort(params).await
    }

    async fn cancel_queued(&self, params: Value) -> ServiceResult {
        NoopChatService.cancel_queued(params).await
    }

    async fn history(&self, params: Value) -> ServiceResult {
        NoopChatService.history(params).await
    }

    async fn clear(&self, params: Value) -> ServiceResult {
        NoopChatService.clear(params).await
    }

    async fn compact(&self, params: Value) -> ServiceResult {
        NoopChatService.compact(params).await
    }

    async fn context(&self, params: Value) -> ServiceResult {
        NoopChatService.context(params).await
    }

    async fn raw_prompt(&self, params: Value) -> ServiceResult {
        NoopChatService.raw_prompt(params).await
    }

    async fn full_context(&self, params: Value) -> ServiceResult {
        NoopChatService.full_context(params).await
    }
}

struct Goals {
    state: Arc<GatewayState>,
    chat: Arc<RecordingChat>,
    sessions: Arc<SessionStore>,
    _dir: tempfile::TempDir,
}

impl Goals {
    async fn new() -> anyhow::Result<Self> {
        let dir = tempfile::tempdir()?;
        let sessions = Arc::new(SessionStore::new(dir.path().to_path_buf()));
        let chat = Arc::new(RecordingChat::default());
        let mut services = crate::services::GatewayServices::noop();
        services.session_store = Some(Arc::clone(&sessions));
        services.chat = Arc::clone(&chat) as Arc<dyn ChatService>;
        let state = GatewayState::new(crate::auth::resolve_auth(None, None), services);
        // The config of the machine that runs the tests must not decide.
        state.replace_config(antre_config::AntreConfig::default());
        Ok(Self {
            state,
            chat,
            sessions,
            _dir: dir,
        })
    }

    async fn start(&self, key: &str) -> anyhow::Result<()> {
        set(
            &self.state,
            key,
            "finish both jobs".into(),
            None,
            None,
            None,
            false,
        )
        .await?;
        Ok(())
    }

    /// Wait until exactly `count` turns were started for the session.
    async fn started(&self, key: &str, count: usize) -> anyhow::Result<()> {
        let sent = || {
            let sent = self.chat.sent.lock().unwrap_or_else(|e| e.into_inner());
            sent.iter()
                .filter(|params| params["sessionKey"] == key)
                .count()
        };
        tokio::time::timeout(Duration::from_secs(10), async {
            while sent() < count {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await?;
        assert_eq!(sent(), count);
        Ok(())
    }

    /// One goal turn that ends on `text`, then the check that follows it.
    async fn turn(&self, key: &str, text: &str, with_tool: bool) -> anyhow::Result<SessionGoal> {
        let mut messages =
            vec![json!({ "role": "user", "content": "[Goal] Keep working toward the goal" })];
        if with_tool {
            messages.push(json!({
                "role": "tool_result", "tool_call_id": "t1", "tool_name": "exec", "success": true,
            }));
        }
        messages.push(json!({ "role": "assistant", "content": text }));
        for message in messages {
            let message: PersistedMessage = serde_json::from_value(message)?;
            self.sessions.append_typed(key, &message).await?;
        }
        check_turn(&self.state, key)
            .await
            .map_err(anyhow::Error::msg)?;
        get(key)
            .await
            .map_err(anyhow::Error::msg)?
            .ok_or_else(|| anyhow::anyhow!("the goal is gone"))
    }
}

/// One test, because the goal store is installed once per process and its
/// in-memory database lives on one runtime.
#[tokio::test]
async fn only_a_goal_that_repeats_itself_is_blocked() -> anyhow::Result<()> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await?;
    antre_accounts::run_migrations(&pool).await?;
    antre_sessions::run_migrations(&pool).await?;
    install(GoalStore::new(pool));
    let goals = Goals::new().await?;

    a_repeated_message_blocks_at_the_threshold(&goals).await?;
    different_messages_go_on(&goals).await?;
    tool_calls_go_on(&goals).await?;
    a_new_threshold_applies_to_the_next_turn(&goals).await?;
    a_guard_turned_off_never_blocks(&goals).await
}

async fn a_repeated_message_blocks_at_the_threshold(goals: &Goals) -> anyhow::Result<()> {
    let key = "no-progress:repeated";
    goals.start(key).await?;
    for turn in 1..=4 {
        let goal = goals.turn(key, STATUS, false).await?;
        assert_eq!(goal.status, GoalStatus::Active, "turn {turn}");
        assert!(
            matches!(goal.last_reason_code, Some(GoalReason::CheckFailed { .. })),
            "{goal:?}"
        );
        goals.started(key, turn).await?;
    }
    assert!(goals.chat.take_injected().is_empty());

    let goal = goals.turn(key, STATUS, false).await?;
    assert_eq!(goal.status, GoalStatus::Blocked);
    assert_eq!(goal.turns_used, 5);
    assert_eq!(
        goal.last_reason_code,
        Some(GoalReason::NoProgress { turns: 5 })
    );

    let injected = goals.chat.take_injected();
    assert_eq!(injected.len(), 1);
    let notice = &injected[0];
    assert_eq!(notice["title"], "Goal blocked");
    let ended = &notice[antre_chat::params::GOAL_ENDED];
    assert_eq!(ended["status"], "blocked");
    assert_eq!(
        ended["lastReasonCode"],
        json!({ "code": "no_progress", "turns": 5 })
    );
    // Once resumed, it gets a whole window again.
    resume(&goals.state, key).await?;
    goals.started(key, 5).await?;
    let goal = goals.turn(key, STATUS, false).await?;
    assert_eq!(goal.status, GoalStatus::Active);
    // Four checks, the resume and this turn: the block itself started nothing.
    goals.started(key, 6).await
}

async fn different_messages_go_on(goals: &Goals) -> anyhow::Result<()> {
    let key = "no-progress:different";
    goals.start(key).await?;
    let reports = [
        "Read the schema and listed the columns to move.",
        "The migration is written; next come the queries.",
        "Queries ported. Two callers still use the old name.",
        "Both callers are renamed.",
        "Docs mention the new table now.",
        "I compared the plan with the issue: nothing is missing.",
        "Waiting for your word on the column type.",
    ];
    for report in reports {
        let goal = goals.turn(key, report, false).await?;
        assert_eq!(goal.status, GoalStatus::Active, "{report}");
    }
    Ok(())
}

async fn tool_calls_go_on(goals: &Goals) -> anyhow::Result<()> {
    let key = "no-progress:tools";
    goals.start(key).await?;
    for turn in 1..=8 {
        let goal = goals.turn(key, STATUS, true).await?;
        assert_eq!(goal.status, GoalStatus::Active, "turn {turn}");
    }
    Ok(())
}

async fn a_new_threshold_applies_to_the_next_turn(goals: &Goals) -> anyhow::Result<()> {
    let key = "no-progress:reload";
    goals.start(key).await?;
    for _ in 0..2 {
        let goal = goals.turn(key, STATUS, false).await?;
        assert_eq!(goal.status, GoalStatus::Active);
    }
    let mut config = (*goals.state.config()).clone();
    config.tools.agent_turn_stagnation_window = 3;
    crate::config_reload::apply(&goals.state, config).await;

    let goal = goals.turn(key, STATUS, false).await?;
    assert_eq!(goal.status, GoalStatus::Blocked);
    assert_eq!(
        goal.last_reason_code,
        Some(GoalReason::NoProgress { turns: 3 })
    );
    Ok(())
}

async fn a_guard_turned_off_never_blocks(goals: &Goals) -> anyhow::Result<()> {
    let key = "no-progress:off";
    let mut config = (*goals.state.config()).clone();
    config.tools.agent_turn_stagnation_window = 0;
    goals.state.replace_config(config);
    goals.start(key).await?;
    for _ in 0..8 {
        let goal = goals.turn(key, STATUS, false).await?;
        assert_eq!(goal.status, GoalStatus::Active);
    }
    Ok(())
}
