use std::{path::Path, sync::Arc};

use {
    antre_agents::model::{
        LlmProvider, UNKNOWN_CONTEXT_WINDOW, values_to_chat_messages_with_tool_result_limit,
    },
    antre_common::hooks::{HookPayload, HookRegistry},
    antre_config::{CompactionConfig, CompactionMode, schema::FailoverConfig},
    antre_providers::ProviderRegistry,
    antre_service_traits::ServiceError,
    antre_sessions::{
        compaction::{CompactionBoundary, context_fingerprint},
        metadata::SqliteSessionMetadata,
        store::SessionStore,
    },
    serde_json::Value,
    tokio::sync::RwLock,
    tracing::{debug, info, warn},
};

use crate::{
    auto_compact::{CompactionTrigger, estimate_next_input},
    channel_compaction::notify_channels_of_compaction,
    compaction_request::CompactionRequest,
    compaction_run::{self, CompactionOutcome, is_compaction_message},
    memory_tools::AgentScopedMemoryWriter,
    prompt::{load_prompt_persona_for_agent, resolve_prompt_agent_id},
    runtime::ChatRuntime,
    service::filter_public_history,
    types::{
        BroadcastOpts, SummaryBudget, broadcast, compress_summary_in_history, estimate_text_tokens,
        memory_write_mode_allows_save, now_ms, session_token_usage_from_messages,
    },
};

use super::{
    drafts::{Draft, DraftSlots, PendingDraft},
    state::add_session_state,
};

/// Run id of a summary that only covers public messages, so a public turn
/// may read it; see `filter_public_history`.
const PUBLIC_SUMMARY_RUN: &str = "compaction";

/// One compaction to run.
pub(crate) struct CompactionOrder<'a> {
    pub session_key: &'a str,
    /// May name a `model` and `instructions`.
    pub params: &'a Value,
    /// Private contexts save memory notes first; public ones never write to
    /// the owner's memory.
    pub private_context: bool,
    /// The last stored entry is the user message of the turn about to start:
    /// leave it out, so it follows the summary word for word.
    pub before_stored_message: bool,
}

/// How one session compacts: its agent's settings and this run's request.
#[derive(Clone)]
struct Settings {
    agent_id: String,
    request: CompactionRequest,
    config: CompactionConfig,
    max_tool_result_bytes: usize,
}

#[derive(Clone)]
pub(crate) struct Compactor {
    pub providers: Arc<RwLock<ProviderRegistry>>,
    pub state: Arc<dyn ChatRuntime>,
    pub session_store: Arc<SessionStore>,
    pub session_metadata: Arc<SqliteSessionMetadata>,
    pub hook_registry: Option<Arc<HookRegistry>>,
    pub failover_config: FailoverConfig,
    pub drafts: Arc<DraftSlots>,
}

