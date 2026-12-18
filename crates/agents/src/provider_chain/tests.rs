use {
    super::*,
    crate::{
        model::{ChatMessage, StreamEvent, Usage},
        provider_error::Refusal,
    },
    async_trait::async_trait,
    tokio_stream::StreamExt,
};

/// A mock provider that always succeeds.
struct SuccessProvider {
    id: &'static str,
}

#[async_trait]
impl LlmProvider for SuccessProvider {
    fn name(&self) -> &str {
        "success"
    }

    fn id(&self) -> &str {
        self.id
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Ok(CompletionResponse {
            reasoning: None,
            text: Some("ok".into()),
            tool_calls: vec![],
            usage: Usage {
                input_tokens: 1,
                output_tokens: 1,
                ..Default::default()
            },
        })
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Done(Usage {
            input_tokens: 1,
            output_tokens: 1,
            ..Default::default()
        })))
    }
}

/// A mock provider that always fails with a configurable error message.
struct FailingProvider {
    id: &'static str,
    error_msg: &'static str,
}

#[async_trait]
impl LlmProvider for FailingProvider {
    fn name(&self) -> &str {
        "failing"
    }

    fn id(&self) -> &str {
        self.id
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("{}", self.error_msg)
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Error(
            self.error_msg.into(),
        )))
    }
}

/// A mock provider that fails with a typed failure.
struct TypedFailingProvider {
    id: &'static str,
    failure: ProviderFailure,
}

#[async_trait]
impl LlmProvider for TypedFailingProvider {
    fn name(&self) -> &str {
        "typed"
    }

    fn id(&self) -> &str {
        self.id
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Err(anyhow::Error::new(self.failure.clone()))
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Failure(
            self.failure.clone(),
        )))
    }
}

fn quota_failure(provider: &str, hours: i64) -> ProviderFailure {
    ProviderFailure::new(
        ProviderError::QuotaExhausted {
            resets_at: Some(time::OffsetDateTime::now_utc() + time::Duration::hours(hours)),
            window: QuotaWindow::Rolling5h,
        },
        provider,
        format!("{provider} usage limit reached"),
    )
}

#[tokio::test]
async fn typed_quota_rotates_and_blocks_provider_until_reset() {
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "glm-a",
            failure: quota_failure("zai-code", 3),
        }),
        Arc::new(SuccessProvider { id: "kimi-a" }),
    ]);
    let response = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("ok"));
    // One quota failure is enough to skip the provider (no 3-strike wait),
    // and the block outlives this chain: the next request's chain skips it.
    assert!(chain.chain[0].state.is_tripped());
    assert!(!chain.chain[1].state.is_tripped());
    let next = ProviderChain::new(vec![
        Arc::new(SuccessProvider {
            id: "glm-unblocked",
        }),
        Arc::new(SuccessProvider { id: "kimi-a" }),
    ]);
    assert!(!next.chain[0].state.is_tripped());
    let same_model = ProviderChain::new(vec![Arc::new(SuccessProvider { id: "glm-a" })]);
    assert!(same_model.chain[0].state.is_tripped());
}

#[tokio::test]
async fn quota_without_reset_skips_the_provider_for_a_while() {
    let failure = ProviderFailure::new(
        ProviderError::QuotaExhausted {
            resets_at: None,
            window: QuotaWindow::Rolling5h,
        },
        "custom-kimi",
        "5-hour usage limit",
    );
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "kimi-no-reset",
            failure,
        }),
        Arc::new(SuccessProvider { id: "glm-ok" }),
    ]);
    let response = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(response.text.as_deref(), Some("ok"));
    assert!(chain.chain[0].state.is_tripped());
}

#[tokio::test]
async fn a_limit_still_wins_over_providers_out_of_credit() {
    let billing = ProviderFailure::new(ProviderError::Billing, "kimi-code", "monthly credit");
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "kimi-billing",
            failure: billing.clone(),
        }),
        Arc::new(TypedFailingProvider {
            id: "glm-quota",
            failure: quota_failure("zai-code", 2),
        }),
    ]);
    let error = chain.complete(&[], &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).expect("typed failure");
    assert_eq!(failure.provider, "zai-code");
    assert!(failure.error.is_temporary_limit());

    let only_billing = ProviderChain::new(vec![Arc::new(TypedFailingProvider {
        id: "kimi-billing-only",
        failure: billing,
    })]);
    let error = only_billing.complete(&[], &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).expect("typed failure");
    assert_eq!(failure.error, ProviderError::Billing);
}

