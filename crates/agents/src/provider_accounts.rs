//! Several accounts of one provider behind one model.
//!
//! [`AccountPool`] holds one provider instance per account (same provider,
//! same model, different credential). A call goes to the first account that
//! is not limited; a rate limit, quota, auth or billing failure blocks that
//! account and the call moves to the next one. When every account is
//! limited the pool fails with the limit that lifts first, so the failover
//! chain moves on to other providers and the quota wait knows how long to
//! wait. Limits are process-wide (pools are rebuilt with the registry) and
//! readable through [`account_limits`] for the settings UI.

use std::{
    collections::HashMap,
    pin::Pin,
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

use {
    async_trait::async_trait,
    time::OffsetDateTime,
    tokio_stream::{Stream, StreamExt},
    tracing::{debug, warn},
};

#[cfg(feature = "metrics")]
use antre_metrics::{counter, labels, llm as llm_metrics};

use crate::{
    model::{
        AgentToolControls, ChatMessage, CompletionResponse, ContextLimits, LlmProvider,
        ModelMetadata, ProviderAttemptEvent, ProviderIdentity, ReasoningEffort, StreamEvent,
        TrackedStreamEvent,
    },
    provider_chain::{ProviderErrorKind, classify_error},
    provider_error::{
        LimitScope, ProviderError, ProviderFailure, QuotaWindow, Refusal, UNKNOWN_QUOTA_RECHECK,
    },
};

/// How long an account is skipped after a rate limit with no `Retry-After`.
const RATE_LIMIT_DEFAULT: Duration = Duration::from_secs(60);
/// Why an account is skipped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountLimitReason {
    RateLimit,
    Quota,
    Auth,
    Billing,
}

/// An account skipped until `until`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountLimit {
    pub provider: String,
    pub account_id: String,
    pub until: OffsetDateTime,
    pub reason: AccountLimitReason,
    /// The provider's own message, for the UI tooltip.
    pub message: String,
    window: QuotaWindow,
    /// `false` when `until` is only when the account is tried again.
    pub reset_known: bool,
}

impl AccountLimit {
    fn from_failure(
        provider: &str,
        account_id: &str,
        error: &ProviderError,
        message: &str,
        now: OffsetDateTime,
    ) -> Option<Self> {
        let (reason, until, window) = match error {
            ProviderError::RateLimited { retry_after, .. } => (
                AccountLimitReason::RateLimit,
                now + retry_after.unwrap_or(RATE_LIMIT_DEFAULT),
                QuotaWindow::Unknown,
            ),
            ProviderError::QuotaExhausted { resets_at, window } => (
                AccountLimitReason::Quota,
                resets_at.unwrap_or(now + UNKNOWN_QUOTA_RECHECK),
                *window,
            ),
            ProviderError::Auth => (
                AccountLimitReason::Auth,
                now + UNKNOWN_QUOTA_RECHECK,
                QuotaWindow::Unknown,
            ),
            ProviderError::Billing => (
                AccountLimitReason::Billing,
                now + UNKNOWN_QUOTA_RECHECK,
                QuotaWindow::Unknown,
            ),
            _ => return None,
        };
        Some(Self {
            provider: provider.to_string(),
            account_id: account_id.to_string(),
            until,
            reason,
            message: message.to_string(),
            window,
            reset_known: error.retry_instant(now).is_some(),
        })
    }

    /// The limit as a provider error measured from `now`, so a caller that
    /// waits for the reset waits for what is left of it.
    fn to_error(&self, now: OffsetDateTime) -> ProviderError {
        match self.reason {
            AccountLimitReason::RateLimit => ProviderError::RateLimited {
                retry_after: Duration::try_from(self.until - now).ok(),
                scope: LimitScope::Unknown,
            },
            AccountLimitReason::Quota => ProviderError::QuotaExhausted {
                resets_at: self.reset_known.then_some(self.until),
                window: self.window,
            },
            AccountLimitReason::Auth => ProviderError::Auth,
            AccountLimitReason::Billing => ProviderError::Billing,
        }
    }
}

