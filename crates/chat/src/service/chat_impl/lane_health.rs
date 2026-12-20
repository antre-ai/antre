//! A session lane that says it is busy with no run behind it: detected on
//! send, on stop and periodically, then released and drained.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use {
    antre_config::MessageQueueMode,
    tokio::{
        sync::{RwLock, Semaphore},
        task::{AbortHandle, JoinHandle},
    },
    tracing::{info, warn},
};

use crate::{
    runtime::ChatRuntime,
    service::{
        LiveChatService,
        queue_journal::MessageQueues,
        types::{ActiveAssistantDraft, ActiveToolCall},
    },
    types::{BroadcastOpts, ReplyMedium, broadcast},
};

use super::queue_drain;

/// A drain normally hands over to a run within milliseconds.
const DRAIN_GRACE: Duration = Duration::from_secs(30);
/// A run that just ended frees its permit a moment before its drain starts;
/// a lane must look stuck twice, this far apart, before it is touched.
const CONFIRM_DELAY: Duration = Duration::from_millis(500);
const WATCHDOG_PERIOD: Duration = Duration::from_secs(60);

/// What noticed the lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::service) enum LaneCheck {
    Send,
    Stop,
    Watchdog,
}

impl LaneCheck {
    pub(in crate::service) fn as_str(self) -> &'static str {
        match self {
            Self::Send => "send",
            Self::Stop => "stop",
            Self::Watchdog => "watchdog",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(in crate::service) enum RunMarker {
    #[default]
    None,
    Live,
    /// The session names a run whose task is gone.
    Dead,
}

#[derive(Debug, Clone, Copy, Default)]
pub(in crate::service) struct LaneSnapshot {
    pub(in crate::service) run: RunMarker,
    pub(in crate::service) permit_free: bool,
    pub(in crate::service) parked: bool,
    pub(in crate::service) queued: usize,
    pub(in crate::service) steering: usize,
    /// `Some` while a drain is in progress; `Some(None)` when its start is
    /// unknown.
    pub(in crate::service) draining_for: Option<Option<Duration>>,
}

/// Why a message waits, as shown next to it in the chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::service) enum WaitReason {
    ActiveRun,
    QuotaWait,
    Recovering,
}

impl WaitReason {
    pub(in crate::service) fn as_str(self) -> &'static str {
        match self {
            Self::ActiveRun => "active_run",
            Self::QuotaWait => "quota_wait",
            Self::Recovering => "recovering",
        }
    }
}

impl LaneSnapshot {
    #[must_use]
    pub(in crate::service) fn is_stuck(&self) -> bool {
        if self.run == RunMarker::Live || !self.permit_free || self.parked {
            return false;
        }
        if self.run == RunMarker::Dead {
            return true;
        }
        match self.draining_for {
            Some(elapsed) => elapsed.is_none_or(|elapsed| elapsed >= DRAIN_GRACE),
            None => self.queued > 0 || self.steering > 0,
        }
    }

    #[must_use]
    pub(in crate::service) fn wait_reason(&self) -> WaitReason {
        if self.parked {
            WaitReason::QuotaWait
        } else if self.is_stuck() {
            WaitReason::Recovering
        } else {
            WaitReason::ActiveRun
        }
    }
}

/// The lane state a check reads and a recovery clears; cheap to clone into a
/// spawned task.
#[derive(Clone)]
pub(in crate::service) struct LaneDoctor {
    pub(in crate::service) state: Arc<dyn ChatRuntime>,
    pub(in crate::service) message_queue: Arc<MessageQueues>,
    pub(in crate::service) session_locks: Arc<RwLock<HashMap<String, Arc<Semaphore>>>>,
    pub(in crate::service) active_runs: Arc<RwLock<HashMap<String, AbortHandle>>>,
    pub(in crate::service) active_runs_by_session: Arc<RwLock<HashMap<String, String>>>,
    pub(in crate::service) active_thinking_text: Arc<RwLock<HashMap<String, String>>>,
    pub(in crate::service) active_tool_calls: Arc<RwLock<HashMap<String, Vec<ActiveToolCall>>>>,
    pub(in crate::service) active_partial_assistant:
        Arc<RwLock<HashMap<String, ActiveAssistantDraft>>>,
    pub(in crate::service) active_reply_medium: Arc<RwLock<HashMap<String, ReplyMedium>>>,
    pub(in crate::service) terminal_runs: Arc<RwLock<HashSet<String>>>,
    pub(in crate::service) mode: MessageQueueMode,
    pub(in crate::service) confirm_delay: Duration,
}

impl LiveChatService {
    pub(in crate::service) fn lane_doctor(&self) -> LaneDoctor {
        LaneDoctor {
            state: Arc::clone(&self.state),
            message_queue: Arc::clone(&self.message_queue),
            session_locks: Arc::clone(&self.session_locks),
            active_runs: Arc::clone(&self.active_runs),
            active_runs_by_session: Arc::clone(&self.active_runs_by_session),
            active_thinking_text: Arc::clone(&self.active_thinking_text),
            active_tool_calls: Arc::clone(&self.active_tool_calls),
            active_partial_assistant: Arc::clone(&self.active_partial_assistant),
            active_reply_medium: Arc::clone(&self.active_reply_medium),
            terminal_runs: Arc::clone(&self.terminal_runs),
            mode: self.config.chat.message_queue_mode,
            confirm_delay: CONFIRM_DELAY,
        }
    }