impl Compactor {
    /// Compact a session and return its new context. Waits for the summary,
    /// so callers must not hold up a `chat.send` with it.
    #[tracing::instrument(skip_all, fields(session = %order.session_key))]
    pub(crate) async fn compact(
        &self,
        order: CompactionOrder<'_>,
    ) -> Result<Vec<Value>, ServiceError> {
        let session_key = order.session_key;
        let context = self
            .session_store
            .read_context(session_key)
            .await
            .map_err(ServiceError::message)?;
        let mut transcript_len = context.transcript_len;
        let mut history = context.messages;
        if order.before_stored_message
            && context.appended > 0
            && history.last().is_some_and(is_user_message)
        {
            history.pop();
            transcript_len -= 1;
        }
        if history.is_empty() {
            return Err("nothing to compact".into());
        }
        let fingerprint = context_fingerprint(&history);

        self.dispatch(HookPayload::BeforeCompaction {
            session_key: session_key.to_string(),
            message_count: history.len(),
        })
        .await;

        let settings = self.settings(session_key, order.params).await;
        let provider = self.session_provider(session_key, &history).await;
        let window = provider
            .as_ref()
            .map_or(UNKNOWN_CONTEXT_WINDOW, |provider| provider.context_window());
        #[cfg(feature = "metrics")]
        let started = std::time::Instant::now();
        let (mut outcome, precomputed) = self
            .summarise(
                session_key,
                &settings,
                &history,
                window,
                order.private_context,
            )
            .await
            .map_err(|error| ServiceError::message(error.to_string()))?;
        #[cfg(feature = "metrics")]
        record_metrics(&outcome, precomputed, started);

        let budget = SummaryBudget::for_context_window(provider.as_ref().map(|_| window));
        if matches!(
            outcome.effective_mode,
            CompactionMode::Deterministic | CompactionMode::LlmReplace
        ) {
            outcome.history = compress_summary_in_history(outcome.history, budget);
        }
        if covers_only_public_messages(&history) {
            mark_summary_public(&mut outcome.history);
        }
        if order.private_context {
            let transcript = self
                .session_store
                .read(session_key)
                .await
                .unwrap_or_default();
            let goal_and_plan = self.state.goal_and_plan(session_key).await;
            add_session_state(
                &mut outcome.history,
                &transcript,
                goal_and_plan.as_deref(),
                budget.max_chars,
            );
        }

        // The boundary is written before anything announces it, so a turn that
        // starts on the announcement reads the compacted context.
        let boundary = CompactionBoundary::new(
            outcome.history.clone(),
            u32::try_from(transcript_len).unwrap_or(u32::MAX),
            Some(now_ms()),
        );
        let summary = boundary.summary.clone();
        let boundary_index = self
            .session_store
            .append_compaction_if_current(session_key, boundary, fingerprint)
            .await
            .map_err(ServiceError::message)?;
        self.drafts.discard(session_key);
        self.session_metadata
            .touch(
                session_key,
                u32::try_from(boundary_index + 1).unwrap_or(u32::MAX),
            )
            .await;
        info!(
            requested_mode = ?settings.config.mode,
            effective_mode = ?outcome.effective_mode,
            precomputed,
            input_tokens = outcome.input_tokens,
            output_tokens = outcome.output_tokens,
            summary_model = outcome.summary_model.as_deref(),
            messages = history.len(),
            "chat.compact: boundary appended"
        );

        let mut payload = serde_json::json!({
            "sessionKey": session_key,
            "state": "compact",
            "phase": "done",
            "precomputed": precomputed,
            "messageCount": history.len(),
            "totalTokens": text_tokens(&history),
            "boundary": {
                "historyIndex": boundary_index,
                "summary": summary,
                "compactedMessages": boundary_index,
            },
        });
        if let Some(provider) = &provider {
            payload["contextWindow"] = serde_json::json!(window);
            payload["contextWindowKnown"] =
                serde_json::json!(provider.context_limits().window.is_some());
        }
        let show_hint = settings.config.show_settings_hint;
        if let (Some(object), Value::Object(metadata)) = (
            payload.as_object_mut(),
            outcome.broadcast_metadata(show_hint),
        ) {
            object.extend(metadata);
        }
        broadcast(&self.state, "chat", payload, BroadcastOpts::default()).await;
        notify_channels_of_compaction(&self.state, session_key, &outcome, show_hint).await;

        if order.private_context {
            self.save_summary_file(session_key, &settings.agent_id, &summary)
                .await;
        }
        self.dispatch(HookPayload::AfterCompaction {
            session_key: session_key.to_string(),
            summary_len: summary.len(),
        })
        .await;
        Ok(outcome.history)
    }

    /// Write the summary ahead of the trigger when the session is close to
    /// it, without waiting. `near_trigger` skips the check for a caller that
    /// measured it.
    pub(crate) async fn warm_up(
        &self,
        session_key: &str,
        private_context: bool,
        near_trigger: bool,
    ) {
        if !cfg!(feature = "llm-compaction") {
            return;
        }
        let settings = self.settings(session_key, &Value::Null).await;
        if settings.config.mode != CompactionMode::Structured {
            return;
        }
        let history = match self.session_store.read_context(session_key).await {
            Ok(context) => context.messages,
            Err(error) => {
                warn!(session = %session_key, %error, "compaction warm-up could not read the session");
                return;
            },
        };
        let Some(provider) = self.session_provider(session_key, &history).await else {
            return;
        };
        if history.is_empty() {
            return;
        }
        let window = provider.context_window();
        if !near_trigger {
            let trigger = CompactionTrigger::new(
                u64::from(window),
                provider.context_limits().max_output,
                &settings.config,
            );
            let visible = if private_context {
                history.clone()
            } else {
                filter_public_history(history.clone())
            };
            let usage = session_token_usage_from_messages(&visible);
            if estimate_next_input(&usage, &visible, "") < trigger.warm_up_point() {
                return;
            }
        }
        debug!(session = %session_key, "preparing the compaction summary");
        let _ = self.draft(
            session_key,
            &settings,
            &history,
            window,
            private_context,
            false,
        );
    }

