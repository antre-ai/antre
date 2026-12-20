//! The automatic triggers: before a turn, and during a run that outgrew the
//! context.

use {
    antre_agents::{model::LlmProvider, runner::RunnerEvent},
    antre_common::hooks::CompactTrigger,
    antre_config::CompactionConfig,
    antre_sessions::{PersistedMessage, compaction::CompactionPause},
    serde_json::Value,
    tracing::{info, warn},
};

use crate::{
    auto_compact::{CompactionTrigger, estimate_next_input},
    channel_compaction::notify_channels,
    compaction_run::{is_compaction_message, message_tokens},
    service::filter_public_history,
    types::{BroadcastOpts, broadcast, estimate_text_tokens, session_token_usage_from_messages},
};

use super::{
    compactor::{CompactionFailure, CompactionOrder, Compactor},
    health::Permission,
    hooks::is_hook_context,
};

/// What a compaction check did for a turn.
#[derive(Default)]
pub(crate) struct TurnStart {
    /// The context to send, without the turn's own message, when it changed.
    pub history: Option<Vec<Value>>,
    /// Entries added to the transcript after the turn's message.
    pub stored: usize,
    /// Nothing was compacted and a run goes on past `max_context_tokens`, up
    /// to the window.
    pub past_ceiling: bool,
}

/// The turn a compaction runs for.
#[derive(Clone)]
pub(crate) struct TurnCompaction {
    pub compactor: Compactor,
    pub session_key: String,
    pub run_id: String,
    pub private_context: bool,
    /// The turn replays a message an earlier run stored.
    pub resumed: bool,
    pub max_tool_result_bytes: usize,
}

/// What a run needs to compact its session while it works.
pub(crate) struct RunCompaction {
    turn: TurnCompaction,
    /// Tokens the context may still grow by before the warm-up.
    headroom: u64,
}

type EventCallback = Box<dyn Fn(RunnerEvent) + Send + Sync>;

/// Counts what a run adds to the session and starts the summary once, when
/// the context nears its trigger.
pub(crate) struct GrowthWatch {
    turn: TurnCompaction,
    headroom: Option<u64>,
}

impl TurnCompaction {
    /// Compact before the request of this turn when it would cross the
    /// trigger. Runs in the background part of a turn: the message is already stored.
    pub(crate) async fn before_turn(
        &self,
        provider: &dyn LlmProvider,
        history: &[Value],
        text: &str,
        config: &CompactionConfig,
    ) -> TurnStart {
        let limits = provider.context_limits();
        let context_window = u64::from(provider.context_window());
        let trigger = CompactionTrigger::new(context_window, limits.max_output, config);
        let usage = session_token_usage_from_messages(history);
        let estimated_next_input =
            estimate_next_input(&usage, history, text, self.max_tool_result_bytes);
        if !trigger.should_compact(estimated_next_input) {
            return TurnStart::default();
        }
        info!(
            session = %self.session_key,
            estimated_next_input,
            context_window,
            input_budget = trigger.input_budget,
            ceiling = ?trigger.ceiling,
            threshold = trigger.threshold,
            new_message_tokens = estimate_text_tokens(text),
            "auto-compact triggered"
        );
        let details = serde_json::json!({
            "messageCount": history.len(),
            "totalTokens": estimated_next_input,
            "contextWindow": context_window,
        });
        let mut start = details.clone();
        merge(
            &mut start,
            serde_json::json!({
                "inputTokens": usage.current_request_input_tokens,
                "outputTokens": usage.current_request_output_tokens,
                "estimatedNextInputTokens": estimated_next_input,
                "sessionInputTokens": usage.session_input_tokens,
                "sessionOutputTokens": usage.session_output_tokens,
                "contextWindowKnown": limits.window.is_some(),
                "inputBudget": trigger.input_budget,
                "compactThreshold": trigger.threshold,
                "compactCeiling": trigger.ceiling,
            }),
        );
        self.run(start, details, CompactTrigger::Auto).await
    }

