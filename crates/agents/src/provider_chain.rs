//! Provider failover chain with per-provider circuit breakers.
//!
//! `ProviderChain` wraps a primary `LlmProvider` with a list of fallbacks.
//! When the primary fails with a retryable error (rate limit, auth, server error),
//! it automatically tries the next provider in the chain, skipping any that have
//! their circuit breaker tripped.

use std::{
    collections::HashMap,
    pin::Pin,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use {
    async_trait::async_trait,
    tokio_stream::{Stream, StreamExt},
    tracing::warn,
};

#[cfg(feature = "metrics")]
use antre_metrics::{counter, histogram, labels, llm as llm_metrics};

use crate::{
    model::{
        AccountRef, AgentToolControls, ChatMessage, CompletionResponse, FailoverNotice,
        LlmProvider, ModelMetadata, ProviderAttemptEvent, ProviderIdentity, ReasoningEffort,
        StreamEvent, TrackedStreamEvent,
    },
    provider_error::{
        LimitScope, ProviderError, ProviderFailure, QuotaWindow, UNKNOWN_QUOTA_RECHECK,
        reset::MAX_RESET_HORIZON,
    },
};

/// How a provider error should be handled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderErrorKind {
    /// 429 — rotate to next provider.
    RateLimit,
    /// 401/403 — rotate (bad key or permissions).
    AuthError,
    /// 5xx — rotate to next provider.
    ServerError,
    /// Billing/usage limit exhausted — rotate.
    BillingExhausted,
    /// Context window exceeded — don't rotate, caller should compact.
    ContextWindow,
    /// 400, bad format — don't rotate, it'll fail everywhere.
    InvalidRequest,
    /// Unrecognised error — attempt failover.
    Unknown,
}

impl ProviderErrorKind {
    /// Whether this error kind should trigger failover to the next provider.
    #[must_use]
    pub fn should_failover(self) -> bool {
        matches!(
            self,
            Self::RateLimit
                | Self::AuthError
                | Self::ServerError
                | Self::BillingExhausted
                | Self::Unknown
        )
    }
}

impl From<&ProviderError> for ProviderErrorKind {
    fn from(error: &ProviderError) -> Self {
        match error {
            ProviderError::RateLimited { .. } => Self::RateLimit,
            ProviderError::QuotaExhausted { .. } | ProviderError::Billing => Self::BillingExhausted,
            ProviderError::ContextWindowExceeded { .. } => Self::ContextWindow,
            ProviderError::Auth => Self::AuthError,
            ProviderError::Server { .. } | ProviderError::Network => Self::ServerError,
            ProviderError::InvalidRequest => Self::InvalidRequest,
            ProviderError::Other => Self::Unknown,
        }
    }
}

/// Error patterns for context window overflow (reused from runner.rs).
const CONTEXT_WINDOW_PATTERNS: &[&str] = &[
    "context_length_exceeded",
    "context_window_exceeded",
    "model_context_window_exceeded",
    "max_tokens",
    "too many tokens",
    "request too large",
    "maximum context length",
    "context window",
    "token limit",
    "input too long",
    "input_too_long",
    "content_too_large",
    "request_too_large",
];