#[tokio::test]
async fn exhausted_chain_reports_soonest_reset_as_typed_failure() {
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "glm-b",
            failure: quota_failure("zai-code", 5),
        }),
        Arc::new(TypedFailingProvider {
            id: "kimi-b",
            failure: quota_failure("kimi-code", 2),
        }),
    ]);
    let error = chain.complete(&[], &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).expect("typed failure");
    assert_eq!(failure.provider, "kimi-code");
    assert!(
        failure
            .message
            .contains("all providers in failover chain failed")
    );

    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "glm-c",
            failure: quota_failure("zai-code", 5),
        }),
        Arc::new(TypedFailingProvider {
            id: "kimi-c",
            failure: quota_failure("kimi-code", 2),
        }),
    ]);
    let events: Vec<StreamEvent> = chain.stream(vec![]).collect().await;
    let Some(StreamEvent::Failure(failure)) = events.last() else {
        panic!("expected a typed failure, got {events:?}");
    };
    assert_eq!(failure.provider, "kimi-code");
}

/// A quota failure exactly as Kimi answers it: HTTP 429, no reset, and a
/// `Retry-After: 30` that says nothing about the quota.
fn kimi_quota_failure(provider: &str, limit: &str) -> ProviderFailure {
    let body = serde_json::json!({
        "error": { "message": limit, "type": "exceeded_current_quota_error" }
    })
    .to_string();
    let mut headers = http::HeaderMap::new();
    headers.insert("retry-after", http::HeaderValue::from_static("30"));
    crate::provider_error::reset::classify_http(
        crate::provider_error::reset::HttpFailure {
            provider,
            status: 429,
            headers: &headers,
            body: &body,
            tz: time::UtcOffset::UTC,
            message: None,
        },
        time::OffsetDateTime::now_utc(),
    )
}

const KIMI_5H: &str = "You've reached your 5-hour usage limit. Your quota will reset when the \
                       current 5-hour window ends.";
const KIMI_MONTHLY: &str = "You've reached your monthly usage limit for this billing cycle.";

async fn chain_failure(entries: Vec<(&'static str, ProviderFailure)>) -> ProviderFailure {
    let chain = ProviderChain::new(
        entries
            .into_iter()
            .map(|(id, failure)| {
                Arc::new(TypedFailingProvider { id, failure }) as Arc<dyn LlmProvider>
            })
            .collect(),
    );
    let error = chain.complete(&[], &[]).await.unwrap_err();
    ProviderFailure::find(&error)
        .cloned()
        .expect("typed failure")
}

#[tokio::test]
async fn a_monthly_limit_first_in_the_chain_does_not_hide_a_5_hour_one() {
    let monthly = kimi_quota_failure("custom-kimi", KIMI_MONTHLY);
    let five_hours = kimi_quota_failure("kimi-code", KIMI_5H);
    let failure = chain_failure(vec![
        ("order-monthly-a", monthly.clone()),
        ("order-5h-a", five_hours.clone()),
    ])
    .await;
    assert_eq!(failure.provider, "kimi-code");
    let failure = chain_failure(vec![
        ("order-5h-b", five_hours),
        ("order-monthly-b", monthly),
    ])
    .await;
    assert_eq!(failure.provider, "kimi-code");
}

#[tokio::test]
async fn an_unknown_5_hour_reset_is_probed_before_a_far_known_one() {
    let failure = chain_failure(vec![
        ("far-weekly", quota_failure("zai-code", 72)),
        ("near-5h", kimi_quota_failure("kimi-code", KIMI_5H)),
    ])
    .await;
    assert_eq!(failure.provider, "kimi-code");
    // With no better candidate than a monthly limit, the known reset wins.
    let failure = chain_failure(vec![
        (
            "month-first",
            kimi_quota_failure("custom-kimi", KIMI_MONTHLY),
        ),
        ("known-second", quota_failure("zai-code", 3)),
    ])
    .await;
    assert_eq!(failure.provider, "zai-code");
}

#[tokio::test]
async fn skipped_providers_still_count_when_the_chain_is_exhausted() {
    let entries = || {
        vec![
            (
                "skip-primary",
                kimi_quota_failure("custom-kimi", KIMI_MONTHLY),
            ),
            ("skip-fallback", quota_failure("zai-code", 3)),
        ]
    };
    assert_eq!(chain_failure(entries()).await.provider, "zai-code");
    // Both are blocked now, so only the primary is probed.
    assert_eq!(chain_failure(entries()).await.provider, "zai-code");
}

/// Providers out of quota next to broken ones: the quota decides and every
/// cause is reported, whatever the order.
#[tokio::test]
async fn mixed_failures_report_the_limit_and_every_cause() {
    for (quota_first, ids) in [
        (true, ["mix-glm-a", "mix-other-a"]),
        (false, ["mix-glm-b", "mix-other-b"]),
    ] {
        let quota: Arc<dyn LlmProvider> = Arc::new(TypedFailingProvider {
            id: ids[0],
            failure: quota_failure("zai-code", 5),
        });
        let broken: Arc<dyn LlmProvider> = Arc::new(FailingProvider {
            id: ids[1],
            error_msg: "503 service unavailable",
        });
        let chain = ProviderChain::new(if quota_first {
            vec![quota, broken]
        } else {
            vec![broken, quota]
        });
        let error = chain.complete(&[], &[]).await.unwrap_err();
        let events: Vec<StreamEvent> = chain.stream(vec![]).collect().await;
        let Some(StreamEvent::Failure(streamed)) = events.last() else {
            panic!("expected a typed failure, got {events:?}");
        };
        for failure in [ProviderFailure::find(&error).unwrap(), streamed] {
            assert_eq!(failure.provider, "zai-code");
            assert!(failure.error.is_temporary_limit());
            assert_eq!(failure.chain.len(), 2);
            assert!(failure.chain.contains(&Refusal {
                provider: "failing".into(),
                account: None,
                error: ProviderError::Server { status: 503 },
            }));
        }
    }
}

#[tokio::test]
async fn without_a_limit_a_transient_error_decides() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "nolimit-auth",
            error_msg: "401 unauthorized",
        }),
        Arc::new(FailingProvider {
            id: "nolimit-timeout",
            error_msg: "provider transport error (timeout=true, connect=false)",
        }),
    ]);
    let error = chain.complete(&[], &[]).await.unwrap_err();
    let failure = ProviderFailure::find(&error).unwrap();
    assert_eq!(failure.error, ProviderError::Network);
    assert_eq!(failure.chain[0].error, ProviderError::Auth);
}

