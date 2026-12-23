use {
    super::*,
    crate::{model::Usage, provider_chain::ProviderChain, provider_error::UNKNOWN_QUOTA_RECHECK},
    antre_common::AccountLimitKind,
    std::sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

/// Limits are process-wide, so each test has its own accounts.
fn account_ref(id: &str) -> AccountRef {
    AccountRef {
        id: format!("acc_{id}"),
        slug: id.into(),
        label: format!("label-{id}"),
    }
}

fn kinds(id: &str) -> Vec<AccountLimitKind> {
    account_limits_of(&account_ref(id).id)
        .into_iter()
        .map(|limit| limit.kind)
        .collect()
}

#[derive(Clone)]
enum Script {
    Ok,
    Fail(ProviderError),
    Plain(&'static str),
    /// Emits text, then fails mid-stream.
    PartialThenFail,
}

struct Scripted {
    script: Script,
    calls: Arc<AtomicUsize>,
    fast: bool,
}

impl Scripted {
    fn account(id: &str, script: Script) -> (PoolAccount, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let provider = Arc::new(Self {
            script,
            calls: Arc::clone(&calls),
            fast: false,
        });
        (
            PoolAccount {
                account: account_ref(id),
                provider,
            },
            calls,
        )
    }

    fn failure(error: &ProviderError) -> ProviderFailure {
        ProviderFailure::new(error.clone(), "mock", "limited")
    }
}

#[async_trait]
impl LlmProvider for Scripted {
    fn name(&self) -> &str {
        "mock"
    }

    fn id(&self) -> &str {
        "mock::model"
    }

    fn supports_fast_mode(&self) -> bool {
        true
    }

    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        Some(Arc::new(Self {
            script: self.script.clone(),
            calls: Arc::clone(&self.calls),
            fast: true,
        }))
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        match &self.script {
            Script::Ok | Script::PartialThenFail => Ok(CompletionResponse {
                reasoning: None,
                text: Some(
                    if self.fast {
                        "fast"
                    } else {
                        "ok"
                    }
                    .into(),
                ),
                tool_calls: vec![],
                usage: Usage::default(),
            }),
            Script::Fail(error) => Err(anyhow::Error::new(Self::failure(error))),
            Script::Plain(message) => anyhow::bail!("{message}"),
        }
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let events = match &self.script {
            Script::Ok => vec![
                StreamEvent::Delta("ok".into()),
                StreamEvent::Done(Usage::default()),
            ],
            Script::Fail(error) => vec![StreamEvent::Failure(Self::failure(error))],
            Script::Plain(message) => vec![StreamEvent::Error((*message).into())],
            Script::PartialThenFail => vec![
                StreamEvent::Delta("partial".into()),
                StreamEvent::Failure(Self::failure(&ProviderError::RateLimited {
                    retry_after: None,
                    scope: LimitScope::Requests,
                })),
            ],
        };
        Box::pin(tokio_stream::iter(events))
    }
}

fn quota(hours: i64) -> ProviderError {
    ProviderError::QuotaExhausted {
        resets_at: Some(OffsetDateTime::now_utc() + time::Duration::hours(hours)),
        window: QuotaWindow::Rolling5h,
    }
}

fn messages() -> Vec<ChatMessage> {
    vec![ChatMessage::user("hi")]
}

#[test]
fn empty_pool_is_refused() {
    assert!(AccountPool::new("p-empty", Vec::new()).is_none());
}

#[tokio::test]
async fn quota_moves_the_call_to_the_next_account_and_blocks_the_first() {
    let provider = "p-rotate";
    let (first, first_calls) = Scripted::account("rotate-a", Script::Fail(quota(5)));
    let (second, second_calls) = Scripted::account("rotate-b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    assert_eq!(pool.accounts(), vec![
        &account_ref("rotate-a"),
        &account_ref("rotate-b")
    ]);
    assert_eq!(pool.account(), None);

    let response = pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("ok"));
    assert_eq!(kinds("rotate-a"), vec![AccountLimitKind::Quota5h]);
    assert!(kinds("rotate-b").is_empty());

    // The blocked account is skipped on the next call.
    pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(first_calls.load(Ordering::SeqCst), 1);
    assert_eq!(second_calls.load(Ordering::SeqCst), 2);
    let first = account_ref("rotate-a").id;
    assert!(account_limits().iter().any(|l| l.account_id == first));

    clear_account_limits(&first);
    assert!(kinds("rotate-a").is_empty());
}