    /// Compact after a request of this run overflowed, then return the
    /// context to retry with. A run stopped by `max_context_tokens` whose
    /// session stopped compacting also goes on.
    async fn during_run(&self, had_ceiling: bool) -> TurnStart {
        let details = serde_json::json!({ "reason": "context_window_exceeded" });
        let mut retry = self
            .run(details.clone(), details, CompactTrigger::Reactive)
            .await;
        retry.past_ceiling &= had_ceiling;
        if retry.past_ceiling {
            retry.history = self.read_context().await.ok();
        }
        retry
    }

    async fn run(&self, start: Value, done: Value, trigger: CompactTrigger) -> TurnStart {
        let before_turn = trigger == CompactTrigger::Auto;
        let health = &self.compactor.health;
        match health.request(&self.session_key) {
            Permission::Granted => {},
            Permission::Paused => {
                return TurnStart {
                    past_ceiling: true,
                    ..TurnStart::default()
                };
            },
            Permission::JustPaused(pause) => return self.announce_pause(pause, None).await,
        }
        self.announce("start", start).await;
        let order = CompactionOrder {
            session_key: &self.session_key,
            params: &Value::Null,
            private_context: self.private_context,
            before_stored_message: before_turn,
            trigger,
            unattended: false,
        };
        let compacted = match self.compactor.compact(order).await {
            Ok(compacted) => self
                .read_context()
                .await
                .map(|history| (history, compacted.stored)),
            Err(error) => Err(error),
        };
        let (mut history, stored) = match compacted {
            Ok(compacted) => compacted,
            Err(CompactionFailure::Refused(reason)) => {
                info!(session = %self.session_key, reason, "a hook refused to compact");
                let first = health.refused(&self.session_key);
                self.announce(
                    "refused",
                    serde_json::json!({ "message": reason, "repeated": !first }),
                )
                .await;
                return TurnStart {
                    past_ceiling: true,
                    ..TurnStart::default()
                };
            },
            Err(error) => {
                warn!(session = %self.session_key, %error, "auto-compact failed, keeping the full history");
                let no_room = matches!(error, CompactionFailure::NoRoomFreed { .. });
                let error = error.to_string();
                if let Some(pause) = health.failed(&self.session_key, no_room) {
                    return self.announce_pause(pause, Some(error)).await;
                }
                self.announce(
                    "error",
                    serde_json::json!({ "error": { "message": error } }),
                )
                .await;
                return TurnStart::default();
            },
        };
        health.compacted(&self.session_key);
        // The mode, tokens and boundary are on the `compact` event the
        // compaction itself sent; hooks and webhooks find it by this marker.
        let mut done = done;
        merge(
            &mut done,
            serde_json::json!({ "compactBroadcastPath": "inner" }),
        );
        self.announce("done", done).await;

        if before_turn
            && let Some(last) = history.iter().rposition(|entry| !is_hook_context(entry))
            && self.is_own_message(&history[last])
        {
            history.remove(last);
        }
        TurnStart {
            history: Some(history),
            stored,
            past_ceiling: false,
        }
    }

    /// What the model of this turn may see of the session.
    async fn read_context(&self) -> Result<Vec<Value>, CompactionFailure> {
        let context = self
            .compactor
            .session_store
            .read_context(&self.session_key)
            .await
            .map_err(|error| CompactionFailure::Failed(error.to_string()))?;
        Ok(if self.private_context {
            context.messages
        } else {
            filter_public_history(context.messages)
        })
    }

    fn is_paused(&self) -> bool {
        self.compactor.health.paused(&self.session_key).is_some()
    }