type LimitKey = (String, String);

fn limits() -> &'static Mutex<HashMap<LimitKey, AccountLimit>> {
    static LIMITS: OnceLock<Mutex<HashMap<LimitKey, AccountLimit>>> = OnceLock::new();
    LIMITS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn key(provider: &str, account_id: &str) -> LimitKey {
    (provider.to_string(), account_id.to_string())
}

/// The account's current limit, if it has not lifted yet.
#[must_use]
pub fn account_limit(provider: &str, account_id: &str) -> Option<AccountLimit> {
    let now = OffsetDateTime::now_utc();
    let mut map = limits().lock().unwrap_or_else(|e| e.into_inner());
    let entry_key = key(provider, account_id);
    match map.get(&entry_key) {
        Some(limit) if limit.until > now => Some(limit.clone()),
        Some(_) => {
            map.remove(&entry_key);
            None
        },
        None => None,
    }
}

/// Every account limit that has not lifted yet.
#[must_use]
pub fn account_limits() -> Vec<AccountLimit> {
    let now = OffsetDateTime::now_utc();
    let mut map = limits().lock().unwrap_or_else(|e| e.into_inner());
    map.retain(|_, limit| limit.until > now);
    map.values().cloned().collect()
}

/// Forget an account's limit (the user replaced its key, or removed it).
pub fn clear_account_limit(provider: &str, account_id: &str) {
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key(provider, account_id));
}

fn record_limit(limit: AccountLimit) {
    #[cfg(feature = "metrics")]
    counter!(
        llm_metrics::ACCOUNT_LIMITS_TOTAL,
        labels::PROVIDER => limit.provider.clone(),
        labels::ERROR_TYPE => format!("{:?}", limit.reason)
    )
    .increment(1);
    let entry_key = key(&limit.provider, &limit.account_id);
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(entry_key, limit);
}

fn count_rotation(_provider: &str) {
    #[cfg(feature = "metrics")]
    counter!(
        llm_metrics::ACCOUNT_ROTATIONS_TOTAL,
        labels::PROVIDER => _provider.to_string()
    )
    .increment(1);
}

/// One account's provider instance in a pool.
#[derive(Clone)]
pub struct PoolAccount {
    /// Account id, unique within the provider.
    pub id: String,
    pub label: String,
    pub provider: Arc<dyn LlmProvider>,
}

/// Accounts of one provider for one model, tried in order.
pub struct AccountPool {
    /// Provider name the limits are recorded under (`kimi-code`, ...).
    provider: String,
    accounts: Vec<PoolAccount>,
}

/// What the pool does after an account failed.
enum Outcome {
    /// The account is limited: try the next one.
    Rotate,
    /// Not an account problem: give the error to the caller as it is.
    Propagate,
}

impl AccountPool {
    /// A pool over `accounts`, or `None` when there are none.
    #[must_use]
    pub fn new(provider: impl Into<String>, accounts: Vec<PoolAccount>) -> Option<Self> {
        (!accounts.is_empty()).then(|| Self {
            provider: provider.into(),
            accounts,
        })
    }

    /// Account ids in the order they are tried.
    #[must_use]
    pub fn account_ids(&self) -> Vec<&str> {
        self.accounts.iter().map(|a| a.id.as_str()).collect()
    }

    fn primary(&self) -> &PoolAccount {
        // `new` refuses an empty list.
        &self.accounts[0]
    }

    fn available(&self) -> Vec<&PoolAccount> {
        self.accounts
            .iter()
            .filter(|account| account_limit(&self.provider, &account.id).is_none())
            .collect()
    }

    fn limited(&self) -> Vec<AccountLimit> {
        self.accounts
            .iter()
            .filter_map(|account| account_limit(&self.provider, &account.id))
            .collect()
    }

