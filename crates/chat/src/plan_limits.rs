//! The last plan quota or rate limit each provider reported, with its reset
//! time, for `/usage`. Kept in memory until the reset passes.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use {
    antre_agents::provider_error::{ProviderError, ProviderFailure, QuotaWindow},
    serde::Serialize,
    time::OffsetDateTime,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LimitKind {
    /// A subscription or account quota is used up.
    Quota,
    /// Short-term throttling.
    RateLimit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanLimit {
    pub provider: String,
    pub kind: LimitKind,
    /// `5h`, `daily`, `weekly`, `monthly`, or `null` when unknown.
    pub window: Option<&'static str>,
    /// Unix milliseconds when the limit lifts, when the provider said.
    pub resets_at_ms: Option<i64>,
    /// Unix milliseconds when it was reported.
    pub reported_at_ms: i64,
    pub message: String,
}

pub(crate) fn window_name(window: QuotaWindow) -> Option<&'static str> {
    match window {
        QuotaWindow::Rolling5h => Some("5h"),
        QuotaWindow::Daily => Some("daily"),
        QuotaWindow::Weekly => Some("weekly"),
        QuotaWindow::Monthly => Some("monthly"),
        QuotaWindow::Unknown => None,
    }
}

fn millis(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

fn limits() -> &'static Mutex<HashMap<String, PlanLimit>> {
    static LIMITS: OnceLock<Mutex<HashMap<String, PlanLimit>>> = OnceLock::new();
    LIMITS.get_or_init(Mutex::default)
}

/// The limit `failure` reports, if it is one.
#[must_use]
pub(crate) fn from_failure(failure: &ProviderFailure, now: OffsetDateTime) -> Option<PlanLimit> {
    let (kind, window, resets_at) = match &failure.error {
        ProviderError::QuotaExhausted { resets_at, window } => {
            (LimitKind::Quota, window_name(*window), *resets_at)
        },
        ProviderError::RateLimited { retry_after, .. } => (
            LimitKind::RateLimit,
            None,
            retry_after.and_then(|after| {
                time::Duration::try_from(after)
                    .ok()
                    .map(|after| now + after)
            }),
        ),
        _ => return None,
    };
    Some(PlanLimit {
        provider: failure.provider.clone(),
        kind,
        window,
        resets_at_ms: resets_at.map(millis),
        reported_at_ms: millis(now),
        message: failure.message.clone(),
    })
}

/// Remember the limit `failure` reports, replacing the provider's previous one.
pub(crate) fn record(failure: &ProviderFailure) {
    let Some(limit) = from_failure(failure, OffsetDateTime::now_utc()) else {
        return;
    };
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(limit.provider.clone(), limit);
}

/// Limits still in force: those whose reset has not passed. A limit with no
/// known reset is kept for a day after it was reported.
#[must_use]
pub fn current() -> Vec<PlanLimit> {
    current_at(OffsetDateTime::now_utc())
}

fn current_at(now: OffsetDateTime) -> Vec<PlanLimit> {
    let now_ms = millis(now);
    let day_ms = millis(OffsetDateTime::UNIX_EPOCH + time::Duration::DAY);
    let mut guard = limits().lock().unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, limit| match limit.resets_at_ms {
        Some(reset) => reset > now_ms,
        None => now_ms - limit.reported_at_ms < day_ms,
    });
    let mut current: Vec<PlanLimit> = guard.values().cloned().collect();
    current.sort_by(|left, right| left.provider.cmp(&right.provider));
    current
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {super::*, std::time::Duration, time::macros::datetime};

    fn failure(error: ProviderError, provider: &str) -> ProviderFailure {
        ProviderFailure::new(error, provider, "limit reached")
    }

    #[test]
    fn quota_and_rate_limits_carry_their_reset() {
        let now = datetime!(2026-12-01 10:00 UTC);
        let quota = from_failure(
            &failure(
                ProviderError::QuotaExhausted {
                    resets_at: Some(datetime!(2026-12-01 15:00 UTC)),
                    window: QuotaWindow::Rolling5h,
                },
                "anthropic",
            ),
            now,
        )
        .unwrap();
        assert_eq!(quota.kind, LimitKind::Quota);
        assert_eq!(quota.window, Some("5h"));
        assert_eq!(
            quota.resets_at_ms,
            Some(millis(datetime!(2026-12-01 15:00 UTC)))
        );

        let rate = from_failure(
            &failure(
                ProviderError::RateLimited {
                    retry_after: Some(Duration::from_secs(30)),
                    scope: antre_agents::provider_error::LimitScope::Requests,
                },
                "openai",
            ),
            now,
        )
        .unwrap();
        assert_eq!(rate.kind, LimitKind::RateLimit);
        assert_eq!(rate.resets_at_ms, Some(millis(now) + 30_000));

        assert!(from_failure(&failure(ProviderError::Auth, "x"), now).is_none());
    }

    #[test]
    fn passed_resets_drop_out() {
        let failure = failure(
            ProviderError::QuotaExhausted {
                resets_at: Some(datetime!(2030-01-01 00:00 UTC)),
                window: QuotaWindow::Weekly,
            },
            "plan-limits-test",
        );
        record(&failure);
        let mine = |limits: Vec<PlanLimit>| {
            limits
                .into_iter()
                .filter(|limit| limit.provider == "plan-limits-test")
                .count()
        };
        assert_eq!(mine(current_at(datetime!(2029-12-31 00:00 UTC))), 1);
        assert_eq!(mine(current_at(datetime!(2030-01-02 00:00 UTC))), 0);
    }
}