/// The request itself is at fault: no other provider or wait fixes it, so it
/// is reported as it is even after a quota refusal.
#[tokio::test]
async fn a_request_error_wins_over_a_quota_in_any_order() {
    for (ids, request_error) in [
        (["req-a", "quota-a"], ProviderError::InvalidRequest),
        (["req-b", "quota-b"], ProviderError::ContextWindowExceeded {
            limit: None,
        }),
    ] {
        let request = || -> Arc<dyn LlmProvider> {
            Arc::new(TypedFailingProvider {
                id: ids[0],
                failure: ProviderFailure::new(request_error.clone(), "openai", "bad"),
            })
        };
        let quota = || -> Arc<dyn LlmProvider> {
            Arc::new(TypedFailingProvider {
                id: ids[1],
                failure: quota_failure("zai-code", 2),
            })
        };
        for providers in [vec![request(), quota()], vec![quota(), request()]] {
            let error = ProviderChain::new(providers)
                .complete(&[], &[])
                .await
                .unwrap_err();
            assert_eq!(ProviderFailure::find(&error).unwrap().error, request_error);
        }
    }
}

/// A provider skipped by its breaker is still one of the causes.
#[tokio::test]
async fn a_tripped_provider_stays_among_the_causes() {
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "trip-rate",
            failure: ProviderFailure::new(
                ProviderError::RateLimited {
                    retry_after: None,
                    scope: LimitScope::Requests,
                },
                "kimi-code",
                "slow down",
            ),
        }),
        Arc::new(FailingProvider {
            id: "trip-server",
            error_msg: "502 bad gateway",
        }),
    ]);
    for _ in 0..5 {
        let error = chain.complete(&[], &[]).await.unwrap_err();
        assert_eq!(ProviderFailure::find(&error).unwrap().chain.len(), 2);
    }
}