/// Classify an error. A typed [`ProviderFailure`] decides on its own;
/// message matching remains only for providers that do not build one yet.
#[must_use]
pub fn classify_error(err: &anyhow::Error) -> ProviderErrorKind {
    if let Some(failure) = ProviderFailure::find(err) {
        return ProviderErrorKind::from(&failure.error);
    }
    let msg = err.to_string().to_lowercase();

    // Context window — must check first since "request too large" overlaps.
    if CONTEXT_WINDOW_PATTERNS.iter().any(|p| msg.contains(p)) {
        return ProviderErrorKind::ContextWindow;
    }

    // Rate limiting.
    if msg.contains("429")
        || msg.contains("rate limit")
        || msg.contains("rate_limit")
        || msg.contains("too many requests")
    {
        return ProviderErrorKind::RateLimit;
    }

    // Auth errors.
    if msg.contains("401")
        || msg.contains("403")
        || msg.contains("unauthorized")
        || msg.contains("forbidden")
        || msg.contains("invalid api key")
        || msg.contains("invalid_api_key")
        || msg.contains("authentication")
    {
        return ProviderErrorKind::AuthError;
    }

    // Billing / quota exhaustion.
    if msg.contains("billing")
        || msg.contains("quota")
        || msg.contains("insufficient_quota")
        || msg.contains("usage limit")
        || msg.contains("credit")
    {
        return ProviderErrorKind::BillingExhausted;
    }

    // Server errors.
    if msg.contains("500")
        || msg.contains("502")
        || msg.contains("503")
        || msg.contains("504")
        || msg.contains("internal server error")
        || msg.contains("bad gateway")
        || msg.contains("service unavailable")
        || msg.contains("overloaded")
    {
        return ProviderErrorKind::ServerError;
    }

    // Invalid request (400-level, non-auth, non-rate-limit).
    if msg.contains("400") || msg.contains("bad request") || msg.contains("invalid_request") {
        return ProviderErrorKind::InvalidRequest;
    }

    ProviderErrorKind::Unknown
}

const NETWORK_PATTERNS: &[&str] = &[
    "timeout",
    "timed out",
    "transport error",
    "connection",
    "error sending request",
    "dns",
];

const NO_CREDIT_PATTERNS: &[&str] = &["billing", "credit", "insufficient_quota"];

/// The typed failure behind an error, read from its text when the provider
/// does not build one.
fn typed_failure(provider: &dyn LlmProvider, error: &anyhow::Error) -> ProviderFailure {
    if let Some(failure) = ProviderFailure::find(error) {
        return failure.clone().or_account(provider.account());
    }
    let message = error.to_string();
    let lower = message.to_lowercase();
    let mentions = |patterns: &[&str]| patterns.iter().any(|pattern| lower.contains(pattern));
    let cause = match classify_error(error) {
        ProviderErrorKind::RateLimit => ProviderError::RateLimited {
            retry_after: None,
            scope: LimitScope::Unknown,
        },
        ProviderErrorKind::AuthError => ProviderError::Auth,
        ProviderErrorKind::BillingExhausted if mentions(NO_CREDIT_PATTERNS) => {
            ProviderError::Billing
        },
        ProviderErrorKind::BillingExhausted => ProviderError::QuotaExhausted {
            resets_at: None,
            window: QuotaWindow::Unknown,
        },
        ProviderErrorKind::ServerError => ProviderError::Server {
            status: [500, 502, 503, 504]
                .into_iter()
                .find(|status| lower.contains(&status.to_string()))
                .unwrap_or_default(),
        },
        ProviderErrorKind::ContextWindow => ProviderError::ContextWindowExceeded { limit: None },
        ProviderErrorKind::InvalidRequest => ProviderError::InvalidRequest,
        ProviderErrorKind::Unknown if mentions(NETWORK_PATTERNS) => ProviderError::Network,
        ProviderErrorKind::Unknown => ProviderError::Other,
    };
    ProviderFailure::new(cause, provider.name(), message).or_account(provider.account())
}

/// The failure of a whole chain, from each provider's by position.
fn exhausted_chain_failure(
    mut failures: Vec<(usize, ProviderFailure)>,
    message: String,
) -> ProviderFailure {
    failures.sort_by_key(|(index, _)| *index);
    let refusals = failures
        .iter()
        .flat_map(|(_, failure)| failure.refusals())
        .collect();
    ProviderFailure::from_refusals(refusals, message)
}

// ── Circuit breaker (same pattern as embeddings_fallback.rs) ─────────────

/// Circuit breaker state for a single provider.
struct ProviderState {
    consecutive_failures: AtomicUsize,
    last_failure: Mutex<Option<(Instant, ProviderFailure)>>,
    key: BlockKey,
}

/// What a quota block holds for: one account's quota says nothing about the
/// same model on another account.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct BlockKey {
    model: String,
    /// Account id; `None` for a provider that has none or can rotate.
    account: Option<String>,
}

