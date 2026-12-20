use std::{path::Path, sync::Arc};

use {
    antre_agents::{
        model::{
            LlmProvider, UNKNOWN_CONTEXT_WINDOW, values_to_chat_messages_with_tool_result_limit,
        },
        tool_registry::ToolRegistry,
    },
    antre_common::hooks::{CompactTrigger, HookPayload, HookRegistry},
    antre_config::{CompactionConfig, CompactionMode, schema::FailoverConfig},
    antre_providers::ProviderRegistry,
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
    auto_compact::{CompactionTrigger, config_for_model, estimate_next_input},
    channel_compaction::notify_channels_of_compaction,
    compaction_request::CompactionRequest,
    compaction_run::{self, CompactionOutcome, Summary, is_compaction_message},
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
    continuation::{add_note, can_read_transcript},
    drafts::{Draft, DraftSlots, PendingDraft},
    health::CompactionHealth,
    room::{Room, tokens},
    state::add_session_state,
};

/// Why a session was not compacted. Nothing was written.
#[derive(Debug, thiserror::Error)]
pub(crate) enum CompactionFailure {
    #[error(
        "compaction could not make the conversation small enough: about {after} of {before} \
         tokens would remain. Start again with /clear, or use a model with a larger context \
         window."
    )]
    NoRoomFreed { before: u64, after: u64 },
    /// The user's own hook, so not a fault.
    #[error("a PreCompact hook refused the compaction: {0}")]
    Refused(String),
    #[error("{0}")]
    Failed(String),
}

impl CompactionFailure {
    fn failed(error: impl std::fmt::Display) -> Self {
        Self::Failed(error.to_string())
    }
}

/// Run id of a summary that only covers public messages, so a public turn
/// may read it; see `filter_public_history`.
const PUBLIC_SUMMARY_RUN: &str = "compaction";

/// One compaction to run.
pub(crate) struct CompactionOrder<'a> {
    pub session_key: &'a str,
    /// May name a `model`, its `accountId` and `instructions`.
    pub params: &'a Value,
    /// Private contexts save memory notes first; public ones never write to
    /// the owner's memory.
    pub private_context: bool,
    /// The last stored entry is the user message of the turn about to start:
    /// leave it out, so it follows the summary word for word.
    pub before_stored_message: bool,
    pub trigger: CompactTrigger,
    /// Nobody is using the session: it keeps its place in the list, and does
    /// not become unread.
    pub unattended: bool,
}

/// What a compaction wrote.
pub(crate) struct Compacted {
    /// The session's new context.
    pub history: Vec<Value>,
    /// Entries added to the transcript.
    pub stored: usize,
}

/// What a strategy produced for a session.
struct Summarised {
    outcome: CompactionOutcome,
    /// The summary behind it, when a harder switch can use it again.
    summary: Option<Summary>,
    /// It was ready in advance.
    precomputed: bool,
}

/// What every compacted context of a session gets beside its messages.
struct Surroundings {
    /// Every message covered may be read by a public turn.
    public: bool,
    /// For the session state; `None` in a public context.
    state: Option<SessionFacts>,
    /// The session's key, when its agent may read the whole transcript.
    readable: Option<String>,
    budget: SummaryBudget,
}

struct SessionFacts {
    transcript: Vec<Value>,
    goal_and_plan: Option<String>,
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
    pub health: Arc<CompactionHealth>,
    pub tool_registry: Arc<RwLock<ToolRegistry>>,
}

impl Compactor {
    /// Compact a session. Waits for the summary, so callers must not hold up
    /// a `chat.send` with it.
    #[tracing::instrument(skip_all, fields(session = %order.session_key))]
    pub(crate) async fn compact(
        &self,
        order: CompactionOrder<'_>,
    ) -> Result<Compacted, CompactionFailure> {
        let session_key = order.session_key;
        let context = self
            .session_store
            .read_context(session_key)
            .await
            .map_err(CompactionFailure::failed)?;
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
            return Err(CompactionFailure::failed("nothing to compact"));
        }
        let fingerprint = context_fingerprint(&history);

        let asked = self.before_compaction(&order, history.len()).await?;
        let mut settings = self.settings(session_key, order.params).await;
        settings.follow_hook(asked.as_deref());
        self.drafts.remember_hook(session_key, asked);
        let provider = self.session_provider(session_key, &history).await;
        if let Some(provider) = &provider {
            settings.follow_model(provider.id());
        }
        let window = provider
            .as_ref()
            .map_or(UNKNOWN_CONTEXT_WINDOW, |provider| provider.context_window());
        #[cfg(feature = "metrics")]
        let started = std::time::Instant::now();
        let Summarised {
            outcome,
            summary,
            precomputed,
        } = self
            .summarise(
                session_key,
                &settings,
                &history,
                window,
                order.private_context,
            )
            .await
            .map_err(CompactionFailure::failed)?;