#[test]
fn untyped_errors_get_a_cause_from_their_text() {
    for (text, expected) in [
        ("429 too many requests", ProviderError::RateLimited {
            retry_after: None,
            scope: LimitScope::Unknown,
        }),
        ("403 forbidden", ProviderError::Auth),
        ("credit balance is too low", ProviderError::Billing),
        ("usage limit reached", ProviderError::QuotaExhausted {
            resets_at: None,
            window: QuotaWindow::Unknown,
        }),
        ("overloaded", ProviderError::Server { status: 0 }),
        ("connection reset by peer", ProviderError::Network),
        ("boom", ProviderError::Other),
    ] {
        assert_eq!(
            typed_failure(&EmptyStreamProvider, &anyhow::anyhow!(text)).error,
            expected,
            "{text}"
        );
    }
}

#[test]
fn classify_prefers_typed_failure_over_message() {
    let failure = ProviderFailure::new(ProviderError::Auth, "p", "429 rate limit wording");
    assert_eq!(
        classify_error(&anyhow::Error::new(failure)),
        ProviderErrorKind::AuthError
    );
    let context = ProviderFailure::new(
        ProviderError::ContextWindowExceeded { limit: None },
        "p",
        "boom",
    );
    assert!(!classify_error(&anyhow::Error::new(context)).should_failover());
}

struct EmptyStreamProvider;

#[async_trait]
impl LlmProvider for EmptyStreamProvider {
    fn name(&self) -> &str {
        "empty"
    }

    fn id(&self) -> &str {
        "empty"
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        anyhow::bail!("not used")
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::empty())
    }
}

#[tokio::test]
async fn primary_succeeds_no_failover() {
    let chain = ProviderChain::new(vec![
        Arc::new(SuccessProvider { id: "primary" }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let resp = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(resp.text.as_deref(), Some("ok"));
    assert_eq!(chain.id(), "primary");
}

#[tokio::test]
async fn failover_on_rate_limit() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "429 rate limit exceeded",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let resp = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(resp.text.as_deref(), Some("ok"));
}

#[tokio::test]
async fn non_streaming_attempts_report_fallback_identity() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "429 rate limit exceeded",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);
    let mut attempts = Vec::new();

    let response = chain
        .complete_with_options_tracked(&[], &[], &AgentToolControls::default(), &mut |attempt| {
            attempts.push(attempt)
        })
        .await
        .unwrap();

    assert_eq!(response.text.as_deref(), Some("ok"));
    assert_eq!(attempts, vec![
        ProviderAttemptEvent::Started(ProviderIdentity::new("failing", "primary")),
        ProviderAttemptEvent::Failed {
            identity: ProviderIdentity::new("failing", "primary"),
            error: "429 rate limit exceeded".into(),
        },
        ProviderAttemptEvent::Started(ProviderIdentity::new("success", "fallback")),
    ]);
}

#[tokio::test]
async fn failover_on_server_error() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "500 internal server error",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let resp = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(resp.text.as_deref(), Some("ok"));
}

#[tokio::test]
async fn failover_on_auth_error() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "401 unauthorized: invalid api key",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let resp = chain.complete(&[], &[]).await.unwrap();
    assert_eq!(resp.text.as_deref(), Some("ok"));
}

#[tokio::test]
async fn no_failover_on_context_window() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "context_length_exceeded: too many tokens",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let err = chain.complete(&[], &[]).await.unwrap_err();
    assert!(err.to_string().contains("context_length_exceeded"));
}

#[tokio::test]
async fn no_failover_on_invalid_request() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "400 bad request: invalid_request",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let err = chain.complete(&[], &[]).await.unwrap_err();
    assert!(err.to_string().contains("bad request"));
}

#[tokio::test]
async fn all_providers_fail() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "a",
            error_msg: "429 rate limit",
        }),
        Arc::new(FailingProvider {
            id: "b",
            error_msg: "503 service unavailable",
        }),
    ]);

    let err = chain.complete(&[], &[]).await.unwrap_err();
    assert!(
        err.to_string()
            .contains("all providers in failover chain failed")
    );
}

#[tokio::test]
async fn circuit_breaker_trips_after_three_failures() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "flaky",
            error_msg: "500 internal server error",
        }),
        Arc::new(SuccessProvider { id: "backup" }),
    ]);

    // Fail 3 times to trip the circuit breaker on the first provider.
    for _ in 0..3 {
        let _ = chain.complete(&[], &[]).await;
    }

    // After tripping, the flaky provider should be skipped.
    assert!(chain.chain[0].state.is_tripped());
}