impl BlockKey {
    fn of(provider: &dyn LlmProvider) -> Self {
        Self {
            model: provider.id().to_string(),
            account: provider.account().map(|account| account.id),
        }
    }
}

/// Why and until when a provider is skipped.
struct Block {
    until: Instant,
    failure: ProviderFailure,
}

impl Block {
    /// The failure as of now: a retry delay shrinks as time passes.
    fn current_failure(&self) -> ProviderFailure {
        let mut failure = self.failure.clone();
        if let ProviderError::RateLimited {
            retry_after: Some(delay),
            ..
        } = &mut failure.error
        {
            *delay = self.until.saturating_duration_since(Instant::now());
        }
        failure
    }
}

/// Providers out of quota, skipped until their reset. Process-wide: chains
/// are built per request, so the blocks must outlive them.
fn blocked_until() -> &'static Mutex<HashMap<BlockKey, Block>> {
    static BLOCKED: OnceLock<Mutex<HashMap<BlockKey, Block>>> = OnceLock::new();
    BLOCKED.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Forget the blocks due to an account whose limits no longer hold.
pub(crate) fn forget_account_blocks(account_id: &str) {
    blocked_until()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|_, block| {
            !block.failure.refusals().iter().any(|refusal| {
                refusal
                    .account
                    .as_ref()
                    .is_some_and(|account| account.id == account_id)
            })
        });
}

/// Forget the block of a model whose accounts changed: a new account may
/// answer where the former ones were limited.
pub fn forget_automatic_block(model_id: &str) {
    blocked_until()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|key, _| key.account.is_some() || key.model != model_id);
}

impl ProviderState {
    fn new(provider: &dyn LlmProvider) -> Self {
        Self {
            consecutive_failures: AtomicUsize::new(0),
            last_failure: Mutex::new(None),
            key: BlockKey::of(provider),
        }
    }

    /// Record a typed failure: a known reset blocks the provider until then
    /// instead of the generic 60 s breaker; a quota with no known reset is
    /// checked again after [`UNKNOWN_QUOTA_RECHECK`].
    fn record_typed_failure(&self, failure: &ProviderFailure) {
        self.record_failure(failure);
        let now = time::OffsetDateTime::now_utc();
        let wait = match failure.error.retry_instant(now) {
            Some(until) => Duration::try_from(until - now).ok(),
            None if matches!(failure.error, ProviderError::QuotaExhausted { .. }) => {
                Some(UNKNOWN_QUOTA_RECHECK)
            },
            None => None,
        };
        if let Some(wait) = wait {
            // A monthly quota can be topped up well before its reset.
            let wait = wait.min(MAX_RESET_HORIZON.unsigned_abs());
            blocked_until()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(self.key.clone(), Block {
                    until: Instant::now() + wait,
                    failure: failure.clone(),
                });
        }
    }

    fn is_blocked(&self) -> bool {
        self.blocking_failure().is_some()
    }

    /// Why this provider is skipped, if it is.
    fn skip_reason(&self) -> Option<ProviderFailure> {
        if let Some(failure) = self.blocking_failure() {
            return Some(failure);
        }
        if !self.is_tripped() {
            return None;
        }
        self.last_failure
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|(_, failure)| failure.clone())
    }

    /// The limit this provider is blocked by, if any.
    fn blocking_failure(&self) -> Option<ProviderFailure> {
        let mut blocked = blocked_until().lock().unwrap_or_else(|e| e.into_inner());
        let block = blocked.get(&self.key)?;
        if Instant::now() < block.until {
            return Some(block.current_failure());
        }
        blocked.remove(&self.key);
        None
    }

    /// An answer disproves the limit the provider was blocked by.
    fn record_success(&self) {
        self.consecutive_failures.store(0, Ordering::SeqCst);
        blocked_until()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.key);
    }

    fn record_failure(&self, failure: &ProviderFailure) {
        self.consecutive_failures.fetch_add(1, Ordering::SeqCst);
        *self.last_failure.lock().unwrap_or_else(|e| e.into_inner()) =
            Some((Instant::now(), failure.clone()));
    }

    /// Returns `true` when the circuit is open (provider should be skipped).
    /// Trips after 3 consecutive failures; resets after 60s cooldown.
    fn is_tripped(&self) -> bool {
        if self.is_blocked() {
            return true;
        }
        let failures = self.consecutive_failures.load(Ordering::SeqCst);
        if failures < 3 {
            return false;
        }
        let last = self.last_failure.lock().unwrap_or_else(|e| e.into_inner());
        match &*last {
            Some((at, _)) if at.elapsed() < Duration::from_secs(60) => true,
            _ => {
                drop(last);
                self.consecutive_failures.store(0, Ordering::SeqCst);
                false
            },
        }
    }
}