        let surroundings = self
            .surroundings(&order, &history, provider.as_deref())
            .await;
        let max_output = provider
            .as_ref()
            .and_then(|provider| provider.context_limits().max_output);
        let trigger = CompactionTrigger::new(u64::from(window), max_output, &settings.config);
        let room = Room::new(&history, trigger, order.trigger == CompactTrigger::Manual);
        let mut outcome = surroundings.complete(outcome, true);
        if !room.is_enough(&outcome.history) {
            let harder =
                compaction_run::harder(&history, &settings.config, window, summary.as_ref());
            for candidate in harder {
                let candidate = surroundings.complete(candidate, false);
                if tokens(&candidate.history) < tokens(&outcome.history) {
                    outcome = candidate;
                }
                if room.is_enough(&outcome.history) {
                    break;
                }
            }
            let (before, after) = (room.before(), tokens(&outcome.history));
            if !room.is_acceptable(&outcome.history) {
                warn!(before, after, "chat.compact: no room could be made");
                return Err(CompactionFailure::NoRoomFreed { before, after });
            }
            info!(
                before,
                after, "chat.compact: the usual mode kept too much, kept less"
            );
        }
        #[cfg(feature = "metrics")]
        record_metrics(&outcome, precomputed, started);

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
            .map_err(CompactionFailure::failed)?;
        self.drafts.discard(session_key);
        self.count_entries(
            session_key,
            u32::try_from(boundary_index + 1).unwrap_or(u32::MAX),
            order.unattended,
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

        let hook_context = self
            .after_boundary(&order, order.private_context && !surroundings.public)
            .await;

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
        if let Some(context) = &hook_context {
            payload["hookContext"] = context.event.clone();
        }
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
        let mut history = outcome.history;
        let stored = 1 + usize::from(hook_context.is_some());
        history.extend(hook_context.map(|context| context.message));
        Ok(Compacted { history, stored })
    }

    /// Record how many entries the transcript has now.
    pub(super) async fn count_entries(&self, session_key: &str, stored: u32, unattended: bool) {
        let entry = match unattended {
            true => self.session_metadata.get(session_key).await,
            false => None,
        };
        let Some(entry) = entry else {
            self.session_metadata.touch(session_key, stored).await;
            return;
        };
        let seen = if entry.last_seen_message_count >= entry.message_count {
            stored
        } else {
            entry.last_seen_message_count
        };
        self.session_metadata
            .set_timestamps_and_counts(
                session_key,
                entry.created_at,
                entry.updated_at,
                stored,
                seen,
            )
            .await;
    }

    async fn surroundings(
        &self,
        order: &CompactionOrder<'_>,
        history: &[Value],
        provider: Option<&dyn LlmProvider>,
    ) -> Surroundings {
        let budget = SummaryBudget::for_context_window(provider.map(LlmProvider::context_window));
        let public = covers_only_public_messages(history);
        if !order.private_context {
            return Surroundings {
                public,
                state: None,
                readable: None,
                budget,
            };
        }
        let entry = self.session_metadata.get(order.session_key).await;
        let sandboxed = match self.state.sandbox_router() {
            Some(router) => router.is_sandboxed(order.session_key).await,
            None => false,
        };
        // A summary that public turns may read never names the transcript.
        let readable = match provider {
            Some(provider) if entry.is_some() && !public => can_read_transcript(
                &*self.tool_registry.read().await,
                provider,
                order.session_key,
                entry.as_ref(),
                sandboxed,
            ),
            _ => false,
        };
        let transcript = self
            .session_store
            .read(order.session_key)
            .await
            .unwrap_or_default();
        Surroundings {
            public,
            state: Some(SessionFacts {
                transcript,
                goal_and_plan: self.state.goal_and_plan(order.session_key).await,
            }),
            readable: readable.then(|| order.session_key.to_string()),
            budget,
        }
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
        let _ = self
            .start_draft(session_key, private_context, near_trigger)
            .await;
    }

    /// Write the summary of a session about to be compacted and wait for it.
    pub(crate) async fn prepare(&self, session_key: &str, private_context: bool) {
        if let Some(draft) = self.start_draft(session_key, private_context, true).await {
            draft.wait().await;
        }
    }

