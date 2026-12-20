//! The hooks around a compaction: `PreCompact` may refuse it or tell the
//! summary what to keep, `SessionStart` may tell the agent what to know after
//! it.

use {
    antre_common::hooks::{
        CompactTrigger, HookEvent, HookPayload, HookReplies, SessionStartSource,
    },
    antre_protocol::{HookNotice, MessageOrigin},
    antre_sessions::PersistedMessage,
    serde_json::{Value, json},
    tracing::warn,
};

use {
    super::compactor::{CompactionFailure, CompactionOrder, Compactor},
    crate::prompt::resolve_channel_runtime_context,
};

/// The most characters kept of what the hooks of one event print.
const MAX_HOOK_CHARS: usize = 10_000;

/// What a `SessionStart` hook told the agent, as stored.
pub(super) struct HookContext {
    pub message: Value,
    /// For the clients on this session.
    pub event: Value,
}

impl Compactor {
    /// Ask the `PreCompact` hooks. Returns what they want the summary to keep.
    pub(super) async fn before_compaction(
        &self,
        order: &CompactionOrder<'_>,
        message_count: usize,
    ) -> Result<Option<String>, CompactionFailure> {
        let typed = match order.trigger {
            CompactTrigger::Manual => order.params.get("instructions").and_then(Value::as_str),
            CompactTrigger::Auto | CompactTrigger::Reactive => None,
        };
        let replies = self
            .hook_replies(HookPayload::BeforeCompaction {
                session_key: order.session_key.to_string(),
                message_count,
                trigger: order.trigger,
                custom_instructions: typed.unwrap_or_default().to_string(),
            })
            .await;
        match replies.refusal {
            Some(reason) => Err(CompactionFailure::Refused(reason)),
            None => Ok(replies.context(MAX_HOOK_CHARS)),
        }
    }

    /// Tell the `SessionStart` hooks that the session goes on from a summary,
    /// and store what they print after it. `private`: no public turn may read
    /// this session, so the output of a hook, which nobody vetted for a shared
    /// channel, can join it.
    pub(super) async fn after_boundary(
        &self,
        order: &CompactionOrder<'_>,
        private: bool,
    ) -> Option<HookContext> {
        let session_key = order.session_key;
        let entry = self.session_metadata.get(session_key).await;
        let channel = resolve_channel_runtime_context(session_key, entry.as_ref());
        let replies = self
            .hook_replies(HookPayload::SessionStart {
                session_key: session_key.to_string(),
                source: SessionStartSource::Compact,
                channel: (!channel.is_empty()).then_some(channel),
            })
            .await;
        let text = replies.context(MAX_HOOK_CHARS).filter(|_| private)?;
        let origin = MessageOrigin::Hook(HookNotice {
            event: HookEvent::SessionStart.to_string(),
            output: text.clone(),
        });
        let message = PersistedMessage::sent_by_system(
            format!(
                "[A {} hook of this installation printed this after the compaction]\n\n{text}",
                HookEvent::SessionStart
            ),
            origin.clone(),
        )
        .to_value();
        if let Err(error) = self.session_store.append(session_key, &message).await {
            warn!(session = %session_key, %error, "could not store the output of a SessionStart hook");
            return None;
        }
        let stored = self.session_store.count(session_key).await.unwrap_or(0);
        self.count_entries(session_key, stored, order.unattended)
            .await;
        Some(HookContext {
            event: json!({
                "historyIndex": stored.saturating_sub(1),
                "content": message["content"],
                "origin": origin,
            }),
            message,
        })
    }

    async fn hook_replies(&self, payload: HookPayload) -> HookReplies {
        match &self.hook_registry {
            Some(hooks) => hooks.dispatch_for_replies(&payload).await,
            None => HookReplies::default(),
        }
    }
}

/// Whether a hook printed `message` after a compaction.
pub(super) fn is_hook_context(message: &Value) -> bool {
    message.pointer("/origin/kind").and_then(Value::as_str) == Some("hook")
}
