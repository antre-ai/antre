//! Compacts large conversations nobody uses any more, so that the next message
//! does not pay for the whole context once the provider's cache expired. Off
//! unless `chat.compaction.idle_minutes` is set.

use std::{collections::HashMap, sync::Arc, time::Duration};

use {
    antre_common::hooks::CompactTrigger,
    antre_config::{AntreConfig, schema::MIN_IDLE_COMPACTION_TOKENS},
    antre_sessions::metadata::SessionEntry,
    serde_json::Value,
    tracing::{info, warn},
};

use crate::{
    auto_compact::estimate_next_input,
    session_compaction::CompactionOrder,
    types::{now_ms, session_token_usage_from_messages},
};

use super::{super::types::LiveChatService, queue_drain};

const PERIOD: Duration = Duration::from_secs(60);

/// What the idle check remembers between two rounds.
pub struct IdleSessions {
    /// Older conversations are left alone: turning the setting on must not
    /// summarize every session there is.
    since: u64,
    /// `updated_at` of the sessions already looked at, so that each is
    /// looked at once for every time it goes idle.
    checked: HashMap<String, u64>,
}

impl IdleSessions {
    /// Watches the sessions used after `since`, in Unix milliseconds.
    #[must_use]
    pub fn new(since: u64) -> Self {
        Self {
            since,
            checked: HashMap::new(),
        }
    }

    fn due(&mut self, entry: &SessionEntry, idle_before: u64) -> bool {
        let due = entry.updated_at >= self.since
            && entry.updated_at <= idle_before
            && !entry.archived
            // Its own program keeps the context of such a session.
            && entry.external_agent_kind.is_none()
            && self.checked.get(&entry.key) != Some(&entry.updated_at);
        if due {
            self.checked.insert(entry.key.clone(), entry.updated_at);
        }
        due
    }
}

impl LiveChatService {
    /// Look for idle conversations once a minute.
    pub fn spawn_idle_compaction(self: &Arc<Self>) {
        let chat = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut sessions = IdleSessions::new(now_ms());
            let mut interval = tokio::time::interval(PERIOD);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                interval.tick().await;
                let Some(chat) = chat.upgrade() else {
                    return;
                };
                chat.compact_idle_sessions(&mut sessions, now_ms()).await;
            }
        });
    }

    /// One round, at `now` in Unix milliseconds. Returns how many
    /// conversations were compacted.
    #[tracing::instrument(skip_all)]
    pub async fn compact_idle_sessions(&self, sessions: &mut IdleSessions, now: u64) -> usize {
        let config = antre_config::discover_and_load();
        let idle_minutes = config.chat.compaction.idle_minutes;
        if idle_minutes == 0 {
            return 0;
        }
        let idle = Duration::from_secs(u64::from(idle_minutes) * 60);
        let idle_before = now.saturating_sub(u64::try_from(idle.as_millis()).unwrap_or(u64::MAX));
        let entries = self.session_metadata.list().await;
        sessions
            .checked
            .retain(|key, _| entries.iter().any(|entry| &entry.key == key));
        let mut compacted = 0;
        for entry in entries {
            if sessions.due(&entry, idle_before) && self.compact_idle(&entry, &config).await {
                compacted += 1;
            }
        }
        compacted
    }

    async fn compact_idle(&self, entry: &SessionEntry, config: &AntreConfig) -> bool {
        let session_key = entry.key.as_str();
        // A parked run sends its message again, so the message has to stay.
        if self.compaction_health.holds_back(session_key)
            || crate::quota_wait::pending(session_key).is_some()
            || !self.is_large(session_key, config).await
        {
            return false;
        }
        let semaphore = self.session_semaphore(session_key).await;
        if semaphore.available_permits() == 0 {
            return false;
        }
        // A room may be shared: its content never goes to the owner's memory.
        let private_context = entry.channel_binding.is_none();
        let compactor = self.compactor();
        // Written before the session is taken, so that a message sent
        // meanwhile does not wait for a model.
        compactor.prepare(session_key, private_context).await;

        let Ok(permit) = semaphore.try_acquire_owned() else {
            return false;
        };
        let current = self.session_metadata.get(session_key).await;
        let untouched = current.is_some_and(|current| current.updated_at == entry.updated_at);
        let compacted = if untouched {
            compactor
                .compact(CompactionOrder {
                    session_key,
                    params: &Value::Null,
                    private_context,
                    before_stored_message: false,
                    trigger: CompactTrigger::Auto,
                    unattended: true,
                })
                .await
                .inspect(|_| self.compaction_health.compacted(session_key))
                .inspect(|_| info!(session = %session_key, "compacted an idle conversation"))
                .inspect_err(
                    |error| warn!(session = %session_key, %error, "could not compact an idle conversation"),
                )
                .is_ok()
        } else {
            false
        };
        drop(permit);
        queue_drain::drain_and_replay(
            &self.message_queue,
            session_key,
            self.config.chat.message_queue_mode,
            &self.state,
        )
        .await;
        compacted
    }

    async fn is_large(&self, session_key: &str, config: &AntreConfig) -> bool {
        let Ok(context) = self.session_store.read_context(session_key).await else {
            return false;
        };
        let usage = session_token_usage_from_messages(&context.messages);
        let max_result = config.tools.max_tool_result_bytes;
        estimate_next_input(&usage, &context.messages, "", max_result)
            >= config
                .chat
                .compaction
                .idle_min_tokens
                .max(MIN_IDLE_COMPACTION_TOKENS)
    }
}