    /// Check every session with a queue or a run marker once a minute.
    pub fn spawn_lane_watchdog(&self) {
        let doctor = self.lane_doctor();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(WATCHDOG_PERIOD);
            interval.tick().await;
            loop {
                interval.tick().await;
                doctor.recover_all().await;
            }
        });
    }

    /// Watch a spawned run: if its task panics, nothing after the panic ran,
    /// so release the session and answer what queued behind it.
    pub(in crate::service) fn supervise_run(
        &self,
        handle: JoinHandle<()>,
        run_id: String,
        session_key: String,
    ) {
        let doctor = self.lane_doctor();
        tokio::spawn(async move {
            let Err(error) = handle.await else {
                return;
            };
            if !error.is_panic() {
                return;
            }
            warn!(run_id = %run_id, session = %session_key, "chat run panicked; releasing its session");
            doctor.clear_run(&run_id, &session_key).await;
            broadcast(
                &doctor.state,
                "chat",
                serde_json::json!({
                    "runId": run_id,
                    "sessionKey": session_key,
                    "state": "error",
                    "error": {
                        "type": "run_crashed",
                        "title": "Reply failed",
                        "title_key": "errors:chat.runCrashed.title",
                        "detail": "The reply stopped on an internal error. Send the message again.",
                        "detail_key": "errors:chat.runCrashed.detail",
                    },
                }),
                BroadcastOpts::default(),
            )
            .await;
            queue_drain::drain_and_replay(
                &doctor.message_queue,
                &session_key,
                doctor.mode,
                &doctor.state,
            )
            .await;
        });
    }
}

impl LaneDoctor {
    pub(in crate::service) async fn snapshot(&self, session_key: &str) -> LaneSnapshot {
        let run = {
            let by_session = self.active_runs_by_session.read().await;
            match by_session.get(session_key) {
                None => RunMarker::None,
                Some(run_id) => match self.active_runs.read().await.get(run_id) {
                    Some(handle) if !handle.is_finished() => RunMarker::Live,
                    _ => RunMarker::Dead,
                },
            }
        };
        let permit_free = self
            .session_locks
            .read()
            .await
            .get(session_key)
            .is_none_or(|semaphore| semaphore.available_permits() > 0);
        let parked = crate::quota_wait::pending(session_key).is_some();
        let queues = self.message_queue.read().await;
        let queue = queues.get(session_key);
        LaneSnapshot {
            run,
            permit_free,
            parked,
            queued: queue.map_or(0, |queue| queue.messages.len()),
            steering: queue.map_or(0, |queue| queue.steering.len()),
            draining_for: queue
                .filter(|queue| queue.draining)
                .map(|queue| queue.draining_since.map(|since| since.elapsed())),
        }
    }

    /// Release the session if it is marked busy with nothing running, then
    /// answer its queue. Returns whether it was stuck.
    pub(in crate::service) async fn recover(&self, session_key: &str, trigger: LaneCheck) -> bool {
        if !self.snapshot(session_key).await.is_stuck() {
            return false;
        }
        tokio::time::sleep(self.confirm_delay).await;
        let snapshot = self.snapshot(session_key).await;
        if !snapshot.is_stuck() {
            return false;
        }
        warn!(
            session = %session_key,
            trigger = trigger.as_str(),
            run = ?snapshot.run,
            queued = snapshot.queued,
            draining_for = ?snapshot.draining_for,
            "session marked active with no live run; releasing it"
        );
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            antre_metrics::chat::STUCK_LANES_RECOVERED_TOTAL,
            "trigger" => trigger.as_str()
        )
        .increment(1);
        if snapshot.run == RunMarker::Dead {
            let run_id = self
                .active_runs_by_session
                .read()
                .await
                .get(session_key)
                .cloned();
            if let Some(run_id) = run_id {
                self.clear_run(&run_id, session_key).await;
            }
        }
        {
            let mut queues = self.message_queue.write().await;
            if let Some(queue) = queues.get_mut(session_key) {
                queue.draining = false;
                queue.draining_since = None;
            }
        }
        broadcast(
            &self.state,
            "chat",
            serde_json::json!({
                "sessionKey": session_key,
                "state": "lane_recovered",
                "queued": snapshot.queued,
            }),
            BroadcastOpts::default(),
        )
        .await;
        queue_drain::drain_and_replay(&self.message_queue, session_key, self.mode, &self.state)
            .await;
        true
    }

    /// Check every session that has a queue or a run marker.
    pub(in crate::service) async fn recover_all(&self) -> usize {
        let mut keys: HashSet<String> = self.message_queue.read().await.keys().cloned().collect();
        keys.extend(self.active_runs_by_session.read().await.keys().cloned());
        let mut recovered = 0;
        for key in keys {
            if self.recover(&key, LaneCheck::Watchdog).await {
                recovered += 1;
            }
        }
        if recovered > 0 {
            info!(recovered, "lane watchdog released stuck sessions");
        }
        recovered
    }

    /// Forget a run that can no longer clean up after itself.
    async fn clear_run(&self, run_id: &str, session_key: &str) {
        {
            let mut by_session = self.active_runs_by_session.write().await;
            if by_session.get(session_key).is_some_and(|id| id == run_id) {
                by_session.remove(session_key);
            }
            self.active_runs.write().await.remove(run_id);
        }
        self.terminal_runs.write().await.remove(run_id);
        self.active_thinking_text.write().await.remove(session_key);
        self.active_tool_calls.write().await.remove(session_key);
        self.active_reply_medium.write().await.remove(session_key);
        let mut partials = self.active_partial_assistant.write().await;
        if partials
            .get(session_key)
            .is_some_and(|draft| draft.run_id == run_id)
        {
            partials.remove(session_key);
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "lane_health_tests.rs"]
mod tests;
