//! When to send a refused run again.

use {
    antre_agents::provider_error::{
        ProviderError, ProviderFailure, QuotaWindow, UNKNOWN_QUOTA_RECHECK,
    },
    antre_config::schema::QuotaWaitConfig,
    serde::{Deserialize, Serialize},
    time::OffsetDateTime,
};

/// Shorter waits are retried in place by the runner's own backoff.
pub(super) const MIN_PARK: time::Duration = time::Duration::seconds(60);

/// A run trying again without a known reset: since when, and how often.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Probing {
    #[serde(with = "time::serde::timestamp")]
    pub since: OffsetDateTime,
    pub attempts: u32,
}

/// When a parked run is sent again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct NextAttempt {
    pub at: OffsetDateTime,
    /// The reset the provider gave; later than `at` when another provider
    /// may answer sooner.
    pub resets_at: Option<OffsetDateTime>,
    /// Set when `at` is a try rather than the reset: what the next refusal
    /// counts from.
    pub probing: Option<Probing>,
    /// The run already tried again and was refused again.
    pub repeat: bool,
}

/// 1, 2, 4, 8, then 15 minutes.
fn transient_backoff(attempts: u32) -> time::Duration {
    let recheck = time::Duration::try_from(UNKNOWN_QUOTA_RECHECK).unwrap_or(MIN_PARK);
    (MIN_PARK * 2_i32.pow(attempts.min(4))).min(recheck)
}

/// When to try again, if one of the failure's causes is a rate limit or quota
/// and the wait is acceptable. A provider that only had a transient error is
/// tried sooner than a quota resets, less and less often.
#[must_use]
pub(crate) fn plan(
    failure: &ProviderFailure,
    config: &QuotaWaitConfig,
    probing: Option<Probing>,
    now: OffsetDateTime,
) -> Option<NextAttempt> {
    let refusals = failure.refusals();
    if !config.enabled
        || !refusals
            .iter()
            .any(|refusal| refusal.error.is_temporary_limit())
    {
        return None;
    }
    let max_wait = time::Duration::seconds_f64(config.max_wait_hours.max(0.0) * 3600.0);
    let recheck = now + UNKNOWN_QUOTA_RECHECK;
    let attempts = probing.map_or(0, |probing| probing.attempts);
    let mut resets = Vec::new();
    let mut tries = Vec::new();
    let mut long_window_unknown = false;
    for refusal in &refusals {
        let reset = refusal.error.retry_instant(now);
        match (&refusal.error, reset) {
            (_, Some(at)) if at - now >= MIN_PARK => resets.push(at),
            (
                ProviderError::QuotaExhausted {
                    window: QuotaWindow::Weekly | QuotaWindow::Monthly,
                    ..
                },
                None,
            ) => long_window_unknown = true,
            (ProviderError::QuotaExhausted { .. }, None) => tries.push(recheck),
            (error, _) if error.is_transient() || error.is_temporary_limit() => {
                tries.push(now + transient_backoff(attempts));
            },
            _ => {},
        }
    }
    let reset = resets.into_iter().filter(|at| *at - now <= max_wait).min();
    if tries.is_empty() && reset.is_none() && long_window_unknown {
        tries.push(recheck);
    }
    let deadline = probing
        .map_or(now, |probing| probing.since)
        .checked_add(max_wait);
    let attempt = tries
        .into_iter()
        .min()
        .map(|at| deadline.map_or(at, |deadline| at.min(deadline)))
        .filter(|at| *at - now >= MIN_PARK);
    let resets_at = failure
        .error
        .retry_instant(now)
        .filter(|at| *at - now >= MIN_PARK);
    match (attempt, reset) {
        (Some(at), reset) if reset.is_none_or(|reset| at < reset) => Some(NextAttempt {
            at,
            resets_at,
            probing: Some(Probing {
                since: probing.map_or(now, |probing| probing.since),
                attempts: attempts.saturating_add(1),
            }),
            repeat: probing.is_some(),
        }),
        (_, Some(at)) => Some(NextAttempt {
            at,
            resets_at: Some(at),
            probing: None,
            repeat: false,
        }),
        _ => None,
    }
}