#[tokio::test]
async fn stream_uses_first_non_tripped() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "tripped",
            error_msg: "500 error",
        }),
        Arc::new(SuccessProvider { id: "backup" }),
    ]);

    // Trip the first provider through stream failures.
    for _ in 0..3 {
        chain.stream(vec![]).collect::<Vec<_>>().await;
    }
    assert!(chain.chain[0].state.is_tripped());

    // Stream should use backup.
    let mut stream =
        chain.stream_with_tools_and_options_tracked(vec![], vec![], AgentToolControls::default());
    let event = stream.next().await.unwrap();
    assert!(matches!(
        event,
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(identity))
            if identity == ProviderIdentity::new("success", "backup")
    ));
    assert!(matches!(
        stream.next().await,
        Some(TrackedStreamEvent::Event(StreamEvent::Done(_)))
    ));
}

#[tokio::test]
async fn stream_error_fails_over_and_records_attempts() {
    let chain = ProviderChain::new(vec![
        Arc::new(FailingProvider {
            id: "primary",
            error_msg: "503 service unavailable",
        }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let events = chain
        .stream_with_tools_and_options_tracked(vec![], vec![], AgentToolControls::default())
        .collect::<Vec<_>>()
        .await;

    assert!(matches!(
        &events[0],
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(identity))
            if identity == &ProviderIdentity::new("failing", "primary")
    ));
    assert!(matches!(
        &events[1],
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed { identity, error })
            if identity == &ProviderIdentity::new("failing", "primary")
                && error == "503 service unavailable"
    ));
    assert!(matches!(
        &events[2],
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::FailedOver(notice))
            if notice.refused == ProviderIdentity::new("failing", "primary")
                && notice.cause.is_none()
                && notice.next == Some(ProviderIdentity::new("success", "fallback"))
                && (notice.attempt, notice.total) == (1, 2)
    ));
    assert!(matches!(
        &events[3],
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(identity))
            if identity == &ProviderIdentity::new("success", "fallback")
    ));
    assert!(matches!(
        events[4],
        TrackedStreamEvent::Event(StreamEvent::Done(_))
    ));
    assert_eq!(
        chain.chain[0]
            .state
            .consecutive_failures
            .load(Ordering::SeqCst),
        1
    );
    assert_eq!(
        chain.chain[1]
            .state
            .consecutive_failures
            .load(Ordering::SeqCst),
        0
    );
}

/// The production chain: two plans out of quota, then one that answers.
/// Each refusal names its cause, its place in the chain and what comes next.
#[tokio::test]
async fn stream_failover_notices_count_refusals_and_name_the_next_provider() {
    let rate_limited = ProviderFailure::new(
        ProviderError::RateLimited {
            retry_after: Some(Duration::from_secs(30)),
            scope: LimitScope::Requests,
        },
        "kimi-code",
        "slow down",
    );
    let chain = ProviderChain::new(vec![
        Arc::new(TypedFailingProvider {
            id: "notice-quota",
            failure: quota_failure("zai-code", 2),
        }),
        Arc::new(TypedFailingProvider {
            id: "notice-rate",
            failure: rate_limited,
        }),
        Arc::new(SuccessProvider { id: "notice-ok" }),
    ]);

    let notices: Vec<FailoverNotice> = chain
        .stream_with_tools_and_options_tracked(vec![], vec![], AgentToolControls::default())
        .filter_map(|event| match event {
            TrackedStreamEvent::Attempt(ProviderAttemptEvent::FailedOver(notice)) => Some(notice),
            _ => None,
        })
        .collect()
        .await;

    assert_eq!(notices.len(), 2);
    assert!(matches!(
        notices[0].cause,
        Some(ProviderError::QuotaExhausted {
            resets_at: Some(_),
            ..
        })
    ));
    assert_eq!((notices[0].attempt, notices[0].total), (1, 3));
    assert_eq!(
        notices[0].next,
        Some(ProviderIdentity::new("typed", "notice-rate"))
    );
    assert!(matches!(
        notices[1].cause,
        Some(ProviderError::RateLimited { .. })
    ));
    assert_eq!((notices[1].attempt, notices[1].total), (2, 3));
    assert_eq!(
        notices[1].next,
        Some(ProviderIdentity::new("success", "notice-ok"))
    );
}