    /// Say in the conversation, once, that compaction stopped and what the
    /// user can do.
    async fn announce_pause(&self, pause: CompactionPause, error: Option<String>) -> TurnStart {
        warn!(session = %self.session_key, ?pause, error, "automatic compaction paused");
        let notice = PersistedMessage::compaction_paused(pause);
        let stored = match self
            .compactor
            .session_store
            .append(&self.session_key, &notice.to_value())
            .await
        {
            Ok(()) => 1,
            Err(error) => {
                warn!(session = %self.session_key, %error, "could not store the notice of a paused compaction");
                0
            },
        };
        self.announce(
            "paused",
            serde_json::json!({
                "pause": pause,
                "message": pause.message(),
                "error": error.map(|message| serde_json::json!({ "message": message })),
            }),
        )
        .await;
        notify_channels(
            &self.compactor.state,
            &self.session_key,
            format!("⚠️ {}", pause.message()),
        )
        .await;
        TurnStart {
            history: None,
            stored,
            past_ceiling: true,
        }
    }

    fn is_own_message(&self, message: &Value) -> bool {
        message.get("role").and_then(Value::as_str) == Some("user")
            && !is_compaction_message(message)
            && (self.resumed
                || message.get("run_id").and_then(Value::as_str) == Some(self.run_id.as_str()))
    }

    async fn announce(&self, phase: &str, details: Value) {
        let mut payload = serde_json::json!({
            "runId": self.run_id,
            "sessionKey": self.session_key,
            "state": "auto_compact",
            "phase": phase,
        });
        merge(&mut payload, details);
        broadcast(
            &self.compactor.state,
            "chat",
            payload,
            BroadcastOpts::default(),
        )
        .await;
    }

    /// The turn got its answer. `one_call`: it ran without tools, which is a
    /// single model call that nothing else counts.
    pub(crate) fn completed(&self, one_call: bool) {
        let health = &self.compactor.health;
        if one_call {
            health.call_made(&self.session_key);
        }
        health.turn_completed(&self.session_key);
        // Prepares the next summary if it is close.
        self.spawn_warm_up(false);
    }

    fn spawn_warm_up(&self, near_trigger: bool) {
        let turn = self.clone();
        tokio::spawn(async move {
            turn.compactor
                .warm_up(&turn.session_key, turn.private_context, near_trigger)
                .await;
        });
    }

    /// For the run that starts with `history` and `text`.
    pub(crate) fn for_run(
        self,
        provider: &dyn LlmProvider,
        history: &[Value],
        text: &str,
        config: &CompactionConfig,
    ) -> RunCompaction {
        let trigger = CompactionTrigger::new(
            u64::from(provider.context_window()),
            provider.context_limits().max_output,
            config,
        );
        let usage = session_token_usage_from_messages(history);
        let headroom = trigger.warm_up_point().saturating_sub(estimate_next_input(
            &usage,
            history,
            text,
            self.max_tool_result_bytes,
        ));
        RunCompaction {
            turn: self,
            headroom,
        }
    }
}

impl RunCompaction {
    pub(crate) async fn compact(&self, had_ceiling: bool) -> TurnStart {
        self.turn.during_run(had_ceiling).await
    }

    /// The session is over its limit and stays so: a run must not stop there.
    pub(crate) fn is_paused(&self) -> bool {
        self.turn.is_paused()
    }

    /// `on_event`, counting the model calls it hears of.
    pub(crate) fn counting(&self, on_event: EventCallback) -> EventCallback {
        let health = std::sync::Arc::clone(&self.turn.compactor.health);
        let session_key = self.turn.session_key.clone();
        Box::new(move |event| {
            if matches!(event, RunnerEvent::Iteration(_)) {
                health.call_made(&session_key);
            }
            on_event(event);
        })
    }

    pub(crate) fn watch(&self) -> GrowthWatch {
        GrowthWatch {
            turn: self.turn.clone(),
            headroom: Some(self.headroom),
        }
    }
}

impl GrowthWatch {
    /// A message joined the session.
    pub(crate) fn grew(&mut self, message: &Value) {
        let Some(headroom) = self.headroom else {
            return;
        };
        self.headroom = headroom.checked_sub(message_tokens(message));
        if self.headroom.is_none() {
            self.turn.spawn_warm_up(true);
        }
    }
}

fn merge(payload: &mut Value, details: Value) {
    if let (Some(object), Value::Object(details)) = (payload.as_object_mut(), details) {
        object.extend(details);
    }
}
