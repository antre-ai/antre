//! The accounts of one provider behind one model.
//!
//! [`AccountPool`] holds one provider instance per account (same provider,
//! same model, different credential). A call goes to the first account that
//! is not limited; a rate limit, quota, auth or billing failure blocks that
//! account and the call moves to the next one. When every account is
//! limited the pool fails with the limit that lifts first, so the failover
//! chain moves on to other providers and the quota wait knows how long to
//! wait. A pool of one is an account the call must not leave: it fails as
//! that account does.
//!
//! A turn the user started re-tests the held-back accounts once the others
//! have failed ([`LlmProvider::with_limit_retest`]): a quota may have been
//! reset or topped up before the date the provider gave.

mod limits;

use std::{pin::Pin, sync::Arc, time::Duration};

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
        AccountRef, AgentToolControls, ChatMessage, CompletionResponse, ContextLimits, LlmProvider,
        ModelMetadata, ProviderAttemptEvent, ProviderIdentity, ReasoningEffort, StreamEvent,
        TrackedStreamEvent,
    },
    provider_chain::{ProviderErrorKind, classify_error},
    provider_error::{LimitScope, ProviderError, ProviderFailure, QuotaWindow, Refusal},
};

pub use limits::{
    AccountLimit, account_limits, account_limits_of, clear_account_limits, restore_account_limits,
    set_account_limit_observer, set_account_limits_cleared_observer,
};
use limits::{RATE_LIMIT_DEFAULT, clear_disproved_limits, record_limit};

fn count_limit(_provider: &str, _account: &AccountRef, _limit: &AccountLimit) {
    #[cfg(feature = "metrics")]
    counter!(
        llm_metrics::ACCOUNT_LIMITS_TOTAL,
        labels::PROVIDER => _provider.to_string(),
        "account" => _account.slug.clone(),
        labels::ERROR_TYPE => _limit.kind.as_str()
    )
    .increment(1);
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
    pub account: AccountRef,
    pub provider: Arc<dyn LlmProvider>,
}

