//! Status notices the chat shows during a run: a provider that refused and
//! the chain moving on, and the loop detector stepping in.

use {
    antre_agents::{model::FailoverNotice, provider_error::ProviderError},
    serde_json::{Value, json},
};

use crate::chat_error::parse_chat_error;

/// Provider messages can be whole HTML pages.
const DETAIL_CHARS: usize = 300;

/// Why the provider refused, as the web chat labels it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Refusal {
    QuotaExhausted,
    RateLimited,
    Billing,
    Auth,
    Unavailable,
    Error,
}

impl Refusal {
    fn as_str(self) -> &'static str {
        match self {
            Self::QuotaExhausted => "quota_exhausted",
            Self::RateLimited => "rate_limited",
            Self::Billing => "billing",
            Self::Auth => "auth",
            Self::Unavailable => "unavailable",
            Self::Error => "error",
        }
    }
}

/// The refusal and, when known, when the provider takes requests again
/// (`resetsAt` in Unix milliseconds) or how long to wait (`retryAfterMs`).
fn refusal(notice: &FailoverNotice) -> (Refusal, Option<i64>, Option<u64>) {
    match &notice.cause {
        Some(ProviderError::QuotaExhausted { resets_at, .. }) => (
            Refusal::QuotaExhausted,
            resets_at.and_then(|at| i64::try_from(at.unix_timestamp_nanos() / 1_000_000).ok()),
            None,
        ),
        Some(ProviderError::RateLimited { retry_after, .. }) => (
            Refusal::RateLimited,
            None,
            retry_after.and_then(|delay| u64::try_from(delay.as_millis()).ok()),
        ),
        Some(ProviderError::Billing) => (Refusal::Billing, None, None),
        Some(ProviderError::Auth) => (Refusal::Auth, None, None),
        Some(ProviderError::Server { .. } | ProviderError::Network) => {
            (Refusal::Unavailable, None, None)
        },
        Some(_) => (Refusal::Error, None, None),
        None => {
            let parsed = parse_chat_error(&notice.message, Some(&notice.refused.provider));
            let kind = match parsed["type"].as_str() {
                Some("usage_limit_reached") => Refusal::QuotaExhausted,
                Some("rate_limit_exceeded") => Refusal::RateLimited,
                Some("billing_exhausted") => Refusal::Billing,
                _ => Refusal::Error,
            };
            (
                kind,
                parsed["resetsAt"].as_i64(),
                parsed["retryAfterMs"].as_u64(),
            )
        },
    }
}

fn detail(message: &str) -> String {
    let mut detail: String = message.chars().take(DETAIL_CHARS).collect();
    if message.chars().count() > DETAIL_CHARS {
        detail.push('…');
    }
    detail
}

/// The `chat` event for a provider that refused the request.
pub(super) fn failover_payload(
    run_id: &str,
    session_key: &str,
    notice: &FailoverNotice,
    seq: Option<u64>,
) -> Value {
    let (reason, resets_at, retry_after_ms) = refusal(notice);
    json!({
        "runId": run_id,
        "sessionKey": session_key,
        "state": "provider_failover",
        "provider": notice.refused.provider,
        "model": notice.refused.model,
        "reason": reason.as_str(),
        "resetsAt": resets_at,
        "retryAfterMs": retry_after_ms,
        "detail": detail(&notice.message),
        "next": notice.next.as_ref().map(|next| json!({
            "provider": next.provider,
            "model": next.model,
        })),
        "attempt": notice.attempt,
        "total": notice.total,
        "seq": seq,
    })
}