/// A provider entry in the failover chain.
struct ChainEntry {
    provider: Arc<dyn LlmProvider>,
    state: ProviderState,
}

/// Failover chain that tries providers in order, with circuit breakers.
///
/// Implements `LlmProvider` itself so callers don't need to know about failover.
pub struct ProviderChain {
    chain: Vec<ChainEntry>,
    /// A turn the user started: the primary is tried even when blocked.
    retest: bool,
}

impl ProviderChain {
    /// Build a chain from a list of providers (primary first, then fallbacks).
    pub fn new(providers: Vec<Arc<dyn LlmProvider>>) -> Self {
        let chain = providers
            .into_iter()
            .map(|provider| ChainEntry {
                state: ProviderState::new(provider.as_ref()),
                provider,
            })
            .collect();
        Self {
            chain,
            retest: false,
        }
    }

    /// Build a chain with one provider (no failover). Useful as a passthrough.
    pub fn single(provider: Arc<dyn LlmProvider>) -> Self {
        Self::new(vec![provider])
    }

    fn primary(&self) -> &ChainEntry {
        &self.chain[0]
    }

    /// Whether a call tries the entry at `index`: one that is not tripped,
    /// and the primary when every entry is or when the user asked.
    fn tries(&self, index: usize, force_primary: bool) -> bool {
        !self.chain[index].state.is_tripped() || (index == 0 && (force_primary || self.retest))
    }

    /// Why the providers that were not tried are skipped, so the aggregated
    /// failure does not depend on which ones this request tried.
    fn skipped(&self, tried: &[usize]) -> Vec<(usize, ProviderFailure)> {
        self.chain
            .iter()
            .enumerate()
            .filter(|(index, _)| !tried.contains(index))
            .filter_map(|(index, entry)| Some((index, entry.state.skip_reason()?)))
            .collect()
    }