    async fn start_draft(
        &self,
        session_key: &str,
        private_context: bool,
        near_trigger: bool,
    ) -> Option<PendingDraft> {
        if !cfg!(feature = "llm-compaction") || self.health.holds_back(session_key) {
            return None;
        }
        let mut settings = self.settings(session_key, &Value::Null).await;
        settings.follow_hook(self.drafts.hook_text(session_key).as_deref());
        if settings.config.mode != CompactionMode::Structured {
            return None;
        }
        let history = match self.session_store.read_context(session_key).await {
            Ok(context) => context.messages,
            Err(error) => {
                warn!(session = %session_key, %error, "compaction warm-up could not read the session");
                return None;
            },
        };
        let provider = self.session_provider(session_key, &history).await?;
        if history.is_empty() {
            return None;
        }
        settings.follow_model(provider.id());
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
            if estimate_next_input(&usage, &visible, "", settings.max_tool_result_bytes)
                < trigger.warm_up_point()
            {
                return None;
            }
        }
        debug!(session = %session_key, "preparing the compaction summary");
        Some(self.draft(
            session_key,
            &settings,
            &history,
            window,
            private_context,
            false,
        ))
    }

    async fn summarise(
        &self,
        session_key: &str,
        settings: &Settings,
        history: &[Value],
        window: u32,
        private_context: bool,
    ) -> Result<Summarised, compaction_run::CompactionRunError> {
        if settings.config.mode != CompactionMode::Structured {
            let provider = self
                .summary_provider(session_key, history, &settings.request)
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
            return Ok(Summarised {
                outcome,
                summary: None,
                precomputed: false,
            });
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
                .summary_provider(session_key, history, &settings.request)
                .await;
            self.save_notes(session_key, settings, provider, history)
                .await;
        }
        let summary = match &draft {
            Some(draft) => draft.summary.as_ref().map_err(Clone::clone),
            None => Err("the summary was interrupted".to_string()),
        };
        let precomputed = precomputed && summary.is_ok();
        let written = summary.as_ref().ok().map(|summary| (*summary).clone());
        let outcome =
            compaction_run::switch_to_summary(history, &settings.config, window, summary)?;
        Ok(Summarised {
            outcome,
            summary: written,
            precomputed,
        })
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
                        .summary_provider(&session_key, &messages, &settings.request)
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
        let mut request = CompactionRequest::resolve(params, &persona.config, &agent_id);
        // Follows the session's account; another provider ignores it.
        if request.model.is_some() && request.account.is_none() {
            request.account = entry.and_then(|entry| entry.account_id);
        }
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

    /// Provider for the summary and the memory turn: the model asked for when
    /// the registry has it, else the session's, followed by the failover chain
    /// so a rate-limited or out-of-credit provider does not stop compaction.
    async fn summary_provider(
        &self,
        session_key: &str,
        history: &[Value],
        request: &CompactionRequest,
    ) -> Option<Arc<dyn LlmProvider>> {
        let chosen = match &request.model {
            Some(model) => {
                let found = self
                    .providers
                    .read()
                    .await
                    .get_with_account(model, request.account.as_deref());
                if found.is_none() {
                    warn!(
                        model,
                        "compaction model is not available, using the session model"
                    );
                }
                found
            },
            None => None,
        };
        let (primary, account) = match chosen {
            Some(provider) => (provider, request.account.clone()),
            None => {
                let provider = self.session_provider(session_key, history).await?;
                let account = provider.account().map(|account| account.id);
                (provider, account)
            },
        };
        let model = primary.id().to_string();
        let registry = self.providers.read().await;
        Some(registry.failover_chain(primary, &model, account.as_deref(), &self.failover_config))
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
            self.summary_provider(session_key, history, &CompactionRequest::default())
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

impl Settings {
    fn follow_model(&mut self, model_id: &str) {
        self.config = config_for_model(&self.config, model_id);
    }

    /// Add what a `PreCompact` hook asked to the instructions. Modes without a
    /// model cannot follow it, and a hook that merely logs must not make them
    /// spend tokens.
    fn follow_hook(&mut self, asked: Option<&str>) {
        let Some(asked) = asked else {
            return;
        };
        if !matches!(
            self.config.mode,
            CompactionMode::Structured | CompactionMode::LlmReplace
        ) {
            debug!(mode = ?self.config.mode, "this compaction mode cannot follow a PreCompact hook");
            return;
        }
        let asked = format!("From a PreCompact hook the user set up: {asked}");
        let instructions = match self.request.instructions.take() {
            Some(own) => format!("{own}\n\n{asked}"),
            None => asked,
        };
        self.config.instructions = Some(instructions.clone());
        self.request.instructions = Some(instructions);
    }
}

impl Surroundings {
    /// `outcome` as the session will store it. `with_skills` gives back the
    /// text of the skills in use, which the agent can also load again.
    fn complete(&self, mut outcome: CompactionOutcome, with_skills: bool) -> CompactionOutcome {
        if matches!(
            outcome.effective_mode,
            CompactionMode::Deterministic | CompactionMode::LlmReplace
        ) {
            outcome.history = compress_summary_in_history(outcome.history, self.budget);
        }
        add_note(&mut outcome.history, self.readable.as_deref());
        if self.public {
            mark_summary_public(&mut outcome.history);
        }
        if let Some(facts) = &self.state {
            add_session_state(
                &mut outcome.history,
                &facts.transcript,
                facts.goal_and_plan.as_deref(),
                if with_skills {
                    self.budget.max_chars
                } else {
                    0
                },
            );
        }
        outcome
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
/// session state is left out: it is never public, and never summarised. So
/// are notices, which no model reads.
fn covers_only_public_messages(history: &[Value]) -> bool {
    let read: Vec<Value> = history
        .iter()
        .filter(|message| {
            !compaction_run::is_session_state(message)
                && message.get("role").and_then(Value::as_str) != Some("notice")
        })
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
        let notice = json!({"role": "notice", "content": "paused"});
        assert!(covers_only_public_messages(&[message("a", false), notice]));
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