#[tokio::test]
async fn non_account_errors_are_not_rotated() {
    let provider = "p-server";
    let (first, _) = Scripted::account(
        "server-a",
        Script::Fail(ProviderError::Server { status: 503 }),
    );
    let (second, second_calls) = Scripted::account("server-b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        ProviderFailure::find(&error).map(|f| f.error.clone()),
        Some(ProviderError::Server { status: 503 })
    );
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
    assert!(kinds("server-a").is_empty());
}

#[tokio::test]
async fn untyped_errors_are_classified_from_the_message() {
    let provider = "p-plain";
    let (first, _) = Scripted::account("plain-a", Script::Plain("HTTP 401 unauthorized"));
    let (second, _) = Scripted::account("plain-b", Script::Plain("429 Too Many Requests"));
    let (third, _) = Scripted::account("plain-c", Script::Plain("insufficient_quota"));
    let (fourth, _) = Scripted::account("plain-d", Script::Plain("something odd"));
    let pool = AccountPool::new(provider, vec![first, second, third, fourth]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(error.to_string(), "something odd");
    assert_eq!(kinds("plain-a"), vec![AccountLimitKind::Auth]);
    assert_eq!(kinds("plain-b"), vec![AccountLimitKind::RateLimit]);
    assert_eq!(kinds("plain-c"), vec![AccountLimitKind::QuotaUnknown]);
    assert!(kinds("plain-d").is_empty());
}

#[tokio::test]
async fn exhausted_pool_reports_the_soonest_temporary_limit() {
    let provider = "p-exhausted";
    let (first, _) = Scripted::account("exhausted-a", Script::Fail(quota(5)));
    let (second, _) = Scripted::account("exhausted-b", Script::Fail(ProviderError::Auth));
    let (third, _) = Scripted::account("exhausted-c", Script::Fail(quota(2)));
    let pool = AccountPool::new(provider, vec![first, second, third]).unwrap();

    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).unwrap();
    let soonest = account_limits_of(&account_ref("exhausted-c").id)[0].until;
    assert_eq!(failure.error, ProviderError::QuotaExhausted {
        resets_at: Some(soonest),
        window: QuotaWindow::Rolling5h,
    });
    assert!(
        failure
            .message
            .contains("every p-exhausted account is limited")
    );

    // Every account is blocked now: the pool answers without a request.
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert!(
        ProviderFailure::find(&error)
            .unwrap()
            .error
            .is_temporary_limit()
    );
}

#[tokio::test]
async fn only_permanent_refusals_report_the_refusal() {
    let provider = "p-billing";
    let (first, _) = Scripted::account("billing-a", Script::Fail(ProviderError::Billing));
    let pool = AccountPool::new(provider, vec![first]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        ProviderFailure::find(&error).unwrap().error,
        ProviderError::Billing
    );
}

#[tokio::test]
async fn rate_limit_without_retry_after_blocks_briefly() {
    let provider = "p-rate";
    let (first, _) = Scripted::account(
        "rate-a",
        Script::Fail(ProviderError::RateLimited {
            retry_after: None,
            scope: LimitScope::Requests,
        }),
    );
    let (second, _) = Scripted::account("rate-b", Script::Fail(ProviderError::Auth));
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let limit = account_limits_of(&account_ref("rate-a").id).remove(0);
    let remaining = limit.until - OffsetDateTime::now_utc();
    assert!(remaining <= time::Duration::seconds(60));
    assert!(remaining > time::Duration::seconds(50));
    match &ProviderFailure::find(&error).unwrap().error {
        ProviderError::RateLimited { retry_after, .. } => {
            assert!(retry_after.is_some_and(|d| d <= RATE_LIMIT_DEFAULT));
        },
        other => panic!("unexpected error: {other:?}"),
    }
}