    /// Record a failure of `account`, and decide whether to try the next.
    fn on_failure(&self, account: &PoolAccount, error: &anyhow::Error) -> Outcome {
        let now = OffsetDateTime::now_utc();
        let (cause, message) = match ProviderFailure::find(error) {
            Some(failure) => (failure.error.clone(), failure.message.clone()),
            None => {
                let cause = match classify_error(error) {
                    ProviderErrorKind::RateLimit => ProviderError::RateLimited {
                        retry_after: None,
                        scope: LimitScope::Unknown,
                    },
                    ProviderErrorKind::AuthError => ProviderError::Auth,
                    ProviderErrorKind::BillingExhausted => ProviderError::QuotaExhausted {
                        resets_at: None,
                        window: QuotaWindow::Unknown,
                    },
                    _ => return Outcome::Propagate,
                };
                (cause, error.to_string())
            },
        };
        let Some(limit) =
            AccountLimit::from_failure(&self.provider, &account.id, &cause, &message, now)
        else {
            return Outcome::Propagate;
        };
        warn!(
            provider = %self.provider,
            account = %account.label,
            reason = ?limit.reason,
            until = %limit.until,
            "provider account limited, trying the next account"
        );
        record_limit(limit);
        Outcome::Rotate
    }

    /// The failure reported once no account is left: the limit that lifts
    /// first, preferring a rate limit or quota (worth waiting for) over an
    /// auth or billing refusal.
    fn exhausted(&self, errors: &[String]) -> ProviderFailure {
        let now = OffsetDateTime::now_utc();
        let limits = self.limited();
        let detail = if errors.is_empty() {
            limits
                .iter()
                .map(|limit| format!("{}: {}", limit.account_id, limit.message))
                .collect::<Vec<_>>()
                .join("; ")
        } else {
            errors.join("; ")
        };
        let message = format!("every {} account is limited: {detail}", self.provider);
        if limits.is_empty() {
            return ProviderFailure::new(
                ProviderError::RateLimited {
                    retry_after: Some(RATE_LIMIT_DEFAULT),
                    scope: LimitScope::Unknown,
                },
                self.name(),
                message,
            );
        }
        ProviderFailure::from_refusals(self.refusals(&limits, now), message)
    }

    fn refusals(&self, limits: &[AccountLimit], now: OffsetDateTime) -> Vec<Refusal> {
        limits
            .iter()
            .map(|limit| Refusal {
                provider: self.name().to_string(),
                error: limit.to_error(now),
            })
            .collect()
    }

    /// A failure no other account would fix, with the limits of the accounts
    /// tried before it: the caller may wait for one of them.
    fn with_limited_accounts(&self, mut failure: ProviderFailure) -> ProviderFailure {
        let limits = self.limited();
        if !limits.is_empty() && failure.error.is_transient() {
            let mut refusals = self.refusals(&limits, OffsetDateTime::now_utc());
            refusals.extend(failure.refusals());
            failure.chain = refusals;
        }
        failure
    }

    fn map_accounts(
        &self,
        apply: impl Fn(Arc<dyn LlmProvider>) -> Option<Arc<dyn LlmProvider>>,
    ) -> Option<Arc<dyn LlmProvider>> {
        let mut changed = false;
        let accounts = self
            .accounts
            .iter()
            .map(|account| {
                let provider = match apply(Arc::clone(&account.provider)) {
                    Some(provider) => {
                        changed = true;
                        provider
                    },
                    None => Arc::clone(&account.provider),
                };
                PoolAccount {
                    provider,
                    ..account.clone()
                }
            })
            .collect();
        if !changed {
            return None;
        }
        Self::new(self.provider.clone(), accounts)
            .map(|pool| Arc::new(pool) as Arc<dyn LlmProvider>)
    }