    fn failover_stream(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = TrackedStreamEvent> + Send + '_>> {
        Box::pin(async_stream::stream! {
            let mut errors = Vec::new();
            let mut failures: Vec<(usize, ProviderFailure)> = Vec::new();
            let force_primary = self.chain.iter().all(|entry| entry.state.is_tripped());
            let candidates: Vec<usize> = (0..self.chain.len())
                .filter(|&index| self.tries(index, force_primary))
                .collect();
            let notice = |position: usize, refused: &ProviderIdentity, cause, message: &str| {
                FailoverNotice {
                    refused: refused.clone(),
                    cause,
                    message: message.to_string(),
                    next: candidates.get(position + 1).map(|&next| {
                        ProviderIdentity::of(self.chain[next].provider.as_ref())
                    }),
                    attempt: position + 1,
                    total: candidates.len(),
                }
            };

            for (position, &index) in candidates.iter().enumerate() {
                let entry = &self.chain[index];

                // The account is known once the provider starts: a pool
                // chooses it, and may change it on the way.
                let mut identity = ProviderIdentity::of(entry.provider.as_ref());
                let mut attempt_open = false;

                let mut stream = entry.provider.stream_with_tools_and_options_tracked(
                    messages.clone(),
                    tools.clone(),
                    options.clone(),
                );
                let mut emitted_output = false;
                let mut retry_next = false;

                while let Some(event) = stream.next().await {
                    let event = match event {
                        TrackedStreamEvent::Event(event) => event,
                        TrackedStreamEvent::Attempt(attempt) => {
                            match &attempt {
                                ProviderAttemptEvent::Started(started) => {
                                    identity = started.clone();
                                    attempt_open = true;
                                },
                                ProviderAttemptEvent::Failed { .. } => attempt_open = false,
                                ProviderAttemptEvent::FailedOver(_) => {},
                            }
                            yield TrackedStreamEvent::Attempt(attempt);
                            continue;
                        },
                    };
                    match event {
                        StreamEvent::Error(error) => {
                            let anyhow_error = anyhow::anyhow!(error.clone());
                            let kind = classify_error(&anyhow_error);
                            let failure = typed_failure(entry.provider.as_ref(), &anyhow_error);
                            entry.state.record_failure(&failure);
                            if attempt_open {
                                yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed {
                                    identity: identity.clone(),
                                    error: error.clone(),
                                });
                            }

                            if kind.should_failover() && !emitted_output {
                                warn!(
                                    provider = entry.provider.id(),
                                    error = %error,
                                    kind = ?kind,
                                    "provider stream failed, trying next in chain"
                                );
                                errors.push(format!("{}: {error}", entry.provider.id()));
                                failures.push((index, failure));
                                yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::FailedOver(
                                    notice(position, &identity, None, &error),
                                ));
                                retry_next = true;
                                break;
                            }

                            yield TrackedStreamEvent::Event(StreamEvent::Error(error));
                            return;
                        },
                        StreamEvent::Failure(failure) => {
                            let kind = ProviderErrorKind::from(&failure.error);
                            entry.state.record_typed_failure(&failure);
                            if attempt_open {
                                yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed {
                                    identity: identity.clone(),
                                    error: failure.message.clone(),
                                });
                            }
                            if kind.should_failover() && !emitted_output {
                                warn!(
                                    provider = entry.provider.id(),
                                    error = %failure.message,
                                    cause = ?failure.error,
                                    "provider stream failed, trying next in chain"
                                );
                                errors.push(format!("{}: {}", entry.provider.id(), failure.message));
                                yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::FailedOver(
                                    notice(position, &identity, Some(failure.error.clone()), &failure.message),
                                ));
                                failures.push((index, failure));
                                retry_next = true;
                                break;
                            }
                            yield TrackedStreamEvent::Event(StreamEvent::Failure(failure));
                            return;
                        },
                        StreamEvent::Done(usage) => {
                            entry.state.record_success();
                            yield TrackedStreamEvent::Event(StreamEvent::Done(usage));
                            return;
                        },
                        StreamEvent::ProviderRaw(raw) => {
                            yield TrackedStreamEvent::Event(StreamEvent::ProviderRaw(raw));
                        },
                        event => {
                            emitted_output = true;
                            yield TrackedStreamEvent::Event(event);
                        },
                    }
                }

                if retry_next {
                    continue;
                }

                let error = "provider stream ended without a terminal event".to_string();
                let failure =
                    ProviderFailure::new(ProviderError::Network, entry.provider.name(), error.clone())
                        .or_account(identity.account.clone());
                entry.state.record_failure(&failure);
                if attempt_open {
                    yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed {
                        identity: identity.clone(),
                        error: error.clone(),
                    });
                }
                if emitted_output {
                    yield TrackedStreamEvent::Event(StreamEvent::Error(error));
                    return;
                }
                errors.push(format!("{}: {error}", entry.provider.id()));
                failures.push((index, failure));
            }

            let message = format!("all providers in failover chain failed: {}", errors.join("; "));
            failures.extend(self.skipped(&candidates));
            yield TrackedStreamEvent::Event(StreamEvent::Failure(exhausted_chain_failure(
                failures, message,
            )));
        })
    }
}

#[async_trait]
impl LlmProvider for ProviderChain {
    fn name(&self) -> &str {
        self.primary().provider.name()
    }

    fn id(&self) -> &str {
        self.primary().provider.id()
    }

    fn account(&self) -> Option<AccountRef> {
        self.primary().provider.account()
    }

