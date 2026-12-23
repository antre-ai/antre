//! The last plan quota or rate limit each provider account reported, with its
//! reset time, for `/usage`. Kept in memory until the reset passes.

use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, OnceLock},
};

use {
    antre_agents::{
        model::{AccountRef, FailoverNotice},
        provider_accounts::account_limits,
        provider_error::{ProviderError, ProviderFailure, QuotaWindow},
    },
    antre_common::account_limit::AccountLimitKind,
    antre_providers::ProviderRegistry,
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
    /// The account limited, when the provider has stored ones.
    pub account_id: Option<String>,
    pub account_label: Option<String>,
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

/// A provider and the id of its account.
type LimitKey = (String, Option<String>);

fn limits() -> &'static Mutex<HashMap<LimitKey, PlanLimit>> {
    static LIMITS: OnceLock<Mutex<HashMap<LimitKey, PlanLimit>>> = OnceLock::new();
    LIMITS.get_or_init(Mutex::default)
}

/// The limit `error` reports, if it is one.
fn from_error(
    error: &ProviderError,
    provider: &str,
    account: Option<&AccountRef>,
    message: &str,
    now: OffsetDateTime,
) -> Option<PlanLimit> {
    let (kind, window, resets_at) = match error {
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
        provider: provider.to_string(),
        account_id: account.map(|account| account.id.clone()),
        account_label: account.map(|account| account.label.clone()),
        kind,
        window,
        resets_at_ms: resets_at.map(millis),
        reported_at_ms: millis(now),
        message: message.to_string(),
    })
}

fn insert(limits: &mut HashMap<LimitKey, PlanLimit>, limit: PlanLimit) {
    let key = (limit.provider.clone(), limit.account_id.clone());
    limits.insert(key, limit);
}

/// Remember the limits behind `failure`, each replacing the previous one of
/// the same account.
pub(crate) fn record(failure: &ProviderFailure) {
    let now = OffsetDateTime::now_utc();
    let mut limits = limits().lock().unwrap_or_else(|e| e.into_inner());
    for refusal in failure.refusals() {
        // The message is the decisive refusal's.
        let decisive = refusal.provider == failure.provider && refusal.account == failure.account;
        let message = if decisive {
            failure.message.as_str()
        } else {
            ""
        };
        if let Some(limit) = from_error(
            &refusal.error,
            &refusal.provider,
            refusal.account.as_ref(),
            message,
            now,
        ) {
            insert(&mut limits, limit);
        }
    }
}

/// Remember the limit of a provider the failover chain moved on from.
pub(crate) fn record_refusal(notice: &FailoverNotice) {
    let refused = &notice.refused;
    let limit = notice.cause.as_ref().and_then(|cause| {
        from_error(
            cause,
            &refused.provider,
            refused.account.as_ref(),
            &notice.message,
            OffsetDateTime::now_utc(),
        )
    });
    if let Some(limit) = limit {
        insert(
            &mut limits().lock().unwrap_or_else(|e| e.into_inner()),
            limit,
        );
    }
}

/// Forget what an account reported: the person asked to try it again.
pub fn forget_account(account_id: &str) {
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|(_, account), _| account.as_deref() != Some(account_id));
}

/// Limits still in force: those whose reset has not passed. A limit with no
/// known reset is kept for a day after it was reported.
#[must_use]
pub fn current() -> Vec<PlanLimit> {
    current_at(OffsetDateTime::now_utc())
}

/// [`current`], with the limits the accounts of `registry` had before a
/// restart.
#[must_use]
pub fn current_with_accounts(registry: &ProviderRegistry) -> Vec<PlanLimit> {
    let mut limits = current();
    let known: HashSet<String> = limits
        .iter()
        .filter_map(|limit| limit.account_id.clone())
        .collect();
    for limit in account_limits() {
        let Some((kind, window)) = plan_kind(limit.kind) else {
            continue;
        };
        if known.contains(&limit.account_id) {
            continue;
        }
        let Some((provider, account)) = registry.account_by_id(&limit.account_id) else {
            continue;
        };
        limits.push(PlanLimit {
            provider,
            account_id: Some(account.id),
            account_label: Some(account.label),
            kind,
            window,
            resets_at_ms: limit.reset_known.then(|| millis(limit.until)),
            reported_at_ms: millis(limit.reported_at),
            message: limit.message,
        });
    }
    sort(&mut limits);
    limits
}

/// The plan limit a held-back account has; `None` when it is refused for
/// another reason.
fn plan_kind(kind: AccountLimitKind) -> Option<(LimitKind, Option<&'static str>)> {
    let window = match kind {
        AccountLimitKind::RateLimit => return Some((LimitKind::RateLimit, None)),
        AccountLimitKind::Quota5h => QuotaWindow::Rolling5h,
        AccountLimitKind::QuotaDaily => QuotaWindow::Daily,
        AccountLimitKind::QuotaWeekly => QuotaWindow::Weekly,
        AccountLimitKind::QuotaMonthly => QuotaWindow::Monthly,
        AccountLimitKind::QuotaUnknown => QuotaWindow::Unknown,
        AccountLimitKind::Auth | AccountLimitKind::Billing => return None,
    };
    Some((LimitKind::Quota, window_name(window)))
}

fn sort(limits: &mut [PlanLimit]) {
    limits.sort_by(|left, right| {
        (&left.provider, &left.account_label).cmp(&(&right.provider, &right.account_label))
    });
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
    sort(&mut current);
    current
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {
        super::*, antre_agents::provider_error::Refusal, std::time::Duration,
        time::macros::datetime,
    };

    fn from_failure(failure: &ProviderFailure, now: OffsetDateTime) -> Option<PlanLimit> {
        from_error(
            &failure.error,
            &failure.provider,
            None,
            &failure.message,
            now,
        )
    }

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

    #[test]
    fn each_account_of_a_provider_has_its_own_limit() {
        let refusal = |slug: &str, window| Refusal {
            provider: "plan-accounts-test".into(),
            account: Some(AccountRef {
                id: format!("acc_{slug}"),
                slug: slug.into(),
                label: slug.to_uppercase(),
            }),
            error: ProviderError::QuotaExhausted {
                resets_at: Some(datetime!(2030-01-01 00:00 UTC)),
                window,
            },
        };
        record(&ProviderFailure::from_refusals(
            vec![
                refusal("work", QuotaWindow::Weekly),
                refusal("home", QuotaWindow::Daily),
            ],
            "limit reached",
        ));
        let limits: Vec<PlanLimit> = current_at(datetime!(2029-12-31 00:00 UTC))
            .into_iter()
            .filter(|limit| limit.provider == "plan-accounts-test")
            .collect();
        let labels: Vec<_> = limits
            .iter()
            .map(|limit| (limit.account_label.as_deref(), limit.window))
            .collect();
        assert_eq!(labels, vec![
            (Some("HOME"), Some("daily")),
            (Some("WORK"), Some("weekly"))
        ]);
        let json = serde_json::to_value(&limits[1]).unwrap();
        assert_eq!(json["accountId"], "acc_work");
        assert_eq!(json["accountLabel"], "WORK");
    }
}
