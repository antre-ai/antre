//! The automatic triggers: before a turn, and during a run that outgrew the
//! context.

use {
    antre_agents::model::LlmProvider,
    antre_config::CompactionConfig,
    serde_json::Value,
    tracing::{info, warn},
};

use crate::{
    auto_compact::{CompactionTrigger, estimate_next_input},
    compaction_run::{is_compaction_message, message_tokens},
    service::filter_public_history,
    types::{BroadcastOpts, broadcast, estimate_text_tokens, session_token_usage_from_messages},
};

use super::compactor::{CompactionOrder, Compactor};

/// The turn a compaction runs for.
#[derive(Clone)]
pub(crate) struct TurnCompaction {
    pub compactor: Compactor,
    pub session_key: String,
    pub run_id: String,
    pub private_context: bool,
    /// The turn replays a message an earlier run stored.
    pub resumed: bool,
}

/// What a run needs to compact its session while it works.
pub(crate) struct RunCompaction {
    turn: TurnCompaction,
    /// Tokens the context may still grow by before the warm-up.
    headroom: u64,
}

/// Counts what a run adds to the session and starts the summary once, when
/// the context nears its trigger.
pub(crate) struct GrowthWatch {
    turn: TurnCompaction,
    headroom: Option<u64>,
}

impl TurnCompaction {
    /// Compact before the request of this turn when it would cross the
    /// trigger. Returns the context to send, without the turn's own message.
    /// Runs in the background part of a turn: the message is already stored.
    pub(crate) async fn before_turn(
        &self,
        provider: &dyn LlmProvider,
        history: &[Value],
        text: &str,
        config: &CompactionConfig,
    ) -> Option<Vec<Value>> {
        let limits = provider.context_limits();
        let context_window = u64::from(provider.context_window());
        let trigger = CompactionTrigger::new(context_window, limits.max_output, config);
        let usage = session_token_usage_from_messages(history);
        let estimated_next_input = estimate_next_input(&usage, history, text);
        if !trigger.should_compact(estimated_next_input) {
            return None;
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
        self.run(start, details, true).await
    }

    /// Compact after a request of this run overflowed, then return the
    /// context to retry with.
    pub(crate) async fn during_run(&self) -> Option<Vec<Value>> {
        let details = serde_json::json!({ "reason": "context_window_exceeded" });
        self.run(details.clone(), details, false).await
    }

    async fn run(&self, start: Value, done: Value, before_turn: bool) -> Option<Vec<Value>> {
        self.announce("start", start).await;
        let order = CompactionOrder {
            session_key: &self.session_key,
            params: &Value::Null,
            private_context: self.private_context,
            before_stored_message: before_turn,
        };
        let compacted = match self.compactor.compact(order).await {
            Ok(_) => self
                .compactor
                .session_store
                .read_context(&self.session_key)
                .await
                .map_err(|error| error.to_string()),
            Err(error) => Err(error.to_string()),
        };
        let mut history = match compacted {
            Ok(context) => context.messages,
            Err(error) => {
                warn!(session = %self.session_key, %error, "auto-compact failed, keeping the full history");
                self.announce(
                    "error",
                    serde_json::json!({ "error": { "message": error } }),
                )
                .await;
                return None;
            },
        };
        // The mode, tokens and boundary are on the `compact` event the
        // compaction itself sent; hooks and webhooks find it by this marker.
        let mut done = done;
        merge(
            &mut done,
            serde_json::json!({ "compactBroadcastPath": "inner" }),
        );
        self.announce("done", done).await;

        if before_turn && history.last().is_some_and(|last| self.is_own_message(last)) {
            history.pop();
        }
        if !self.private_context {
            history = filter_public_history(history);
        }
        Some(history)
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

    /// Prepare the summary of the next compaction if it is close.
    pub(crate) fn warm_up_after_turn(&self) {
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
        let headroom = trigger
            .warm_up_point()
            .saturating_sub(estimate_next_input(&usage, history, text));
        RunCompaction {
            turn: self,
            headroom,
        }
    }
}

impl RunCompaction {
    pub(crate) async fn compact(&self) -> Option<Vec<Value>> {
        self.turn.during_run().await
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
