use {
    super::*,
    crate::model::Usage,
    std::sync::atomic::{AtomicUsize, Ordering},
};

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
                id: id.into(),
                label: format!("label-{id}"),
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
    let (first, first_calls) = Scripted::account("a", Script::Fail(quota(5)));
    let (second, second_calls) = Scripted::account("b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    assert_eq!(pool.account_ids(), vec!["a", "b"]);

    let response = pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("ok"));
    let limit = account_limit(provider, "a").unwrap();
    assert_eq!(limit.reason, AccountLimitReason::Quota);
    assert!(account_limit(provider, "b").is_none());

    // The blocked account is skipped on the next call.
    pool.complete(&messages(), &[]).await.unwrap();
    assert_eq!(first_calls.load(Ordering::SeqCst), 1);
    assert_eq!(second_calls.load(Ordering::SeqCst), 2);
    assert!(account_limits().iter().any(|l| l.provider == provider));

    clear_account_limit(provider, "a");
    assert!(account_limit(provider, "a").is_none());
}

#[tokio::test]
async fn non_account_errors_are_not_rotated() {
    let provider = "p-server";
    let (first, _) = Scripted::account("a", Script::Fail(ProviderError::Server { status: 503 }));
    let (second, second_calls) = Scripted::account("b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        ProviderFailure::find(&error).map(|f| f.error.clone()),
        Some(ProviderError::Server { status: 503 })
    );
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
    assert!(account_limit(provider, "a").is_none());
}

#[tokio::test]
async fn untyped_errors_are_classified_from_the_message() {
    let provider = "p-plain";
    let (first, _) = Scripted::account("a", Script::Plain("HTTP 401 unauthorized"));
    let (second, _) = Scripted::account("b", Script::Plain("429 Too Many Requests"));
    let (third, _) = Scripted::account("c", Script::Plain("insufficient_quota"));
    let (fourth, _) = Scripted::account("d", Script::Plain("something odd"));
    let pool = AccountPool::new(provider, vec![first, second, third, fourth]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(error.to_string(), "something odd");
    assert_eq!(
        account_limit(provider, "a").map(|l| l.reason),
        Some(AccountLimitReason::Auth)
    );
    assert_eq!(
        account_limit(provider, "b").map(|l| l.reason),
        Some(AccountLimitReason::RateLimit)
    );
    assert_eq!(
        account_limit(provider, "c").map(|l| l.reason),
        Some(AccountLimitReason::Quota)
    );
    assert!(account_limit(provider, "d").is_none());
}

#[tokio::test]
async fn exhausted_pool_reports_the_soonest_temporary_limit() {
    let provider = "p-exhausted";
    let (first, _) = Scripted::account("a", Script::Fail(quota(5)));
    let (second, _) = Scripted::account("b", Script::Fail(ProviderError::Auth));
    let (third, _) = Scripted::account("c", Script::Fail(quota(2)));
    let pool = AccountPool::new(provider, vec![first, second, third]).unwrap();

    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).unwrap();
    let soonest = account_limit(provider, "c").unwrap().until;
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
    let (first, _) = Scripted::account("a", Script::Fail(ProviderError::Billing));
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
        "a",
        Script::Fail(ProviderError::RateLimited {
            retry_after: None,
            scope: LimitScope::Requests,
        }),
    );
    let pool = AccountPool::new(provider, vec![first]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    let limit = account_limit(provider, "a").unwrap();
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
    let (first, _) = Scripted::account("a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    assert!(matches!(events.first(), Some(StreamEvent::Delta(text)) if text == "ok"));
    assert!(matches!(events.last(), Some(StreamEvent::Done(_))));

    let provider = "p-stream-exhausted";
    let (first, _) = Scripted::account("a", Script::Fail(quota(1)));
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
    let (first, _) = Scripted::account("a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("b", Script::Fail(server.clone()));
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
    let (first, _) = Scripted::account("a", Script::PartialThenFail);
    let (second, second_calls) = Scripted::account("b", Script::Ok);
    let pool = AccountPool::new(provider, vec![first, second]).unwrap();
    let events: Vec<StreamEvent> = pool.stream(messages()).collect().await;
    assert!(matches!(events.as_slice(), [
        StreamEvent::Delta(_),
        StreamEvent::Failure(_)
    ]));
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
    assert!(account_limit(provider, "a").is_none());
}

#[tokio::test]
async fn stream_propagates_non_account_errors() {
    let provider = "p-stream-server";
    let (first, _) = Scripted::account("a", Script::Plain("500 internal server error"));
    let (second, second_calls) = Scripted::account("b", Script::Ok);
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
    let (first, _) = Scripted::account("a", Script::Fail(quota(1)));
    let (second, _) = Scripted::account("b", Script::Ok);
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
    let (monthly, _) = Scripted::account("a", Script::Fail(unknown(QuotaWindow::Monthly)));
    let (rolling, _) = Scripted::account("b", Script::Fail(unknown(QuotaWindow::Rolling5h)));
    let pool = AccountPool::new("p-unknown-reset", vec![monthly, rolling]).unwrap();
    let error = pool.complete(&messages(), &[]).await.unwrap_err();
    assert_eq!(
        ProviderFailure::find(&error).unwrap().error,
        unknown(QuotaWindow::Rolling5h)
    );

    let (monthly, _) = Scripted::account("a", Script::Fail(unknown(QuotaWindow::Monthly)));
    let (known, _) = Scripted::account("b", Script::Fail(quota(3)));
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
    let limit = |error: ProviderError| AccountLimit::from_failure("p", "a", &error, "m", now);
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