/// Whether the caller's own quick retry comes before parking: a throttling
/// short enough, or a failure that says nothing about limits.
#[must_use]
pub(crate) fn retries_in_place(failure: Option<&ProviderFailure>) -> bool {
    let Some(failure) = failure else {
        return true;
    };
    match &failure.error {
        ProviderError::QuotaExhausted { .. } => false,
        ProviderError::RateLimited { retry_after, .. } => {
            retry_after.is_none_or(|delay| delay < MIN_PARK.unsigned_abs())
        },
        _ => true,
    }
}

#[cfg(test)]
pub(super) mod tests {
    use {
        super::*,
        antre_agents::provider_error::{LimitScope, Refusal},
        time::macros::datetime,
    };

    const NOW: OffsetDateTime = datetime!(2026-11-27 12:00 UTC);

    pub(in crate::quota_wait) fn quota(
        resets_at: Option<OffsetDateTime>,
        window: QuotaWindow,
    ) -> ProviderError {
        ProviderError::QuotaExhausted { resets_at, window }
    }

    pub(in crate::quota_wait) fn rate(secs: Option<u64>) -> ProviderError {
        ProviderError::RateLimited {
            retry_after: secs.map(std::time::Duration::from_secs),
            scope: LimitScope::Requests,
        }
    }

    /// A chain failure led by `lead`, the cause that decides.
    pub(in crate::quota_wait) fn chain(
        lead: usize,
        refusals: &[(&str, ProviderError)],
    ) -> ProviderFailure {
        let (provider, error) = &refusals[lead];
        let mut failure = ProviderFailure::new(error.clone(), *provider, "raw {\"json\"}");
        failure.chain = refusals
            .iter()
            .map(|(provider, error)| Refusal {
                provider: (*provider).into(),
                account: None,
                error: error.clone(),
            })
            .collect();
        failure
    }

    fn next(failure: &ProviderFailure, probing: Option<Probing>) -> Option<NextAttempt> {
        plan(failure, &QuotaWaitConfig::default(), probing, NOW)
    }

    fn single(error: ProviderError) -> ProviderFailure {
        ProviderFailure::new(error, "p", "m")
    }

    #[test]
    fn a_known_reset_within_the_longest_wait_is_waited_for() {
        let soon = datetime!(2026-11-27 15:00 UTC);
        let reset = |at| {
            Some(NextAttempt {
                at,
                resets_at: Some(at),
                probing: None,
                repeat: false,
            })
        };
        let quota_at = |at| single(quota(Some(at), QuotaWindow::Rolling5h));
        assert_eq!(next(&quota_at(soon), None), reset(soon));
        assert_eq!(next(&quota_at(datetime!(2026-11-28 12:00 UTC)), None), None);
        assert_eq!(
            next(&single(rate(Some(600))), None),
            reset(datetime!(2026-11-27 12:10 UTC))
        );
        assert_eq!(next(&single(ProviderError::Auth), None), None);
        let disabled = QuotaWaitConfig {
            enabled: false,
            ..QuotaWaitConfig::default()
        };
        assert_eq!(plan(&quota_at(soon), &disabled, None, NOW), None);
    }

    /// Kimi names the exhausted window but not its reset.
    #[test]
    fn an_unknown_reset_is_tried_until_the_longest_wait() {
        for window in [QuotaWindow::Rolling5h, QuotaWindow::Monthly] {
            let failure = single(quota(None, window));
            let first = next(&failure, None).unwrap_or_else(|| panic!("{window:?} not parked"));
            assert_eq!(first.at, datetime!(2026-11-27 12:15 UTC));
            assert_eq!(first.resets_at, None);
            assert!(!first.repeat);
            let since = |since| next(&failure, Some(Probing { since, attempts: 9 }));
            let repeated = since(datetime!(2026-11-27 11:00 UTC));
            assert!(repeated.is_some_and(|next| next.repeat));
            // Ten minutes left of the six hours: one last try, then none.
            assert_eq!(
                since(datetime!(2026-11-27 06:10 UTC)).map(|next| next.at),
                Some(datetime!(2026-11-27 12:10 UTC))
            );
            assert_eq!(since(datetime!(2026-11-27 06:00 UTC)), None);
        }
    }