    fn supports_tools(&self) -> bool {
        self.primary().provider.supports_tools()
    }

    fn supports_fast_mode(&self) -> bool {
        self.primary().provider.supports_fast_mode()
    }

    /// Fast mode for each provider that has it; the others run as they are.
    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        if !self
            .chain
            .iter()
            .any(|entry| entry.provider.supports_fast_mode())
        {
            return None;
        }
        let providers = self
            .chain
            .iter()
            .map(|entry| {
                Arc::clone(&entry.provider)
                    .with_fast_mode()
                    .unwrap_or_else(|| Arc::clone(&entry.provider))
            })
            .collect();
        Some(Arc::new(Self {
            retest: self.retest,
            ..Self::new(providers)
        }))
    }

    /// Each provider that holds accounts back re-tests them; the primary is
    /// tried even when blocked.
    fn with_limit_retest(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        let providers = self
            .chain
            .iter()
            .map(|entry| {
                Arc::clone(&entry.provider)
                    .with_limit_retest()
                    .unwrap_or_else(|| Arc::clone(&entry.provider))
            })
            .collect();
        Some(Arc::new(Self {
            retest: true,
            ..Self::new(providers)
        }))
    }

    fn supports_vision(&self) -> bool {
        self.primary().provider.supports_vision()
    }

    fn tool_mode(&self) -> Option<antre_config::ToolMode> {
        self.primary().provider.tool_mode()
    }

    fn reasoning_effort(&self) -> Option<ReasoningEffort> {
        self.primary().provider.reasoning_effort()
    }

    /// The effort for the primary, and for the fallbacks that have none of
    /// their own; those without the option run as they are.
    fn with_reasoning_effort(
        self: Arc<Self>,
        effort: ReasoningEffort,
    ) -> Option<Arc<dyn LlmProvider>> {
        let primary = Arc::clone(&self.primary().provider).with_reasoning_effort(effort)?;
        let mut providers = vec![primary];
        providers.extend(self.chain.iter().skip(1).map(|entry| {
            let provider = Arc::clone(&entry.provider);
            if provider.reasoning_effort().is_some() {
                return provider;
            }
            Arc::clone(&provider)
                .with_reasoning_effort(effort)
                .unwrap_or(provider)
        }));
        Some(Arc::new(Self {
            retest: self.retest,
            ..Self::new(providers)
        }))
    }

    async fn probe(&self) -> anyhow::Result<()> {
        self.primary().provider.probe().await
    }

    fn probe_timeout(&self) -> Duration {
        self.primary().provider.probe_timeout()
    }

    async fn check_availability(&self) -> anyhow::Result<()> {
        self.primary().provider.check_availability().await
    }

    async fn model_metadata(&self) -> anyhow::Result<ModelMetadata> {
        self.primary().provider.model_metadata().await
    }

    fn context_window(&self) -> u32 {
        self.primary().provider.context_window()
    }

    fn context_limits(&self) -> crate::model::ContextLimits {
        self.primary().provider.context_limits()
    }

    async fn complete(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        self.complete_with_options(messages, tools, &AgentToolControls::default())
            .await
    }

    async fn complete_with_options(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        options: &AgentToolControls,
    ) -> anyhow::Result<CompletionResponse> {
        let mut ignore_attempt = |_: ProviderAttemptEvent| {};
        self.complete_with_options_tracked(messages, tools, options, &mut ignore_attempt)
            .await
    }

    async fn complete_with_options_tracked(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        options: &AgentToolControls,
        on_attempt: &mut (dyn FnMut(ProviderAttemptEvent) + Send),
    ) -> anyhow::Result<CompletionResponse> {
        let mut errors = Vec::new();
        let mut failures: Vec<(usize, ProviderFailure)> = Vec::new();
        let mut tried = Vec::new();
        let force_primary = self.chain.iter().all(|entry| entry.state.is_tripped());
        #[cfg(feature = "metrics")]
        let start = Instant::now();

        for (index, entry) in self.chain.iter().enumerate() {
            if !self.tries(index, force_primary) {
                continue;
            }
            tried.push(index);

            let provider_name = entry.provider.name().to_string();
            let model_id = entry.provider.id().to_string();
            let mut account = entry.provider.account();
            let mut on_entry_attempt = |event: ProviderAttemptEvent| {
                if let ProviderAttemptEvent::Started(identity) = &event {
                    account.clone_from(&identity.account);
                }
                on_attempt(event);
            };

            match entry
                .provider
                .complete_with_options_tracked(messages, tools, options, &mut on_entry_attempt)
                .await
            {
                Ok(resp) => {
                    entry.state.record_success();

                    // Record metrics on successful completion
                    #[cfg(feature = "metrics")]
                    {
                        let account_slug = account.map(|account| account.slug).unwrap_or_default();
                        let duration = start.elapsed().as_secs_f64();

                        counter!(
                            llm_metrics::COMPLETIONS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account_slug.clone()
                        )
                        .increment(1);

                        counter!(
                            llm_metrics::INPUT_TOKENS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account_slug.clone()
                        )
                        .increment(u64::from(resp.usage.input_tokens));

                        counter!(
                            llm_metrics::OUTPUT_TOKENS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account_slug.clone()
                        )
                        .increment(u64::from(resp.usage.output_tokens));

                        counter!(
                            llm_metrics::CACHE_READ_TOKENS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account_slug.clone()
                        )
                        .increment(u64::from(resp.usage.cache_read_tokens));

                        counter!(
                            llm_metrics::CACHE_WRITE_TOKENS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account_slug.clone()
                        )
                        .increment(u64::from(resp.usage.cache_write_tokens));

                        histogram!(
                            llm_metrics::COMPLETION_DURATION_SECONDS,
                            labels::PROVIDER => provider_name,
                            labels::MODEL => model_id,
                            "account" => account_slug
                        )
                        .record(duration);
                    }

                    return Ok(resp);
                },
                Err(e) => {
                    let kind = classify_error(&e);
                    let failure = typed_failure(entry.provider.as_ref(), &e);
                    if ProviderFailure::find(&e).is_some() {
                        entry.state.record_typed_failure(&failure);
                    } else {
                        entry.state.record_failure(&failure);
                    }
                    failures.push((index, failure));

                    // Record error metrics
                    #[cfg(feature = "metrics")]
                    {
                        counter!(
                            llm_metrics::COMPLETION_ERRORS_TOTAL,
                            labels::PROVIDER => provider_name.clone(),
                            labels::MODEL => model_id.clone(),
                            "account" => account.map(|account| account.slug).unwrap_or_default(),
                            labels::ERROR_TYPE => format!("{kind:?}")
                        )
                        .increment(1);
                    }

                    if !kind.should_failover() {
                        // Non-retryable error — propagate immediately.
                        return Err(e);
                    }

                    warn!(
                        provider = entry.provider.id(),
                        error = %e,
                        kind = ?kind,
                        "provider failed, trying next in chain"
                    );
                    errors.push(format!("{}: {e}", entry.provider.id()));
                },
            }
        }

        let message = format!(
            "all providers in failover chain failed: {}",
            errors.join("; ")
        );
        failures.extend(self.skipped(&tried));
        Err(anyhow::Error::new(exhausted_chain_failure(
            failures, message,
        )))
    }

    fn stream(
        &self,
        messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        self.stream_with_tools(messages, vec![])
    }

    fn stream_with_tools(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(
            self.failover_stream(messages, tools, AgentToolControls::default())
                .filter_map(|event| match event {
                    TrackedStreamEvent::Attempt(_) => None,
                    TrackedStreamEvent::Event(event) => Some(event),
                }),
        )
    }

    fn stream_with_tools_and_options(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(
            self.failover_stream(messages, tools, options)
                .filter_map(|event| match event {
                    TrackedStreamEvent::Attempt(_) => None,
                    TrackedStreamEvent::Event(event) => Some(event),
                }),
        )
    }

    fn stream_with_tools_and_options_tracked(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = TrackedStreamEvent> + Send + '_>> {
        self.failover_stream(messages, tools, options)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