#[tokio::test]
async fn stream_rotates_before_output_and_reports_exhaustion() {
    let provider = "p-stream";
    let (first, _) = Scripted::account("stream-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("stream-b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    assert!(matches!(events.first(), Some(StreamEvent::Delta(text)) if text == "ok"));
    assert!(matches!(events.last(), Some(StreamEvent::Done(_))));

    let provider = "p-stream-exhausted";
    let (first, _) = Scripted::account("stream-a", Script::Fail(quota(1)));
    let pool = AccountPool::new(provider, vec![first]).unwrap();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    assert!(matches!(
        events.as_slice(),
        [StreamEvent::Failure(failure)] if failure.error.is_temporary_limit()
    ));
}

/// The last account's server error must not hide the quotas of the others.
#[tokio::test]
async fn a_server_error_keeps_the_limits_of_the_other_accounts() {
    let provider = "p-mixed";
    let server = ProviderError::Server { status: 503 };
    let (first, _) = Scripted::account("mixed-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("mixed-b", Script::Fail(server.clone()));
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    let Some(StreamEvent::Failure(streamed)) = events.last() else {
        panic!("expected a typed failure, got {events:?}");
    };
    for failure in [ProviderFailure::find(&error).unwrap(), streamed] {
        // Still a server error: the pool as a whole is not out of quota.
        assert_eq!(failure.error, server);
        assert_eq!(failure.chain.len(), 2);
        assert!(failure.chain[0].error.is_temporary_limit());
    }
}

#[tokio::test]
async fn stream_does_not_rotate_after_output() {
    let provider = "p-stream-partial";
    let (first, _) = Scripted::account("stream-partial-a", Script::PartialThenFail);
    let (second, second_calls) = Scripted::account("stream-partial-b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    assert!(matches!(events.as_slice(), [
        StreamEvent::Delta(_),
        StreamEvent::Failure(_)
    ]));
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
    assert!(kinds("stream-partial-a").is_empty());
}