    #[test]
    fn a_transient_error_next_to_a_quota_is_tried_sooner_with_backoff() {
        let reset = datetime!(2026-11-27 12:20 UTC);
        let limit = ("zai-code", quota(Some(reset), QuotaWindow::Rolling5h));
        for broken in [
            ProviderError::Server { status: 503 },
            ProviderError::Network,
            rate(None),
            rate(Some(20)),
        ] {
            let broken = ("openai", broken);
            for failure in [
                chain(0, &[limit.clone(), broken.clone()]),
                chain(1, &[broken.clone(), limit.clone()]),
            ] {
                let mut probing = None;
                let mut minutes = Vec::new();
                for _ in 0..6 {
                    let Some(attempt) = next(&failure, probing) else {
                        panic!("not parked: {failure:?}");
                    };
                    assert_eq!(attempt.resets_at, Some(reset));
                    minutes.push((attempt.at - NOW).whole_minutes());
                    probing = attempt.probing;
                }
                assert_eq!(minutes, [1, 2, 4, 8, 15, 15]);
            }
        }
    }

    #[test]
    fn the_reset_wins_once_it_is_closer_than_the_next_try() {
        let reset = datetime!(2026-11-27 12:05 UTC);
        let failure = chain(0, &[
            ("zai-code", quota(Some(reset), QuotaWindow::Rolling5h)),
            ("openai", ProviderError::Network),
        ]);
        let probing = Some(Probing {
            since: datetime!(2026-11-27 11:00 UTC),
            attempts: 4,
        });
        let attempt = next(&failure, probing);
        assert_eq!(attempt.map(|next| next.at), Some(reset));
        assert!(attempt.is_some_and(|next| next.probing.is_none()));
    }

    #[test]
    fn permanent_failures_do_not_prevent_the_wait() {
        let reset = datetime!(2026-11-27 15:00 UTC);
        for broken in [
            ProviderError::Auth,
            ProviderError::Billing,
            ProviderError::Other,
        ] {
            let limit = ("zai-code", quota(Some(reset), QuotaWindow::Rolling5h));
            let broken = ("openai", broken);
            for failure in [
                chain(0, &[limit.clone(), broken.clone()]),
                chain(1, &[broken.clone(), limit.clone()]),
            ] {
                assert_eq!(next(&failure, None).map(|next| next.at), Some(reset));
            }
        }
    }

    #[test]
    fn a_quota_too_far_away_still_lets_a_broken_provider_recover() {
        let far = datetime!(2026-12-20 12:00 UTC);
        let limit = ("kimi-code", quota(Some(far), QuotaWindow::Monthly));
        let failure = chain(0, &[limit.clone(), ("openai", ProviderError::Network)]);
        let attempt = next(&failure, None);
        assert_eq!(
            attempt.map(|next| (next.at, next.resets_at)),
            Some((datetime!(2026-11-27 12:01 UTC), Some(far)))
        );
        let failure = chain(0, &[limit, ("openai", ProviderError::Auth)]);
        assert_eq!(next(&failure, None), None);
    }

    #[test]
    fn a_monthly_limit_does_not_add_tries_before_a_known_reset() {
        let reset = datetime!(2026-11-27 15:00 UTC);
        let failure = chain(1, &[
            ("custom-kimi", quota(None, QuotaWindow::Monthly)),
            ("kimi-code", quota(Some(reset), QuotaWindow::Rolling5h)),
        ]);
        assert_eq!(next(&failure, None).map(|next| next.at), Some(reset));
    }

    #[test]
    fn no_limit_means_no_wait() {
        let failure = chain(0, &[
            ("openai", ProviderError::Server { status: 503 }),
            ("zai-code", ProviderError::Auth),
        ]);
        assert_eq!(next(&failure, None), None);
    }

    #[test]
    fn short_throttling_is_retried_in_place_first() {
        assert!(retries_in_place(None));
        assert!(retries_in_place(Some(&single(rate(None)))));
        assert!(retries_in_place(Some(&single(rate(Some(20))))));
        assert!(!retries_in_place(Some(&single(rate(Some(600))))));
        assert!(retries_in_place(Some(&single(ProviderError::Network))));
        assert!(!retries_in_place(Some(&single(quota(
            None,
            QuotaWindow::Daily
        )))));
    }
}