    /// The compacted history, and whether its summary was ready in advance.
    async fn summarise(
        &self,
        session_key: &str,
        settings: &Settings,
        history: &[Value],
        window: u32,
        private_context: bool,
    ) -> Result<(CompactionOutcome, bool), compaction_run::CompactionRunError> {
        if settings.config.mode != CompactionMode::Structured {
            let provider = self
                .summary_provider(session_key, history, settings.request.model.as_deref())
                .await;
            if private_context {
                self.save_notes(session_key, settings, provider.clone(), history)
                    .await;
            }
            let outcome = compaction_run::run_compaction(
                history,
                &settings.config,
                provider.as_deref(),
                window,
                settings.max_tool_result_bytes,
            )
            .await?;
            return Ok((outcome, false));
        }

        let pending = self.draft(
            session_key,
            settings,
            history,
            window,
            private_context,
            true,
        );
        let precomputed = pending.precomputed;
        let draft = pending.wait().await;
        if private_context && !draft.as_ref().is_some_and(|draft| draft.notes_saved) {
            let provider = self
                .summary_provider(session_key, history, settings.request.model.as_deref())
                .await;
            self.save_notes(session_key, settings, provider, history)
                .await;
        }
        let summary = match &draft {
            Some(draft) => draft.summary.as_ref().map_err(Clone::clone),
            None => Err("the summary was interrupted".to_string()),
        };
        let precomputed = precomputed && summary.is_ok();
        compaction_run::switch_to_summary(history, &settings.config, window, summary)
            .map(|outcome| (outcome, precomputed))
    }

    fn draft(
        &self,
        session_key: &str,
        settings: &Settings,
        history: &[Value],
        window: u32,
        private_context: bool,
        retry_failed: bool,
    ) -> PendingDraft {
        let max_late_tokens = compaction_run::verbatim_limit(&settings.config, window);
        self.drafts.obtain(
            session_key,
            &settings.request,
            history,
            max_late_tokens,
            retry_failed,
            |messages, notes_saved| {
                let compactor = self.clone();
                let settings = settings.clone();
                let session_key = session_key.to_string();
                async move {
                    let provider = compactor
                        .summary_provider(
                            &session_key,
                            &messages,
                            settings.request.model.as_deref(),
                        )
                        .await;
                    let save_notes = private_context && !notes_saved;
                    let notes = async {
                        if save_notes {
                            compactor
                                .save_notes(&session_key, &settings, provider.clone(), &messages)
                                .await;
                        }
                    };
                    let summary = compaction_run::write_summary(
                        &messages,
                        &settings.config,
                        provider.as_deref(),
                        window,
                        settings.max_tool_result_bytes,
                    );
                    let ((), summary) = tokio::join!(notes, summary);
                    Draft {
                        summary: summary.map_err(|error| error.to_string()),
                        notes_saved: save_notes || notes_saved,
                    }
                }
            },
        )
    }

    async fn settings(&self, session_key: &str, params: &Value) -> Settings {
        let entry = self.session_metadata.get(session_key).await;
        let agent_id = resolve_prompt_agent_id(entry.as_ref());
        let persona = load_prompt_persona_for_agent(&agent_id);
        let request = CompactionRequest::resolve(params, &persona.config, &agent_id);
        Settings {
            config: request.apply(&persona.config.chat.compaction),
            max_tool_result_bytes: persona.config.tools.max_tool_result_bytes,
            request,
            agent_id,
        }
    }

    async fn session_provider(
        &self,
        session_key: &str,
        history: &[Value],
    ) -> Option<Arc<dyn LlmProvider>> {
        crate::models::resolve_session_provider(
            &self.providers,
            &self.session_metadata,
            session_key,
            history,
        )
        .await
        .ok()
    }