/// The `chat` notice for the loop detector stepping in.
pub(super) fn loop_notice_payload(
    run_id: &str,
    session_key: &str,
    stage: u8,
    tool_name: &str,
    seq: Option<u64>,
) -> Value {
    json!({
        "runId": run_id,
        "sessionKey": session_key,
        "state": "notice",
        "title": "Loop detected",
        "message": format!(
            "Detected repeated failed calls to `{tool_name}`. \
             Intervening (stage {stage}) to break the loop."
        ),
        "loopInterventionStage": stage,
        "stuckTool": tool_name,
        "seq": seq,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        antre_agents::{
            model::ProviderIdentity,
            provider_error::{LimitScope, QuotaWindow},
        },
        std::time::Duration,
        time::OffsetDateTime,
    };

    fn notice(cause: Option<ProviderError>, message: &str, next: bool) -> FailoverNotice {
        FailoverNotice {
            refused: ProviderIdentity::new("kimi-code", "kimi-code::kimi-k3"),
            cause,
            message: message.into(),
            next: next.then(|| ProviderIdentity::new("custom", "custom::glm-5.3-fast")),
            attempt: 2,
            total: 3,
        }
    }

    #[test]
    fn a_quota_refusal_carries_its_reset_and_the_next_provider() {
        let resets_at = OffsetDateTime::from_unix_timestamp(1_800_000_000).unwrap();
        let payload = failover_payload(
            "run",
            "s",
            &notice(
                Some(ProviderError::QuotaExhausted {
                    resets_at: Some(resets_at),
                    window: QuotaWindow::Monthly,
                }),
                "monthly usage limit",
                true,
            ),
            Some(4),
        );
        assert_eq!(payload["state"], "provider_failover");
        assert_eq!(payload["reason"], "quota_exhausted");
        assert_eq!(payload["resetsAt"], 1_800_000_000_000_i64);
        assert_eq!(payload["provider"], "kimi-code");
        assert_eq!(payload["next"]["model"], "custom::glm-5.3-fast");
        assert_eq!(payload["attempt"], 2);
        assert_eq!(payload["total"], 3);
        assert_eq!(payload["seq"], 4);
    }

    #[test]
    fn a_rate_limit_carries_its_wait() {
        let payload = failover_payload(
            "run",
            "s",
            &notice(
                Some(ProviderError::RateLimited {
                    retry_after: Some(Duration::from_secs(30)),
                    scope: LimitScope::Requests,
                }),
                "slow down",
                false,
            ),
            None,
        );
        assert_eq!(payload["reason"], "rate_limited");
        assert_eq!(payload["retryAfterMs"], 30_000);
        assert!(payload["next"].is_null());
    }

    #[test]
    fn typed_causes_map_to_their_label() {
        for (cause, label) in [
            (ProviderError::Billing, "billing"),
            (ProviderError::Auth, "auth"),
            (ProviderError::Server { status: 503 }, "unavailable"),
            (ProviderError::Network, "unavailable"),
            (ProviderError::Other, "error"),
        ] {
            let payload = failover_payload("run", "s", &notice(Some(cause), "x", true), None);
            assert_eq!(payload["reason"], label);
        }
    }

    #[test]
    fn an_untyped_refusal_is_read_from_its_message() {
        let raw = r#"HTTP 429: {"error":{"type":"rate_limit_exceeded","message":"Rate limit exceeded","retry_after_seconds":9}}"#;
        let payload = failover_payload("run", "s", &notice(None, raw, true), None);
        assert_eq!(payload["reason"], "rate_limited");
        assert_eq!(payload["retryAfterMs"], 9_000);

        let unknown = failover_payload("run", "s", &notice(None, "boom", true), None);
        assert_eq!(unknown["reason"], "error");
    }

    #[test]
    fn long_provider_messages_are_cut() {
        let payload = failover_payload("run", "s", &notice(None, &"x".repeat(1_000), true), None);
        let detail = payload["detail"].as_str().unwrap();
        assert_eq!(detail.chars().count(), DETAIL_CHARS + 1);
        assert!(detail.ends_with('…'));
    }

    #[test]
    fn the_loop_notice_names_the_stuck_tool() {
        let payload = loop_notice_payload("run", "s", 2, "exec", Some(1));
        assert_eq!(payload["state"], "notice");
        assert_eq!(payload["stuckTool"], "exec");
        assert_eq!(payload["loopInterventionStage"], 2);
        assert!(payload["message"].as_str().unwrap().contains("`exec`"));
    }
}
