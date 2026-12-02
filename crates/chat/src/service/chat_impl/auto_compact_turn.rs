use {
    antre_agents::model::LlmProvider,
    antre_config::CompactionConfig,
    antre_service_traits::ChatService,
    serde_json::Value,
    tracing::{info, warn},
};

use crate::{
    auto_compact::{CompactionTrigger, estimate_next_input},
    service::LiveChatService,
    types::{BroadcastOpts, broadcast, estimate_text_tokens, session_token_usage_from_messages},
};

impl LiveChatService {
    /// Compacts the session before a turn when the next request would cross
    /// the trigger. Returns whether the stored history changed.
    ///
    /// Public contexts (shared channels) compact too, without the silent
    /// memory turn, so their content never reaches private memory.
    pub(super) async fn auto_compact_before_send(
        &self,
        session_key: &str,
        provider: &dyn LlmProvider,
        history: &[Value],
        text: &str,
        config: &CompactionConfig,
        private_context: bool,
    ) -> bool {
        let limits = provider.context_limits();
        let context_window = u64::from(provider.context_window());
        let trigger = CompactionTrigger::new(context_window, limits.max_output, config);
        let usage = session_token_usage_from_messages(history);
        let estimated_next_input = estimate_next_input(&usage, history, text);
        if !trigger.should_compact(estimated_next_input) {
            return false;
        }

        info!(
            session = %session_key,
            estimated_next_input,
            context_window,
            input_budget = trigger.input_budget,
            ceiling = ?trigger.ceiling,
            threshold = trigger.threshold,
            new_message_tokens = estimate_text_tokens(text),
            "auto-compact triggered"
        );
        let message_count = history.len();
        let total_tokens = estimated_next_input;
        broadcast(
            &self.state,
            "chat",
            serde_json::json!({
                "sessionKey": session_key,
                "state": "auto_compact",
                "phase": "start",
                "messageCount": message_count,
                "totalTokens": total_tokens,
                "inputTokens": usage.current_request_input_tokens,
                "outputTokens": usage.current_request_output_tokens,
                "estimatedNextInputTokens": estimated_next_input,
                "sessionInputTokens": usage.session_input_tokens,
                "sessionOutputTokens": usage.session_output_tokens,
                "contextWindow": context_window,
                "contextWindowKnown": limits.window.is_some(),
                "inputBudget": trigger.input_budget,
                "compactThreshold": trigger.threshold,
                "compactCeiling": trigger.ceiling,
            }),
            BroadcastOpts::default(),
        )
        .await;

        let params = serde_json::json!({
            "_session_key": session_key,
            "_private_context": private_context,
        });
        match self.compact(params).await {
            Ok(_) => {
                // Lifecycle signal only: the mode/token metadata is on the
                // `chat.compact done` event `compact()` broadcasts, which the
                // `inner` marker points hook and webhook consumers to.
                broadcast(
                    &self.state,
                    "chat",
                    serde_json::json!({
                        "sessionKey": session_key,
                        "state": "auto_compact",
                        "phase": "done",
                        "messageCount": message_count,
                        "totalTokens": total_tokens,
                        "contextWindow": context_window,
                        "compactBroadcastPath": "inner",
                    }),
                    BroadcastOpts::default(),
                )
                .await;
                true
            },
            Err(error) => {
                warn!(session = %session_key, %error, "auto-compact failed, proceeding with full history");
                broadcast(
                    &self.state,
                    "chat",
                    serde_json::json!({
                        "sessionKey": session_key,
                        "state": "auto_compact",
                        "phase": "error",
                        "error": { "message": error.to_string() },
                    }),
                    BroadcastOpts::default(),
                )
                .await;
                false
            },
        }
    }
}