#[tokio::test]
async fn stream_propagates_non_account_errors() {
    let provider = "p-stream-server";
    let (first, _) = Scripted::account(
        "stream-server-a",
        Script::Plain("500 internal server error"),
    );
    let (second, second_calls) = Scripted::account("stream-server-b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let events: Vec<TrackedStreamEvent> = pool
        .stream_with_tools_and_options_tracked(messages(), vec![], AgentToolControls::default())
        .collect()
        .await;
    assert!(matches!(
        events.first(),
        Some(TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(
            _
        )))
    ));
    assert!(matches!(
        events.last(),
        Some(TrackedStreamEvent::Event(StreamEvent::Error(_)))
    ));
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn fast_mode_applies_to_every_account() {
    let provider = "p-fast";
    let (first, _) = Scripted::account("fast-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("fast-b", Script::Ok);
    let pool = Arc::new(AccountPool::new(provider, vec![first, second]).unwrap());
    assert!(pool.supports_fast_mode());
    assert_eq!(pool.name(), "mock");
    assert_eq!(pool.id(), "mock::model");
    let fast = Arc::clone(&pool).with_fast_mode().unwrap();
    let response = fast.complete(&messages(), &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("fast"));
    assert!(
        Arc::clone(&pool)
            .with_reasoning_effort(ReasoningEffort::High)
            .is_none()
    );
}

#[tokio::test]
async fn a_pool_never_reports_its_own_recheck_as_the_reset() {
    let unknown = |window| ProviderError::QuotaExhausted {
        resets_at: None,
        window,
    };
    let (monthly, _) = Scripted::account(
        "unknown-reset-a",
        Script::Fail(unknown(QuotaWindow::Monthly)),
    );
    let (rolling, _) = Scripted::account(
        "unknown-reset-b",
        Script::Fail(unknown(QuotaWindow::Rolling5h)),
    );
    let pool = AccountPool::new("p-unknown-reset", vec![monthly, rolling]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        ProviderFailure::find(&error).unwrap().error,
        unknown(QuotaWindow::Rolling5h)
    );

    let (monthly, _) =
        Scripted::account("known-reset-a", Script::Fail(unknown(QuotaWindow::Monthly)));
    let (known, _) = Scripted::account("known-reset-b", Script::Fail(quota(3)));
    let pool = AccountPool::new("p-known-reset", vec![monthly, known]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert!(matches!(
        ProviderFailure::find(&error).unwrap().error,
        ProviderError::QuotaExhausted {
            resets_at: Some(_),
            window: QuotaWindow::Rolling5h
        }
    ));
}

#[test]
fn limits_from_failures() {
    let now = OffsetDateTime::now_utc();
    let limit = |error: ProviderError| AccountLimit::from_failure("a", &error, "m", now);
    assert!(limit(ProviderError::Network).is_none());
    assert!(limit(ProviderError::InvalidRequest).is_none());
    let quota_unknown = limit(ProviderError::QuotaExhausted {
        resets_at: None,
        window: QuotaWindow::Unknown,
    })
    .unwrap();
    assert_eq!(quota_unknown.until, now + UNKNOWN_QUOTA_RECHECK);
    assert!(!quota_unknown.reset_known);
    let billing = limit(ProviderError::Billing).unwrap();
    assert_eq!(billing.to_error(now), ProviderError::Billing);
    let rate = limit(ProviderError::RateLimited {
        retry_after: Some(Duration::from_secs(30)),
        scope: LimitScope::Tokens,
    })
    .unwrap();
    assert_eq!(rate.to_error(now), ProviderError::RateLimited {
        retry_after: Some(Duration::from_secs(30)),
        scope: LimitScope::Unknown,
    });
}

fn named(id: &str) -> Option<AccountRef> {
    Some(account_ref(id))
}

async fn started_accounts(provider: &dyn LlmProvider) -> Vec<Option<AccountRef>> {
    provider
        .stream_with_tools_and_options_tracked(messages(), vec![], AgentToolControls::default())
        .filter_map(|event| match event {
            TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(identity)) => {
                Some(identity.account)
            },
            _ => None,
        })
        .collect()
        .await
}

#[tokio::test]
async fn attempts_name_the_account_after_a_rotation() {
    let (first, _) = Scripted::account("named-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("named-b", Script::Ok);
    let pool = AccountPool::new("p-named", vec![first, second]).unwrap();
    assert_eq!(started_accounts(&pool).await, vec![
        named("named-a"),
        named("named-b")
    ]);

    let mut attempts = Vec::new();
    let mut on_attempt = |event| attempts.push(event);
    pool.complete_with_options_tracked(
        &messages(),
        &[],
        &AgentToolControls::default(),
        &mut on_attempt,
    )
    .await
    .unwrap();
    assert!(matches!(
        attempts.as_slice(),
        [ProviderAttemptEvent::Started(identity)] if identity.account == named("named-b")
    ));
}

#[tokio::test]
async fn a_weekly_quota_does_not_hide_a_five_hour_one() {
    let week = ProviderError::QuotaExhausted {
        resets_at: Some(OffsetDateTime::now_utc() + time::Duration::days(3)),
        window: QuotaWindow::Weekly,
    };
    let (other, _) = Scripted::account("two-kinds-b", Script::Fail(ProviderError::Auth));
    let now = OffsetDateTime::now_utc();
    let id = account_ref("two-kinds-a").id;
    for error in [&week, &quota(2)] {
        record_limit(AccountLimit::from_failure(&id, error, "limited", now).unwrap());
    }
    assert_eq!(kinds("two-kinds-a"), vec![
        AccountLimitKind::Quota5h,
        AccountLimitKind::QuotaWeekly
    ]);

    // The account comes back when the last of its limits lifts.
    let (first, first_calls) = Scripted::account("two-kinds-a", Script::Ok);
    let pool = AccountPool::new("p-two-kinds", vec![first, other]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).unwrap();
    assert_eq!(failure.error, week);
    assert_eq!(failure.account, named("two-kinds-a"));
    assert_eq!(first_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn failures_name_accounts_by_label() {
    let (first, _) = Scripted::account("label-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("label-b", Script::Fail(ProviderError::Billing));
    let pool = AccountPool::new("p-label", vec![first, second]).unwrap();
    for _ in 0..2 {
        let error = pool.complete(&messages(), &[]).await.unwrap_err();
        let message = error.to_string();
        assert!(message.contains("label-label-a: limited"), "{message}");
        assert!(!message.contains("acc_"), "{message}");
        let failure = ProviderFailure::find(&error).unwrap();
        let accounts: Vec<_> = failure.chain.iter().map(|r| r.account.clone()).collect();
        assert_eq!(accounts, vec![named("label-a"), named("label-b")]);
    }
}

#[tokio::test]
async fn an_account_alone_fails_as_itself_and_stays_limited() {
    let (only, calls) = Scripted::account("alone", Script::Fail(quota(1)));
    let pool = AccountPool::new("p-alone", vec![only]).unwrap();
    assert_eq!(pool.account(), named("alone"));

    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(error.to_string(), "limited");
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        error.to_string(),
        "p-alone account \"label-alone\" is limited: limited"
    );
    let failure = ProviderFailure::find(&error).unwrap();
    assert!(failure.error.is_temporary_limit());
    assert_eq!(failure.account, named("alone"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

/// Nobody said when a refused key works again, and there is no other account
/// to use meanwhile.
#[tokio::test]
async fn an_account_alone_is_tried_again_after_a_guessed_limit() {
    let (only, calls) = Scripted::account("guess", Script::Fail(ProviderError::Auth));
    let pool = AccountPool::new("p-guess", vec![only]).unwrap();
    for _ in 0..2 {
        pool.complete(&messages(), &[]).await.unwrap_err();
    }
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(kinds("guess"), vec![AccountLimitKind::Auth]);

    let (fixed, _) = Scripted::account("guess", Script::Ok);
    let pool = AccountPool::new("p-guess", vec![fixed]).unwrap();
    pool.complete(&messages(), &[]).await.unwrap();
    assert!(kinds("guess").is_empty());
}

#[tokio::test]
async fn new_limits_are_observed_and_stored_ones_come_back() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&seen);
    set_account_limit_observer(Box::new(move |limit| {
        sink.lock().unwrap().push(limit.clone());
    }));
    let (first, _) = Scripted::account("observed-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("observed-b", Script::Ok);
    let pool = AccountPool::new("p-observed", vec![first, second]).unwrap();
    pool.complete(&messages(), &[]).await.unwrap();

    let id = account_ref("observed-a").id;
    let mine = |limits: &[AccountLimit]| {
        limits
            .iter()
            .filter(|limit| limit.account_id == id)
            .cloned()
            .collect::<Vec<_>>()
    };
    let stored = mine(&seen.lock().unwrap());
    assert_eq!(stored, account_limits_of(&id));
    clear_account_limits(&id);
    assert!(account_limits_of(&id).is_empty());

    let expired = AccountLimit {
        kind: AccountLimitKind::Billing,
        until: OffsetDateTime::now_utc() - time::Duration::hours(1),
        ..stored[0].clone()
    };
    restore_account_limits(vec![stored[0].clone(), expired]);
    assert_eq!(account_limits_of(&id), stored);
    assert_eq!(mine(&seen.lock().unwrap()).len(), 1);
}

/// One account's quota must not stop the same model on another account.
#[tokio::test]
async fn chain_blocks_are_kept_per_account() {
    let alone = |id: &str, script| {
        let (member, calls) = Scripted::account(id, script);
        let pool = AccountPool::new("p-chain", vec![member]).unwrap();
        (Arc::new(pool) as Arc<dyn LlmProvider>, calls)
    };
    let (limited, _) = alone("chain-a", Script::Fail(quota(1)));
    let (backup, _) = alone("chain-backup", Script::Ok);
    let chain = ProviderChain::new(vec![limited, backup]);
    assert_eq!(started_accounts(&chain).await, vec![
        named("chain-a"),
        named("chain-backup")
    ]);
    assert_eq!(started_accounts(&chain).await, vec![named("chain-backup")]);

    let (other, other_calls) = alone("chain-b", Script::Ok);
    let (backup, _) = alone("chain-backup", Script::Ok);
    let chain = ProviderChain::new(vec![other, backup]);
    assert_eq!(started_accounts(&chain).await, vec![named("chain-b")]);
    assert_eq!(other_calls.load(Ordering::SeqCst), 1);

    // A new key for the account makes the chain try it again.
    clear_account_limits(&account_ref("chain-a").id);
    let (renewed, _) = alone("chain-a", Script::Ok);
    let chain = ProviderChain::new(vec![renewed]);
    assert_eq!(started_accounts(&chain).await, vec![named("chain-a")]);
}

/// Who answered, from the streaming and the non-streaming runner.
async fn answered_by(provider: Arc<dyn LlmProvider>) -> [Option<AccountRef>; 2] {
    let tools = crate::tool_registry::ToolRegistry::new();
    let content = crate::model::UserContent::text("hi");
    let streamed = crate::runner::run_agent_loop_streaming(
        Arc::clone(&provider),
        &tools,
        "system",
        &content,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .await
    .unwrap();
    let completed = crate::runner::run_agent_loop(provider, &tools, "system", &content, None, None)
        .await
        .unwrap();
    [streamed, completed].map(|result| result.answered_by.unwrap().account)
}

#[tokio::test]
async fn a_run_reports_the_account_that_answered() {
    let pool =
        |accounts| Arc::new(AccountPool::new("p-run", accounts).unwrap()) as Arc<dyn LlmProvider>;
    let (first, _) = Scripted::account("run-a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("run-b", Script::Ok);
    let rotated = answered_by(pool(vec![first, second])).await;
    assert_eq!(rotated, [named("run-b"), named("run-b")]);

    let (limited, _) = Scripted::account("run-c", Script::Fail(quota(1)));
    let (backup, _) = Scripted::account("run-d", Script::Ok);
    let chain = ProviderChain::new(vec![pool(vec![limited]), pool(vec![backup])]);
    let failed_over = answered_by(Arc::new(chain)).await;
    assert_eq!(failed_over, [named("run-d"), named("run-d")]);

    let (alone, _) = Scripted::account("run-e", Script::Ok);
    assert_eq!(answered_by(pool(vec![alone])).await, [
        named("run-e"),
        named("run-e")
    ]);
}

/// A limit stored with a reset two days away, as the provider announced it.
fn held_back(id: &str) {
    let now = OffsetDateTime::now_utc();
    restore_account_limits(vec![AccountLimit {
        account_id: account_ref(id).id,
        kind: AccountLimitKind::QuotaWeekly,
        until: now + time::Duration::days(2),
        reset_known: true,
        reported_at: now - time::Duration::days(1),
        message: "weekly limit".into(),
    }]);
}

fn retesting(pool: AccountPool) -> Arc<dyn LlmProvider> {
    Arc::new(pool).with_limit_retest().unwrap()
}

#[tokio::test]
async fn a_user_turn_tries_a_held_back_account_and_clears_it_on_success() {
    held_back("retest-ok");
    let (only, calls) = Scripted::account("retest-ok", Script::Ok);
    let pool = AccountPool::new("p-retest", vec![only.clone()]).unwrap();

    // An automatic run keeps waiting for the reset.
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert!(error.to_string().contains("is limited"));
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    let pool = retesting(AccountPool::new("p-retest", vec![only.clone()]).unwrap());
    let response = pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("ok"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(kinds("retest-ok").is_empty());

    // Lifted for automatic runs too.
    let pool = AccountPool::new("p-retest", vec![only]).unwrap();
    pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_failed_retest_keeps_the_account_limited_with_the_new_answer() {
    held_back("retest-fail");
    let (only, calls) = Scripted::account("retest-fail", Script::Fail(quota(3)));
    let pool = retesting(AccountPool::new("p-retest-fail", vec![only]).unwrap());

    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(error.to_string(), "limited");
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let limits = account_limits_of(&account_ref("retest-fail").id);
    let fresh = limits
        .iter()
        .find(|limit| limit.kind == AccountLimitKind::Quota5h)
        .unwrap();
    assert!(fresh.reported_at > OffsetDateTime::now_utc() - time::Duration::minutes(1));
}

#[tokio::test]
async fn a_user_turn_tries_the_available_accounts_before_the_held_back_ones() {
    held_back("order-held");
    let (held, held_calls) = Scripted::account("order-held", Script::Ok);
    let (free, free_calls) = Scripted::account("order-free", Script::Ok);
    let pool = retesting(AccountPool::new("p-order", vec![held, free]).unwrap());
    pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(held_calls.load(Ordering::SeqCst), 0);
    assert_eq!(free_calls.load(Ordering::SeqCst), 1);
    assert_eq!(kinds("order-held"), vec![AccountLimitKind::QuotaWeekly]);

    held_back("order-held-2");
    let (held, held_calls) = Scripted::account("order-held-2", Script::Ok);
    let (limited, _) = Scripted::account("order-limited", Script::Fail(quota(1)));
    let pool = retesting(AccountPool::new("p-order-2", vec![held, limited]).unwrap());
    let mut stream = pool.stream(messages());
    let mut answered = false;
    while let Some(event) = stream.next().await {
        answered |= matches!(event, StreamEvent::Done(_));
    }
    assert!(answered);
    assert_eq!(held_calls.load(Ordering::SeqCst), 1);
    assert!(kinds("order-held-2").is_empty());
}

#[tokio::test]
async fn cleared_limits_are_reported_so_the_stored_ones_go() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&seen);
    set_account_limits_cleared_observer(Box::new(move |account_id| {
        sink.lock().unwrap().push(account_id.to_string());
    }));
    let reported = |id: &str| {
        let id = account_ref(id).id;
        seen.lock()
            .unwrap()
            .iter()
            .filter(|seen| **seen == id)
            .count()
    };

    held_back("cleared-by-user");
    clear_account_limits(&account_ref("cleared-by-user").id);
    assert_eq!(reported("cleared-by-user"), 1);

    held_back("cleared-by-answer");
    let (only, _) = Scripted::account("cleared-by-answer", Script::Ok);
    let pool = retesting(AccountPool::new("p-cleared", vec![only.clone()]).unwrap());
    pool.complete(&messages(), &[]).await.unwrap();
    // A later answer has nothing left to clear.
    pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(reported("cleared-by-answer"), 1);
}

/// The chain skips a blocked primary for automatic runs only.
#[tokio::test]
async fn a_user_turn_tries_the_blocked_primary_of_a_chain() {
    let alone = |id: &str, script| {
        let (member, _) = Scripted::account(id, script);
        Arc::new(AccountPool::new("p-chain-retest", vec![member]).unwrap()) as Arc<dyn LlmProvider>
    };
    let chain = |primary| ProviderChain::new(vec![primary, alone("retest-backup", Script::Ok)]);
    let limited = chain(alone("retest-primary", Script::Fail(quota(2))));
    started_accounts(&limited).await;
    assert_eq!(started_accounts(&limited).await, vec![named(
        "retest-backup"
    )]);

    let retested = Arc::new(chain(alone("retest-primary", Script::Fail(quota(2)))))
        .with_limit_retest()
        .unwrap();
    assert_eq!(started_accounts(&*retested).await, vec![
        named("retest-primary"),
        named("retest-backup")
    ]);

    let reset = Arc::new(chain(alone("retest-primary", Script::Ok)))
        .with_limit_retest()
        .unwrap();
    assert_eq!(started_accounts(&*reset).await, vec![named(
        "retest-primary"
    )]);
    // The answer lifted the block for the runs that follow.
    let after = chain(alone("retest-primary", Script::Ok));
    assert_eq!(started_accounts(&after).await, vec![named(
        "retest-primary"
    )]);
}
