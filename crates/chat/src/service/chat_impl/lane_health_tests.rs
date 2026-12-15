use {
    super::*,
    crate::service::types::{QueuedMessage, SessionMessageQueue},
    antre_service_traits::{ChatService, ServiceResult},
    async_trait::async_trait,
    serde_json::{Value, json},
    std::sync::Mutex,
};

const SESSION: &str = "oc:main:stuck";

/// Records replays and starts a run for each.
#[derive(Default)]
struct RecordingChat {
    sent: Mutex<Vec<Value>>,
}

#[async_trait]
impl ChatService for RecordingChat {
    async fn send(&self, params: Value) -> ServiceResult {
        let session = params["_session_key"].clone();
        self.sent
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(params);
        Ok(json!({ "runId": "replayed", "sessionKey": session }))
    }

    async fn abort(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn cancel_queued(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn history(&self, _params: Value) -> ServiceResult {
        Ok(json!([]))
    }

    async fn inject(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn clear(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn compact(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn context(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn raw_prompt(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }

    async fn full_context(&self, _params: Value) -> ServiceResult {
        Ok(Value::Null)
    }
}

struct Lane {
    doctor: LaneDoctor,
    chat: Arc<RecordingChat>,
    runtime: Arc<crate::test_runtime::TestRuntime>,
    semaphore: Arc<Semaphore>,
}

impl Lane {
    fn new(queue: SessionMessageQueue) -> Self {
        let chat = Arc::new(RecordingChat::default());
        let runtime = Arc::new(crate::test_runtime::TestRuntime::new(chat.clone()));
        let semaphore = Arc::new(Semaphore::new(1));
        let doctor = LaneDoctor {
            state: runtime.clone(),
            message_queue: Arc::new(MessageQueues::from(HashMap::from([(
                SESSION.to_string(),
                queue,
            )]))),
            session_locks: Arc::new(RwLock::new(HashMap::from([(
                SESSION.to_string(),
                Arc::clone(&semaphore),
            )]))),
            active_runs: Arc::default(),
            active_runs_by_session: Arc::default(),
            active_thinking_text: Arc::default(),
            active_tool_calls: Arc::default(),
            active_partial_assistant: Arc::default(),
            active_reply_medium: Arc::default(),
            terminal_runs: Arc::default(),
            mode: MessageQueueMode::Followup,
            confirm_delay: Duration::ZERO,
        };
        Self {
            doctor,
            chat,
            runtime,
            semaphore,
        }
    }

    fn with_queued(texts: &[&str]) -> Self {
        Self::new(SessionMessageQueue {
            messages: texts
                .iter()
                .map(|text| QueuedMessage::new(json!({ "text": text, "_conn_id": "gone" })))
                .collect(),
            ..Default::default()
        })
    }

    fn sent_texts(&self) -> Vec<String> {
        self.chat
            .sent
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .filter_map(|params| params["text"].as_str().map(String::from))
            .collect()
    }

    fn recovered_broadcasts(&self) -> usize {
        self.runtime
            .broadcasts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .filter(|(_, payload)| payload["state"] == "lane_recovered")
            .count()
    }
}

#[test]
fn a_lane_is_stuck_only_with_nothing_running() {
    let stranded = LaneSnapshot {
        permit_free: true,
        queued: 2,
        ..Default::default()
    };
    assert!(stranded.is_stuck());
    assert_eq!(stranded.wait_reason(), WaitReason::Recovering);

    let busy = LaneSnapshot {
        run: RunMarker::Live,
        ..stranded
    };
    assert!(!busy.is_stuck());
    assert_eq!(busy.wait_reason(), WaitReason::ActiveRun);

    let held = LaneSnapshot {
        permit_free: false,
        ..stranded
    };
    assert!(!held.is_stuck(), "a run between admission and registration");

    let parked = LaneSnapshot {
        parked: true,
        ..stranded
    };
    assert!(!parked.is_stuck());
    assert_eq!(parked.wait_reason(), WaitReason::QuotaWait);

    let idle = LaneSnapshot {
        permit_free: true,
        ..Default::default()
    };
    assert!(!idle.is_stuck());

    let dead_marker = LaneSnapshot {
        run: RunMarker::Dead,
        permit_free: true,
        ..Default::default()
    };
    assert!(dead_marker.is_stuck());

    let steering_left = LaneSnapshot {
        permit_free: true,
        steering: 1,
        ..Default::default()
    };
    assert!(steering_left.is_stuck());
}

#[test]
fn a_drain_is_stuck_only_after_its_grace() {
    let draining = |elapsed: Option<Duration>| LaneSnapshot {
        permit_free: true,
        queued: 1,
        draining_for: Some(elapsed),
        ..Default::default()
    };
    assert!(!draining(Some(Duration::from_millis(5))).is_stuck());
    assert!(draining(Some(DRAIN_GRACE)).is_stuck());
    assert!(draining(None).is_stuck(), "a drain with no start time");
}

/// The production incident: messages left in the queue after the run that
/// should have drained them went elsewhere.
#[tokio::test]
async fn a_stranded_queue_is_replayed_in_its_own_session() {
    let lane = Lane::with_queued(&["first", "second"]);
    assert!(lane.doctor.recover(SESSION, LaneCheck::Send).await);
    assert_eq!(lane.sent_texts(), ["first"]);
    let sent = lane.chat.sent.lock().unwrap()[0].clone();
    assert_eq!(sent["_session_key"], SESSION);
    assert_eq!(sent["_queued_replay"], true);
    assert_eq!(lane.recovered_broadcasts(), 1);
    // The replayed run drains the rest when it ends.
    let queues = lane.doctor.message_queue.read().await;
    assert_eq!(queues[SESSION].messages.len(), 1);
    assert!(!queues[SESSION].draining);
}

#[tokio::test]
async fn a_lane_with_a_live_run_is_left_alone() {
    let lane = Lane::with_queued(&["waiting"]);
    let _permit = Arc::clone(&lane.semaphore).try_acquire_owned().unwrap();
    let task = tokio::spawn(std::future::pending::<()>());
    lane.doctor
        .active_runs
        .write()
        .await
        .insert("run".into(), task.abort_handle());
    lane.doctor
        .active_runs_by_session
        .write()
        .await
        .insert(SESSION.into(), "run".into());

    assert!(!lane.doctor.recover(SESSION, LaneCheck::Watchdog).await);
    assert!(lane.sent_texts().is_empty());
    assert_eq!(lane.recovered_broadcasts(), 0);
    task.abort();
}

#[tokio::test]
async fn a_fresh_drain_is_left_alone() {
    let lane = Lane::new(SessionMessageQueue {
        messages: [QueuedMessage::new(json!({ "text": "next" }))]
            .into_iter()
            .collect(),
        draining: true,
        draining_since: Some(std::time::Instant::now()),
        ..Default::default()
    });
    assert!(!lane.doctor.recover(SESSION, LaneCheck::Stop).await);
    assert!(lane.sent_texts().is_empty());
}

#[tokio::test]
async fn a_drain_that_never_finished_is_restarted() {
    let lane = Lane::new(SessionMessageQueue {
        messages: [QueuedMessage::new(json!({ "text": "next" }))]
            .into_iter()
            .collect(),
        draining: true,
        draining_since: std::time::Instant::now().checked_sub(DRAIN_GRACE * 2),
        ..Default::default()
    });
    assert!(lane.doctor.recover(SESSION, LaneCheck::Stop).await);
    assert_eq!(lane.sent_texts(), ["next"]);
}

/// A run whose task died without cleaning up still marks the session
/// active; the marker goes, and the session is idle again.
#[tokio::test]
async fn a_dead_run_marker_is_cleared() {
    let lane = Lane::with_queued(&[]);
    let task = tokio::spawn(async {});
    let handle = task.abort_handle();
    task.await.unwrap();
    lane.doctor
        .active_runs
        .write()
        .await
        .insert("dead".into(), handle);
    lane.doctor
        .active_runs_by_session
        .write()
        .await
        .insert(SESSION.into(), "dead".into());
    lane.doctor
        .active_thinking_text
        .write()
        .await
        .insert(SESSION.into(), "…".into());

    assert_eq!(lane.doctor.recover_all().await, 1);
    assert!(lane.doctor.active_runs_by_session.read().await.is_empty());
    assert!(lane.doctor.active_runs.read().await.is_empty());
    assert!(lane.doctor.active_thinking_text.read().await.is_empty());
    assert_eq!(lane.doctor.snapshot(SESSION).await.run, RunMarker::None);
}

#[tokio::test]
async fn the_watchdog_ignores_idle_sessions() {
    let lane = Lane::with_queued(&[]);
    assert_eq!(lane.doctor.recover_all().await, 0);
    assert_eq!(lane.recovered_broadcasts(), 0);
}