/// Accounts of one provider for one model, tried in order.
pub struct AccountPool {
    /// Provider name for messages and metrics (`kimi-code`, ...).
    provider: String,
    accounts: Vec<PoolAccount>,
    /// Try the held-back accounts too, after the others.
    retest: bool,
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
            retest: false,
        })
    }

    /// The accounts in the order they are tried.
    #[must_use]
    pub fn accounts(&self) -> Vec<&AccountRef> {
        self.accounts.iter().map(|member| &member.account).collect()
    }

    fn primary(&self) -> &PoolAccount {
        // `new` refuses an empty list.
        &self.accounts[0]
    }

    /// The account, when there is no other to move to.
    fn only(&self) -> Option<&PoolAccount> {
        match self.accounts.as_slice() {
            [only] => Some(only),
            _ => None,
        }
    }

    fn is_held_back(&self, member: &PoolAccount) -> bool {
        let alone = self.only().is_some();
        account_limits_of(&member.account.id)
            .iter()
            .any(|limit| !(alone && limit.is_a_guess()))
    }

    fn available(&self) -> Vec<&PoolAccount> {
        self.accounts
            .iter()
            .filter(|member| !self.is_held_back(member))
            .collect()
    }

    /// The accounts a call tries, in order: the available ones, then, when
    /// the user asked, the held-back ones.
    fn to_try(&self) -> Vec<&PoolAccount> {
        let (available, held_back): (Vec<_>, Vec<_>) = self
            .accounts
            .iter()
            .partition(|member| !self.is_held_back(member));
        if !self.retest {
            return available;
        }
        if !held_back.is_empty() {
            debug!(provider = %self.provider, count = held_back.len(), "re-testing held-back accounts");
        }
        available.into_iter().chain(held_back).collect()
    }

    /// What holds each limited account back the longest: the account cannot
    /// be used before that lifts.
    fn limited(&self, now: OffsetDateTime) -> Vec<(&AccountRef, AccountLimit)> {
        self.accounts
            .iter()
            .filter_map(|member| {
                account_limits_of(&member.account.id)
                    .into_iter()
                    .max_by_key(|limit| limit.to_error(now).retry_order(now))
                    .map(|limit| (&member.account, limit))
            })
            .collect()
    }

    /// The identity of an attempt, with the account when the instance does
    /// not know it.
    fn identify(member: &PoolAccount, identity: ProviderIdentity) -> ProviderIdentity {
        let account = identity.account.clone();
        identity.with_account(account.or_else(|| Some(member.account.clone())))
    }

    fn identify_attempt(member: &PoolAccount, event: ProviderAttemptEvent) -> ProviderAttemptEvent {
        match event {
            ProviderAttemptEvent::Started(identity) => {
                ProviderAttemptEvent::Started(Self::identify(member, identity))
            },
            ProviderAttemptEvent::Failed { identity, error } => ProviderAttemptEvent::Failed {
                identity: Self::identify(member, identity),
                error,
            },
            event @ ProviderAttemptEvent::FailedOver(_) => event,
        }
    }

    /// Record a failure of `member`, and decide whether to try the next.
    fn on_failure(&self, member: &PoolAccount, error: &anyhow::Error) -> Outcome {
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
        let Some(limit) = AccountLimit::from_failure(&member.account.id, &cause, &message, now)
        else {
            return Outcome::Propagate;
        };
        warn!(
            provider = %self.provider,
            account = %member.account.slug,
            kind = limit.kind.as_str(),
            until = %limit.until,
            "provider account limited"
        );
        count_limit(&self.provider, &member.account, &limit);
        record_limit(limit);
        if self.only().is_some() {
            return Outcome::Propagate;
        }
        Outcome::Rotate
    }

    fn on_success(&self, member: &PoolAccount) {
        clear_disproved_limits(&member.account.id);
    }

    /// The failure reported once no account is left: the limit that lifts
    /// first, preferring a rate limit or quota (worth waiting for) over an
    /// auth or billing refusal.
    fn exhausted(&self, errors: &[String]) -> ProviderFailure {
        let now = OffsetDateTime::now_utc();
        let limits = self.limited(now);
        if let (Some(member), [(_, limit)]) = (self.only(), limits.as_slice()) {
            let message = format!(
                "{} account \"{}\" is limited: {}",
                self.provider, member.account.label, limit.message
            );
            return ProviderFailure::new(limit.to_error(now), self.name(), message)
                .or_account(Some(member.account.clone()));
        }
        let detail = if errors.is_empty() {
            limits
                .iter()
                .map(|(account, limit)| format!("{}: {}", account.label, limit.message))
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

    fn refusals(
        &self,
        limits: &[(&AccountRef, AccountLimit)],
        now: OffsetDateTime,
    ) -> Vec<Refusal> {
        limits
            .iter()
            .map(|(account, limit)| Refusal {
                provider: self.name().to_string(),
                account: Some((*account).clone()),
                error: limit.to_error(now),
            })
            .collect()
    }

    /// A failure no other account would fix, with the limits of the accounts
    /// tried before it: the caller may wait for one of them.
    fn final_failure(&self, member: &PoolAccount, failure: ProviderFailure) -> ProviderFailure {
        let mut failure = failure.or_account(Some(member.account.clone()));
        if self.only().is_some() {
            return failure;
        }
        let now = OffsetDateTime::now_utc();
        let limits = self.limited(now);
        if !limits.is_empty() && failure.error.is_transient() {
            let mut refusals = self.refusals(&limits, now);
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
            .map(|member| {
                let provider = match apply(Arc::clone(&member.provider)) {
                    Some(provider) => {
                        changed = true;
                        provider
                    },
                    None => Arc::clone(&member.provider),
                };
                PoolAccount {
                    provider,
                    ..member.clone()
                }
            })
            .collect();
        if !changed {
            return None;
        }
        Self::new(self.provider.clone(), accounts).map(|pool| {
            Arc::new(Self {
                retest: self.retest,
                ..pool
            }) as Arc<dyn LlmProvider>
        })
    }

    fn pooled_stream(
        &self,
        messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
        options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = TrackedStreamEvent> + Send + '_>> {
        Box::pin(async_stream::stream! {
            let mut errors = Vec::new();
            for member in self.to_try() {
                debug!(provider = %self.provider, account = %member.account.slug, "streaming with account");
                let mut stream = member.provider.stream_with_tools_and_options_tracked(
                    messages.clone(),
                    tools.clone(),
                    options.clone(),
                );
                let mut emitted_output = false;
                let mut rotate = false;
                while let Some(event) = stream.next().await {
                    let event = match event {
                        TrackedStreamEvent::Attempt(attempt) => {
                            TrackedStreamEvent::Attempt(Self::identify_attempt(member, attempt))
                        },
                        event => event,
                    };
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
                        // After some output the answer cannot move to another
                        // account, and an account alone has nowhere to go.
                        if (!emitted_output || self.only().is_some())
                            && let Outcome::Rotate = self.on_failure(member, &error)
                        {
                            count_rotation(&self.provider);
                            yield TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed {
                                identity: ProviderIdentity::new(member.provider.name(), member.provider.id())
                                    .with_account(Some(member.account.clone())),
                                error: error.to_string(),
                            });
                            errors.push(format!("{}: {error}", member.account.label));
                            rotate = true;
                            break;
                        }
                        yield match event {
                            TrackedStreamEvent::Event(StreamEvent::Failure(failure)) => {
                                TrackedStreamEvent::Event(StreamEvent::Failure(
                                    self.final_failure(member, failure),
                                ))
                            },
                            event => event,
                        };
                        return;
                    }
                    match &event {
                        TrackedStreamEvent::Event(StreamEvent::Done(_)) => {
                            self.on_success(member);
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

    fn account(&self) -> Option<AccountRef> {
        self.only().map(|member| member.account.clone())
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

    fn with_limit_retest(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        Some(Arc::new(Self {
            provider: self.provider.clone(),
            accounts: self.accounts.clone(),
            retest: true,
        }))
    }

    fn probe_timeout(&self) -> Duration {
        self.primary().provider.probe_timeout()
    }

    async fn probe(&self) -> anyhow::Result<()> {
        let member = self.available().first().copied().unwrap_or(self.primary());
        member.provider.probe().await
    }

    async fn check_availability(&self) -> anyhow::Result<()> {
        let member = self.available().first().copied().unwrap_or(self.primary());
        member.provider.check_availability().await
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
        for member in self.to_try() {
            let mut on_member_attempt =
                |event: ProviderAttemptEvent| on_attempt(Self::identify_attempt(member, event));
            match member
                .provider
                .complete_with_options_tracked(messages, tools, options, &mut on_member_attempt)
                .await
            {
                Ok(response) => {
                    self.on_success(member);
                    return Ok(response);
                },
                Err(error) => match self.on_failure(member, &error) {
                    Outcome::Rotate => {
                        count_rotation(&self.provider);
                        errors.push(format!("{}: {error}", member.account.label));
                    },
                    Outcome::Propagate => {
                        return Err(match ProviderFailure::find(&error) {
                            Some(failure) => {
                                anyhow::Error::new(self.final_failure(member, failure.clone()))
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