    /// Provider for the summary and the memory turn: `model` when the registry
    /// has it, else the session's model, followed by the failover chain so a
    /// rate-limited or out-of-credit provider does not stop compaction.
    async fn summary_provider(
        &self,
        session_key: &str,
        history: &[Value],
        model: Option<&str>,
    ) -> Option<Arc<dyn LlmProvider>> {
        let chosen = match model {
            Some(id) => {
                let found = self.providers.read().await.get(id);
                if found.is_none() {
                    warn!(
                        model = id,
                        "compaction model is not available, using the session model"
                    );
                }
                found
            },
            None => None,
        };
        let primary = match chosen {
            Some(provider) => provider,
            None => self.session_provider(session_key, history).await?,
        };
        if !self.failover_config.enabled {
            return Some(primary);
        }
        let registry = self.providers.read().await;
        let fallbacks = if self.failover_config.fallback_models.is_empty() {
            registry.fallback_providers_for(primary.id(), primary.name())
        } else {
            registry.providers_for_models(&self.failover_config.fallback_models)
        };
        if fallbacks.is_empty() {
            return Some(primary);
        }
        let mut chain = vec![primary];
        chain.extend(fallbacks);
        Some(Arc::new(antre_agents::provider_chain::ProviderChain::new(
            chain,
        )))
    }

    /// Silent turn that saves what matters to the owner's memory. Callers
    /// must have checked that the context is private.
    async fn save_notes(
        &self,
        session_key: &str,
        settings: &Settings,
        provider: Option<Arc<dyn LlmProvider>>,
        history: &[Value],
    ) {
        let (Some(manager), Some(provider)) = (self.state.memory_manager(), provider) else {
            return;
        };
        let write_mode = antre_config::discover_and_load().memory.agent_write_mode;
        if !memory_write_mode_allows_save(write_mode) {
            debug!("compact: agent-authored memory writes disabled, skipping silent memory turn");
            return;
        }
        // This turn reads the conversation in one call, so a compaction model
        // with too small a window leaves it to the session's model.
        let provider = if memory_turn_tokens(history) < u64::from(provider.context_window()) {
            provider
        } else {
            self.summary_provider(session_key, history, None)
                .await
                .unwrap_or(provider)
        };
        let messages =
            values_to_chat_messages_with_tool_result_limit(history, settings.max_tool_result_bytes);
        let writer: Arc<dyn antre_agents::memory_writer::MemoryWriter> =
            Arc::new(AgentScopedMemoryWriter::new(
                Arc::clone(manager),
                settings.agent_id.clone(),
                write_mode,
            ));
        match antre_agents::silent_turn::run_silent_memory_turn(provider, &messages, writer).await {
            Ok(paths) if !paths.is_empty() => {
                info!(
                    files = paths.len(),
                    "compact: silent memory turn wrote files"
                );
            },
            Ok(_) => {},
            Err(error) => warn!(%error, "compact: silent memory turn failed"),
        }
    }

    async fn save_summary_file(&self, session_key: &str, agent_id: &str, summary: &str) {
        let Some(manager) = self.state.memory_manager() else {
            return;
        };
        let directory = antre_config::agent_workspace_dir(agent_id).join("memory");
        if let Err(error) = write_summary_file(&directory, session_key, summary).await {
            warn!(%error, "compact: failed to write memory file");
            return;
        }
        let manager = Arc::clone(manager);
        tokio::spawn(async move {
            if let Err(error) = manager.sync().await {
                warn!(%error, "compact: memory sync failed");
            }
        });
    }

    async fn dispatch(&self, payload: HookPayload) {
        if let Some(hooks) = &self.hook_registry
            && let Err(error) = hooks.dispatch(&payload).await
        {
            warn!(%error, "compaction hook failed");
        }
    }
}

async fn write_summary_file(
    directory: &Path,
    session_key: &str,
    summary: &str,
) -> std::io::Result<()> {
    tokio::fs::create_dir_all(directory).await?;
    let timestamp = now_ms() / 1_000;
    let path = directory.join(format!("compaction-{session_key}-{timestamp}.md"));
    let content = format!(
        "# Compaction Summary\n\n- **Session**: {session_key}\n- **Timestamp**: {timestamp}\n\n{summary}"
    );
    tokio::fs::write(path, content).await
}