#[tokio::test]
async fn empty_stream_fails_over_instead_of_reporting_success() {
    let chain = ProviderChain::new(vec![
        Arc::new(EmptyStreamProvider),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]);

    let events = chain
        .stream_with_tools_and_options_tracked(vec![], vec![], AgentToolControls::default())
        .collect::<Vec<_>>()
        .await;

    assert!(events.iter().any(|event| matches!(
        event,
        TrackedStreamEvent::Attempt(ProviderAttemptEvent::Failed { identity, error })
            if identity == &ProviderIdentity::new("empty", "empty")
                && error.contains("without a terminal event")
    )));
    assert!(matches!(
        events.last(),
        Some(TrackedStreamEvent::Event(StreamEvent::Done(_)))
    ));
}

#[tokio::test]
async fn all_tripped_streaming_chain_still_probes_primary() {
    let chain = ProviderChain::single(Arc::new(SuccessProvider { id: "primary" }));
    for _ in 0..3 {
        chain.chain[0].state.record_failure(&quota_failure("p", 1));
    }
    assert!(chain.chain[0].state.is_tripped());

    let events = chain
        .stream_with_tools_and_options_tracked(vec![], vec![], AgentToolControls::default())
        .collect::<Vec<_>>()
        .await;

    assert!(matches!(
        events.first(),
        Some(TrackedStreamEvent::Attempt(ProviderAttemptEvent::Started(identity)))
            if identity == &ProviderIdentity::new("success", "primary")
    ));
    assert!(matches!(
        events.last(),
        Some(TrackedStreamEvent::Event(StreamEvent::Done(_)))
    ));
}

#[tokio::test]
async fn all_tripped_non_streaming_chain_still_probes_primary() {
    let chain = ProviderChain::single(Arc::new(SuccessProvider { id: "primary" }));
    for _ in 0..3 {
        chain.chain[0].state.record_failure(&quota_failure("p", 1));
    }
    assert!(chain.chain[0].state.is_tripped());

    let response = chain.complete(&[], &[]).await.unwrap();

    assert_eq!(response.text.as_deref(), Some("ok"));
}

#[test]
fn classify_rate_limit() {
    let err = anyhow::anyhow!("429 Too Many Requests: rate limit exceeded");
    assert_eq!(classify_error(&err), ProviderErrorKind::RateLimit);
}

#[test]
fn classify_auth() {
    let err = anyhow::anyhow!("401 Unauthorized");
    assert_eq!(classify_error(&err), ProviderErrorKind::AuthError);
}

#[test]
fn classify_server() {
    let err = anyhow::anyhow!("502 Bad Gateway");
    assert_eq!(classify_error(&err), ProviderErrorKind::ServerError);
}

#[test]
fn classify_context_window() {
    let err = anyhow::anyhow!("context_length_exceeded: maximum context length is 200000");
    assert_eq!(classify_error(&err), ProviderErrorKind::ContextWindow);
    // Z.AI / OpenAI-compat finish_reason
    let err = anyhow::anyhow!("model_context_window_exceeded");
    assert_eq!(classify_error(&err), ProviderErrorKind::ContextWindow);
    // Generic underscore variant
    let err = anyhow::anyhow!("context_window_exceeded");
    assert_eq!(classify_error(&err), ProviderErrorKind::ContextWindow);
    // Provider input-too-long
    let err = anyhow::anyhow!("input_too_long: your prompt exceeds the limit");
    assert_eq!(classify_error(&err), ProviderErrorKind::ContextWindow);
    // Space variant
    let err = anyhow::anyhow!("input too long");
    assert_eq!(classify_error(&err), ProviderErrorKind::ContextWindow);
}

#[test]
fn classify_billing() {
    let err = anyhow::anyhow!("insufficient_quota: billing limit reached");
    assert_eq!(classify_error(&err), ProviderErrorKind::BillingExhausted);
}

#[test]
fn classify_invalid_request() {
    let err = anyhow::anyhow!("400 Bad Request: invalid JSON");
    assert_eq!(classify_error(&err), ProviderErrorKind::InvalidRequest);
}

#[test]
fn classify_unknown() {
    let err = anyhow::anyhow!("connection reset by peer");
    assert_eq!(classify_error(&err), ProviderErrorKind::Unknown);
}

#[test]
fn should_failover_mapping() {
    assert!(ProviderErrorKind::RateLimit.should_failover());
    assert!(ProviderErrorKind::AuthError.should_failover());
    assert!(ProviderErrorKind::ServerError.should_failover());
    assert!(ProviderErrorKind::BillingExhausted.should_failover());
    assert!(ProviderErrorKind::Unknown.should_failover());
    assert!(!ProviderErrorKind::ContextWindow.should_failover());
    assert!(!ProviderErrorKind::InvalidRequest.should_failover());
}