    fn pooled_stream(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = TrackedStreamEvent> + Send + '_>> {
        Box::pin(async_stream::stream! {
            let mut errors = Vec::new();
            for account in self.available() {
                debug!(provider = %self.provider, account = %account.label, "streaming with account");
                let mut stream = account.provider.stream_with_tools_and_options_tracked(
                    messages.clone(),
                    tools.clone(),
                    options.clone(),
                );
                let mut emitted_output = false;
                let mut rotate = false;
                while let Some(event) = stream.next().await {
                    let failure = match &event {
                        TrackedStreamEvent::Event(StreamEvent::Failure(failure)) => {
                            Some(anyhow::Error::new(failure.clone()))
                        },
                        TrackedStreamEvent::Event(StreamEvent::Error(error)) => {
                            Some(anyhow::anyhow!(error.clone()))
                        },
                        _ => None,
                    };
                    if let Some(error) = failure {
                        if !emitted_output
                            && let Outcome::Rotate = self.on_failure(account, &error)
                        {
                            count_rotation(&self.provider);
                            yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed {
                                identity: ProviderIdentity::new(
                                    account.provider.name(),
                                    account.provider.id(),
                                ),
                                error: error.to_string(),
                            });
                            errors.push(format!("{}: {error}", account.id));
                            rotate = true;
                            break;
                        }
                        yield match event {
                            TrackedStreamEvent::Event(StreamEvent::Failure(failure)) => {
                                TrackedStreamEvent::Event(StreamEvent::Failure(
                                    self.with_limited_accounts(failure),
                                ))
                            },
                            event => event,
                        };
                        return;
                    }
                    match &event {
                        TrackedStreamEvent::Event(StreamEvent::Done(_)) => {
                            yield event;
                            return;
                        },
                        TrackedStreamEvent::Event(StreamEvent::ProviderRaw(_))
                        | TrackedStreamEvent::Attempt(_) => {},
                        TrackedStreamEvent::Event(_) => emitted_output = true,
                    }
                    yield event;
                }
                if !rotate {
                    // The account's stream ended on its own; nothing to retry.
                    return;
                }
            }
            yield TrackedStreamEvent::Event(StreamEvent::Failure(self.exhausted(&errors)));
        })
    }
}

#[async_trait]
impl LlmProvider for AccountPool {
    fn name(&self) -> &str {
        self.primary().provider.name()
    }

    fn id(&self) -> &str {
        self.primary().provider.id()
    }

    fn supports_tools(&self) -> bool {
        self.primary().provider.supports_tools()
    }

    fn context_window(&self) -> u32 {
        self.primary().provider.context_window()
    }

    fn context_limits(&self) -> ContextLimits {
        self.primary().provider.context_limits()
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

    fn with_reasoning_effort(
        self: Arc<Self>,
        effort: ReasoningEffort,
    ) -> Option<Arc<dyn LlmProvider>> {
        self.map_accounts(|provider| provider.with_reasoning_effort(effort))
    }

    fn supports_fast_mode(&self) -> bool {
        self.primary().provider.supports_fast_mode()
    }

    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        self.map_accounts(LlmProvider::with_fast_mode)
    }

    fn probe_timeout(&self) -> Duration {
        self.primary().provider.probe_timeout()
    }

    async fn probe(&self) -> anyhow::Result<()> {
        let account = self.available().first().copied().unwrap_or(self.primary());
        account.provider.probe().await
    }

    async fn check_availability(&self) -> anyhow::Result<()> {
        let account = self.available().first().copied().unwrap_or(self.primary());
        account.provider.check_availability().await
    }

    async fn model_metadata(&self) -> anyhow::Result<ModelMetadata> {
        self.primary().provider.model_metadata().await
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
        for account in self.available() {
            match account
                .provider
                .complete_with_options_tracked(messages, tools, options, on_attempt)
                .await
            {
                Ok(response) => return Ok(response),
                Err(error) => match self.on_failure(account, &error) {
                    Outcome::Rotate => {
                        count_rotation(&self.provider);
                        errors.push(format!("{}: {error}", account.id));
                    },
                    Outcome::Propagate => {
                        return Err(match ProviderFailure::find(&error) {
                            Some(failure) => {
                                anyhow::Error::new(self.with_limited_accounts(failure.clone()))
                            },
                            None => error,
                        });
                    },
                },
            }
        }
        Err(anyhow::Error::new(self.exhausted(&errors)))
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
        self.stream_with_tools_and_options(messages, tools, AgentToolControls::default())
    }

    fn stream_with_tools_and_options(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(
            self.pooled_stream(messages, tools, options)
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
        self.pooled_stream(messages, tools, options)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