/// What the silent memory turn sends, which cuts long messages. Counted high,
/// with room for its prompt and the files it writes.
fn memory_turn_tokens(history: &[Value]) -> u64 {
    const MAX_MESSAGE_TOKENS: u64 = 2_000 / 3;
    const ROOM: u64 = 10_000;
    let messages: u64 = history
        .iter()
        .map(|message| compaction_run::message_tokens(message).min(MAX_MESSAGE_TOKENS))
        .sum();
    messages + ROOM
}

fn is_user_message(message: &Value) -> bool {
    message.get("role").and_then(Value::as_str) == Some("user") && !is_compaction_message(message)
}

fn text_tokens(history: &[Value]) -> u64 {
    history
        .iter()
        .filter_map(|message| message.get("content").and_then(Value::as_str))
        .map(estimate_text_tokens)
        .sum()
}

/// Whether a public turn may already read everything in `history`. The
/// session state is left out: it is never public, and never summarised.
fn covers_only_public_messages(history: &[Value]) -> bool {
    let read: Vec<Value> = history
        .iter()
        .filter(|message| !compaction_run::is_session_state(message))
        .cloned()
        .collect();
    let total = read.len();
    total > 0 && filter_public_history(read).len() == total
}

fn mark_summary_public(history: &mut [Value]) {
    for message in history
        .iter_mut()
        .filter(|message| is_compaction_message(message))
    {
        message["run_id"] = serde_json::json!(PUBLIC_SUMMARY_RUN);
        message["channel"] = serde_json::json!({ "private_context": false });
    }
}

#[cfg(feature = "metrics")]
fn record_metrics(outcome: &CompactionOutcome, precomputed: bool, started: std::time::Instant) {
    use antre_metrics::{chat as chat_metrics, counter, histogram};
    let mode = compaction_run::compaction_mode_key(outcome.effective_mode);
    counter!(
        chat_metrics::COMPACTIONS_TOTAL,
        "mode" => mode,
        "precomputed" => if precomputed { "true" } else { "false" }
    )
    .increment(1);
    counter!(chat_metrics::COMPACTION_TOKENS_TOTAL, "mode" => mode)
        .increment(u64::from(outcome.total_tokens()));
    histogram!(chat_metrics::COMPACTION_WAIT_SECONDS, "mode" => mode)
        .record(started.elapsed().as_secs_f64());
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    fn message(run: &str, private: bool) -> Value {
        json!({
            "role": "user", "content": "hi", "run_id": run,
            "channel": {"private_context": private},
        })
    }

    #[test]
    fn the_memory_turn_is_sized_by_what_it_sends_not_by_the_whole_context() {
        let outputs = vec![json!({"role": "tool", "content": "x".repeat(16_000)}); 100];
        let context: u64 = outputs.iter().map(compaction_run::message_tokens).sum();
        assert!(context > 400_000);
        assert!(memory_turn_tokens(&outputs) < 200_000);
        let chat = vec![json!({"role": "user", "content": "x".repeat(2_000)}); 800];
        assert!(memory_turn_tokens(&chat) > 400_000);
    }

    #[test]
    fn only_a_fully_public_history_gives_a_public_summary() {
        assert!(covers_only_public_messages(&[message("a", false)]));
        assert!(!covers_only_public_messages(&[
            message("a", false),
            message("b", true)
        ]));
        assert!(!covers_only_public_messages(&[]));
    }

    #[test]
    fn a_public_summary_is_readable_by_a_public_turn_and_the_state_is_not() {
        let mut history = vec![json!({"role": "user", "content": "[Conversation Summary]\n\ns"})];
        mark_summary_public(&mut history);
        add_session_state(&mut history, &[], Some("the owner's plan"), 1_000);
        assert_eq!(history.len(), 2);
        assert!(covers_only_public_messages(&history));
        let visible = filter_public_history(history);
        assert_eq!(visible.len(), 1);
        assert!(visible[0]["content"].as_str().unwrap().ends_with("\n\ns"));
    }
}