#[test]
fn single_provider_chain() {
    let chain = ProviderChain::single(Arc::new(SuccessProvider { id: "only" }));
    assert_eq!(chain.id(), "only");
    assert_eq!(chain.chain.len(), 1);
}

// ── Regression: stream_with_tools must forward tools to the provider ──

/// A mock provider that records whether stream_with_tools received tools.
struct ToolTrackingProvider {
    received_tools: Mutex<Option<Vec<serde_json::Value>>>,
}

impl ToolTrackingProvider {
    fn new() -> Self {
        Self {
            received_tools: Mutex::new(None),
        }
    }

    fn received_tools_count(&self) -> usize {
        self.received_tools
            .lock()
            .unwrap()
            .as_ref()
            .map_or(0, |t| t.len())
    }
}

#[async_trait]
impl LlmProvider for ToolTrackingProvider {
    fn name(&self) -> &str {
        "tool-tracker"
    }

    fn id(&self) -> &str {
        "tool-tracker"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Ok(CompletionResponse {
            reasoning: None,
            text: Some("ok".into()),
            tool_calls: vec![],
            usage: Usage {
                input_tokens: 1,
                output_tokens: 1,
                ..Default::default()
            },
        })
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Done(Usage {
            input_tokens: 1,
            output_tokens: 1,
            ..Default::default()
        })))
    }

    fn stream_with_tools(
        &self,
        _messages: Vec<ChatMessage>,
        tools: Vec<serde_json::Value>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        *self.received_tools.lock().unwrap() = Some(tools);
        Box::pin(tokio_stream::once(StreamEvent::Done(Usage {
            input_tokens: 1,
            output_tokens: 1,
            ..Default::default()
        })))
    }
}

#[tokio::test]
async fn chain_stream_with_tools_forwards_tools() {
    // Regression test: before the fix, ProviderChain::stream_with_tools()
    // used the default trait impl which dropped tools and called stream().
    let tracker = Arc::new(ToolTrackingProvider::new());
    let chain = ProviderChain::single(tracker.clone());

    let tools = vec![serde_json::json!({
        "name": "test_tool",
        "description": "A test",
        "parameters": {"type": "object"}
    })];

    let mut stream = chain.stream_with_tools(vec![], tools);
    while stream.next().await.is_some() {}

    assert_eq!(
        tracker.received_tools_count(),
        1,
        "ProviderChain must forward tools to the underlying provider's stream_with_tools()"
    );
}

#[tokio::test]
async fn chain_stream_with_tools_forwards_empty_tools() {
    let tracker = Arc::new(ToolTrackingProvider::new());
    let chain = ProviderChain::single(tracker.clone());

    let mut stream = chain.stream_with_tools(vec![], vec![]);
    while stream.next().await.is_some() {}

    assert_eq!(tracker.received_tools_count(), 0);
}

/// Answers "fast" once forked with fast mode, "ok" before.
struct FastCapableProvider {
    fast: bool,
}

#[async_trait]
impl LlmProvider for FastCapableProvider {
    fn name(&self) -> &str {
        "fast-capable"
    }

    fn id(&self) -> &str {
        "fast-capable"
    }

    fn supports_fast_mode(&self) -> bool {
        true
    }

    fn with_fast_mode(self: Arc<Self>) -> Option<Arc<dyn LlmProvider>> {
        Some(Arc::new(Self { fast: true }))
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Ok(CompletionResponse {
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
        })
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Done(Usage::default())))
    }
}

#[tokio::test]
async fn fast_mode_reaches_chain_members_that_offer_it() {
    let plain: Arc<dyn LlmProvider> =
        Arc::new(ProviderChain::new(vec![Arc::new(SuccessProvider {
            id: "plain",
        })]));
    assert!(!plain.supports_fast_mode());
    assert!(plain.with_fast_mode().is_none());

    let chain: Arc<dyn LlmProvider> = Arc::new(ProviderChain::new(vec![
        Arc::new(FastCapableProvider { fast: false }),
        Arc::new(SuccessProvider { id: "fallback" }),
    ]));
    assert!(chain.supports_fast_mode());
    let fast = chain.with_fast_mode().unwrap();
    let reply = fast
        .complete(&[ChatMessage::user("hi")], &[])
        .await
        .unwrap();
    assert_eq!(reply.text.as_deref(), Some("fast"));
}
