//! When a Kimi Code quota resets, from the plan's `GET {base}/usages`.
//!
//! Kimi refuses a request over quota without saying when the window ends
//! (its `Retry-After: 30` is not about the quota), so the usage endpoint is
//! asked once such a refusal came. Two payloads exist: named windows under
//! `usages` (current) and `usage` + `limits[]` rows (older plans).

use std::{
    collections::HashMap,
    hash::{BuildHasher, RandomState},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use {
    antre_agents::provider_error::{ProviderError, ProviderFailure, QuotaWindow, reset},
    reqwest::header::HeaderMap,
    secrecy::{ExposeSecret, SecretString},
    serde::Deserialize,
    time::{OffsetDateTime, format_description::well_known::Rfc3339},
    tracing::debug,
};

const KIMI_CODE_HOSTS: [&str; 2] = ["api.kimi.com", "api.kimi.ai"];
const KIMI_CODE_PATH: &str = "/coding/v1";

const FETCH_TIMEOUT: Duration = Duration::from_secs(5);
/// Failed lookups are kept as long, so a chain of Kimi models asks once.
const CACHE_TTL: Duration = Duration::from_secs(60);
/// A monthly reset is further away than [`reset::MAX_RESET_HORIZON`].
const MAX_MONTHLY_HORIZON: time::Duration = time::Duration::days(32);

/// A number the API sends either as such or as a string.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum Loose {
    Number(f64),
    Text(String),
    Other(serde::de::IgnoredAny),
}

impl Loose {
    fn number(&self) -> Option<f64> {
        match self {
            Self::Number(number) => Some(*number),
            Self::Text(text) => text.trim().parse().ok(),
            Self::Other(_) => None,
        }
        .filter(|number: &f64| number.is_finite())
    }

    fn instant(&self) -> Option<OffsetDateTime> {
        match self {
            Self::Text(text) => OffsetDateTime::parse(text.trim(), &Rfc3339).ok(),
            _ => None,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Entry {
    used_ratio: Option<Loose>,
    limit: Option<Loose>,
    used: Option<Loose>,
    remaining: Option<Loose>,
    #[serde(alias = "resetAt", alias = "reset_time", alias = "resetTime")]
    reset_at: Option<Loose>,
    #[serde(alias = "resetIn", alias = "ttl")]
    reset_in: Option<Loose>,
}

impl Entry {
    fn used_up(&self) -> bool {
        let number = |value: &Option<Loose>| value.as_ref().and_then(Loose::number);
        if let Some(ratio) = number(&self.used_ratio) {
            return ratio >= 1.0;
        }
        if let Some(remaining) = number(&self.remaining) {
            return remaining <= 0.0;
        }
        matches!(
            (number(&self.used), number(&self.limit)),
            (Some(used), Some(limit)) if limit > 0.0 && used >= limit
        )
    }

    fn resets_at(&self, now: OffsetDateTime) -> Option<OffsetDateTime> {
        self.reset_at.as_ref().and_then(Loose::instant).or_else(|| {
            let seconds = self.reset_in.as_ref().and_then(Loose::number)?;
            now.checked_add(time::Duration::checked_seconds_f64(seconds)?)
        })
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NamedWindows {
    limit_5h: Option<Entry>,
    limit_7d: Option<Entry>,
    limit_month_total: Option<Entry>,
    limit_month_code: Option<Entry>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct WindowLength {
    duration: Option<Loose>,
    #[serde(alias = "timeUnit")]
    time_unit: String,
}

impl WindowLength {
    fn window(&self) -> QuotaWindow {
        let Some(duration) = self.duration.as_ref().and_then(Loose::number) else {
            return QuotaWindow::Unknown;
        };
        let minutes = if self.time_unit.contains("MINUTE") {
            duration
        } else if self.time_unit.contains("HOUR") {
            duration * 60.0
        } else if self.time_unit.contains("DAY") {
            duration * 60.0 * 24.0
        } else {
            duration / 60.0
        };
        QuotaWindow::from_minutes(minutes.max(0.0) as u64)
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct LimitRow {
    window: WindowLength,
    detail: Option<Entry>,
    #[serde(flatten)]
    entry: Entry,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct UsagePayload {
    usages: NamedWindows,
    /// The weekly summary of older plans.
    usage: Option<Entry>,
    limits: Vec<LimitRow>,
}

/// One quota window of the plan.
#[derive(Debug, Clone, Copy, PartialEq)]
struct PlanWindow {
    window: QuotaWindow,
    used_up: bool,
    resets_at: Option<OffsetDateTime>,
}

fn plan_windows(payload: UsagePayload, now: OffsetDateTime) -> Vec<PlanWindow> {
    let named = payload.usages;
    let rows = payload
        .limits
        .into_iter()
        .map(|row| (row.window.window(), Some(row.detail.unwrap_or(row.entry))));
    [
        (QuotaWindow::Rolling5h, named.limit_5h),
        (QuotaWindow::Weekly, named.limit_7d),
        (QuotaWindow::Monthly, named.limit_month_total),
        (QuotaWindow::Monthly, named.limit_month_code),
        (QuotaWindow::Weekly, payload.usage),
    ]
    .into_iter()
    .chain(rows)
    .filter_map(|(window, entry)| {
        let entry = entry?;
        Some(PlanWindow {
            window,
            used_up: entry.used_up(),
            resets_at: entry.resets_at(now),
        })
    })
    .collect()
}

/// When requests pass again after a refusal over `refused`: the latest reset
/// among that window and every other used-up one. `None` when any of them is
/// missing, so a shorter window never stands in for the refused one.
fn reset_after(
    windows: &[PlanWindow],
    refused: QuotaWindow,
    now: OffsetDateTime,
) -> Option<(OffsetDateTime, QuotaWindow)> {
    let same = |plan: &&PlanWindow| plan.window == refused;
    if refused != QuotaWindow::Unknown && !windows.iter().any(|plan| same(&plan)) {
        return None;
    }
    let refused_is_used_up = windows.iter().any(|plan| same(&plan) && plan.used_up);
    let blocking = windows
        .iter()
        .filter(|plan| plan.used_up || (same(plan) && !refused_is_used_up))
        .map(|plan| plausible(plan.resets_at?, plan.window, now).map(|at| (at, plan.window)))
        .collect::<Option<Vec<_>>>()?;
    blocking.into_iter().max_by_key(|(at, _)| *at)
}

fn plausible(
    at: OffsetDateTime,
    window: QuotaWindow,
    now: OffsetDateTime,
) -> Option<OffsetDateTime> {
    if window == QuotaWindow::Monthly {
        return (at > now && at - now <= MAX_MONTHLY_HORIZON).then_some(at);
    }
    reset::sane_reset(at, now)
}

/// Whether `base_url` is the Kimi Code API, the only place the token may be
/// sent for a usage lookup.
fn is_kimi_code(base_url: &str) -> bool {
    #[cfg(test)]
    if tests::is_mock(base_url) {
        return true;
    }
    reqwest::Url::parse(base_url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && url
                .host_str()
                .is_some_and(|host| KIMI_CODE_HOSTS.contains(&host))
            && url.path().trim_end_matches('/') == KIMI_CODE_PATH
    })
}

type Cache = Mutex<HashMap<u64, (Instant, Vec<PlanWindow>)>>;

/// Answers by a keyed hash of URL and token, so no token stays in memory here.
fn cache() -> &'static (RandomState, Cache) {
    static CACHE: OnceLock<(RandomState, Cache)> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

async fn fetch(url: &str, token: &SecretString, headers: HeaderMap) -> Option<Vec<PlanWindow>> {
    let response = crate::shared_http_client()
        .get(url)
        .headers(headers)
        .bearer_auth(token.expose_secret().trim())
        .timeout(FETCH_TIMEOUT)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status);
    let payload = match response {
        Ok(response) => response.json::<UsagePayload>().await,
        Err(error) => Err(error),
    };
    match payload {
        Ok(payload) => Some(plan_windows(payload, OffsetDateTime::now_utc())),
        Err(error) => {
            debug!(error = %error.without_url(), "kimi usage lookup failed");
            None
        },
    }
}

async fn cached_windows(
    base_url: &str,
    token: &SecretString,
    headers: HeaderMap,
) -> Vec<PlanWindow> {
    let url = format!("{}/usages", base_url.trim_end_matches('/'));
    let (hasher, entries) = cache();
    let key = hasher.hash_one((&url, token.expose_secret()));
    {
        let mut entries = entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        if let Some((_, windows)) = entries.get(&key) {
            return windows.clone();
        }
    }
    let windows = fetch(&url, token, headers).await.unwrap_or_default();
    entries
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(key, (Instant::now(), windows.clone()));
    windows
}

/// Complete a quota failure that came without a reset, when it came from the
/// Kimi Code API. Anything else is returned as it is, without a request.
pub(crate) async fn with_quota_reset(
    mut failure: ProviderFailure,
    base_url: &str,
    token: &SecretString,
    headers: HeaderMap,
) -> ProviderFailure {
    let ProviderError::QuotaExhausted {
        resets_at: None,
        window,
    } = failure.error
    else {
        return failure;
    };
    if !is_kimi_code(base_url) {
        return failure;
    }
    let windows = cached_windows(base_url, token, headers).await;
    if let Some((at, window)) = reset_after(&windows, window, OffsetDateTime::now_utc()) {
        failure.error = ProviderError::QuotaExhausted {
            resets_at: Some(at),
            window,
        };
    }
    failure
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(crate) mod tests {
    use {
        super::*,
        antre_agents::model::{ChatMessage, LlmProvider, StreamEvent},
        futures::StreamExt,
        time::macros::datetime,
    };

    /// Kimi's refusal, which comes with `Retry-After: 30`.
    pub(crate) const FIVE_HOUR_REFUSAL: &str = r#"{"error":{"message":"You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends.","type":"exceeded_current_quota_error"}}"#;

    const NOW: OffsetDateTime = datetime!(2026-09-11 15:00 UTC);

    fn mocks() -> &'static Mutex<Vec<String>> {
        static MOCKS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
        MOCKS.get_or_init(Mutex::default)
    }

    pub(super) fn is_mock(base_url: &str) -> bool {
        mocks()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|mock| mock == base_url)
    }

    /// Treat a local mock server as the Kimi Code API. Mock servers reuse
    /// ports and answers are cached, so each test needs a path of its own.
    pub(crate) fn allow_mock(base_url: &str) {
        mocks()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(base_url.to_string());
    }

    /// A `/usages` answer whose 5-hour window is used up for two more hours.
    pub(crate) fn used_up_for_two_hours() -> (OffsetDateTime, String) {
        let at = (OffsetDateTime::now_utc() + time::Duration::hours(2))
            .replace_nanosecond(0)
            .unwrap();
        let body = serde_json::json!({
            "usages": {
                "limit_5h": { "used_ratio": 1, "reset_time": at.format(&Rfc3339).unwrap() },
            }
        });
        (at, body.to_string())
    }

    fn windows(payload: serde_json::Value) -> Vec<PlanWindow> {
        plan_windows(serde_json::from_value(payload).unwrap(), NOW)
    }

    fn quota(window: QuotaWindow) -> ProviderFailure {
        ProviderFailure::new(
            ProviderError::QuotaExhausted {
                resets_at: None,
                window,
            },
            "kimi-code",
            "limit",
        )
    }

    fn token() -> SecretString {
        SecretString::from("sk-test".to_string())
    }

    #[test]
    fn named_windows_give_the_reset_of_the_refused_one() {
        let plan = windows(serde_json::json!({
            "goods_version": 2,
            "usages": {
                "limit_5h": { "used_ratio": 1.0, "reset_time": "2026-09-11T18:00:00Z" },
                "limit_7d": { "used_ratio": "0.2", "reset_time": "2026-09-17T00:00:00Z" },
                "limit_month_total": { "used_ratio": 0.4, "reset_time": "2026-10-01T00:00:00Z" },
            },
        }));
        assert_eq!(
            reset_after(&plan, QuotaWindow::Rolling5h, NOW),
            Some((datetime!(2026-09-11 18:00 UTC), QuotaWindow::Rolling5h))
        );
    }

    #[test]
    fn a_longer_used_up_window_decides() {
        let plan = windows(serde_json::json!({
            "usages": {
                "limit_5h": { "used_ratio": 1, "reset_time": "2026-09-11T18:00:00Z" },
                "limit_month_code": { "used_ratio": 1, "reset_time": "2026-10-01T00:00:00Z" },
            },
        }));
        assert_eq!(
            reset_after(&plan, QuotaWindow::Rolling5h, NOW),
            Some((datetime!(2026-10-01 00:00 UTC), QuotaWindow::Monthly))
        );
    }

    #[test]
    fn a_monthly_refusal_never_borrows_a_shorter_reset() {
        let plan = windows(serde_json::json!({
            "usages": {
                "limit_5h": { "used_ratio": 1, "reset_time": "2026-09-11T18:00:00Z" },
            },
        }));
        assert_eq!(reset_after(&plan, QuotaWindow::Monthly, NOW), None);
        assert_eq!(
            reset_after(&plan, QuotaWindow::Unknown, NOW),
            Some((datetime!(2026-09-11 18:00 UTC), QuotaWindow::Rolling5h))
        );
    }

    #[test]
    fn older_rows_are_read_too() {
        let plan = windows(serde_json::json!({
            "usage": { "limit": "100", "used": "30", "resetTime": "2026-09-15T00:00:00Z" },
            "limits": [{
                "window": { "duration": 300, "timeUnit": "TIME_UNIT_MINUTE" },
                "detail": {
                    "limit": "100",
                    "remaining": "0",
                    "resetTime": "2026-09-11T17:24:18.443553353Z",
                },
            }, {
                "window": { "duration": 1, "timeUnit": "TIME_UNIT_DAY" },
                "limit": 10,
                "used": 10,
                "reset_in": 3600,
            }],
        }));
        assert_eq!(plan.len(), 3);
        assert!(!plan[0].used_up);
        assert_eq!(plan[1].window, QuotaWindow::Rolling5h);
        assert!(plan[1].used_up);
        assert_eq!(plan[2], PlanWindow {
            window: QuotaWindow::Daily,
            used_up: true,
            resets_at: Some(NOW + time::Duration::hours(1)),
        });
        assert_eq!(
            reset_after(&plan, QuotaWindow::Rolling5h, NOW),
            Some((
                datetime!(2026-09-11 17:24:18.443553353 UTC),
                QuotaWindow::Rolling5h
            ))
        );
    }

    #[test]
    fn unusable_answers_leave_the_reset_unknown() {
        for payload in [
            serde_json::json!({}),
            serde_json::json!({ "usages": { "limit_5h": { "used_ratio": 1 } } }),
            serde_json::json!({ "usages": { "limit_5h": { "used_ratio": 1, "reset_time": 42 } } }),
            serde_json::json!({
                "usages": { "limit_5h": { "used_ratio": 1, "reset_time": "2026-09-11T12:00:00Z" } }
            }),
            serde_json::json!({
                "usages": { "limit_5h": { "used_ratio": 1, "reset_time": "2027-09-11T12:00:00Z" } }
            }),
        ] {
            let plan = windows(payload);
            assert_eq!(reset_after(&plan, QuotaWindow::Rolling5h, NOW), None);
        }
    }

    #[test]
    fn only_the_kimi_code_api_is_asked() {
        assert!(is_kimi_code("https://api.kimi.com/coding/v1"));
        assert!(is_kimi_code("https://api.kimi.ai/coding/v1/"));
        for other in [
            "http://api.kimi.com/coding/v1",
            "https://api.kimi.com:8443/coding/v1",
            "https://api.kimi.com/v1",
            "https://api.kimi.com.evil.test/coding/v1",
            "https://api.kimi.com@evil.test/coding/v1",
            "https://api.moonshot.ai/v1",
            "not a url",
        ] {
            assert!(!is_kimi_code(other), "{other}");
        }
    }

    #[tokio::test]
    async fn the_lookup_fills_the_reset_once_per_minute() {
        let mut server = mockito::Server::new_async().await;
        let base_url = format!("{}/lookup-minute", server.url());
        let (at, body) = used_up_for_two_hours();
        let mock = server
            .mock("GET", "/lookup-minute/usages")
            .match_header("authorization", "Bearer sk-test")
            .with_body(body)
            .expect(1)
            .create_async()
            .await;
        allow_mock(&base_url);
        for _ in 0..2 {
            let failure = with_quota_reset(
                quota(QuotaWindow::Rolling5h),
                &base_url,
                &token(),
                HeaderMap::new(),
            )
            .await;
            assert_eq!(failure.error, ProviderError::QuotaExhausted {
                resets_at: Some(at),
                window: QuotaWindow::Rolling5h,
            });
        }
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn a_failed_lookup_is_cached_and_keeps_the_failure() {
        let mut server = mockito::Server::new_async().await;
        let base_url = format!("{}/failed-failure", server.url());
        let mock = server
            .mock("GET", "/failed-failure/usages")
            .with_status(404)
            .expect(1)
            .create_async()
            .await;
        allow_mock(&base_url);
        for _ in 0..2 {
            let failure = quota(QuotaWindow::Monthly);
            let result =
                with_quota_reset(failure.clone(), &base_url, &token(), HeaderMap::new()).await;
            assert_eq!(result, failure);
        }
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn other_failures_and_hosts_send_nothing() {
        let mut server = mockito::Server::new_async().await;
        let base_url = format!("{}/failures-nothing", server.url());
        let mock = server
            .mock("GET", "/failures-nothing/usages")
            .expect(0)
            .create_async()
            .await;
        let unknown_host = quota(QuotaWindow::Rolling5h);
        let result =
            with_quota_reset(unknown_host.clone(), &base_url, &token(), HeaderMap::new()).await;
        assert_eq!(result, unknown_host);
        allow_mock(&base_url);
        let auth = ProviderFailure::new(ProviderError::Auth, "kimi-code", "denied");
        let result = with_quota_reset(auth.clone(), &base_url, &token(), HeaderMap::new()).await;
        assert_eq!(result, auth);
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn a_custom_provider_on_the_kimi_api_gets_the_reset_too() {
        let mut server = mockito::Server::new_async().await;
        let base_url = format!("{}/custom-too", server.url());
        let refused = server
            .mock("POST", "/custom-too/chat/completions")
            .with_status(429)
            .with_header("retry-after", "30")
            .with_body(FIVE_HOUR_REFUSAL)
            .expect(2)
            .create_async()
            .await;
        let (at, body) = used_up_for_two_hours();
        let usages = server
            .mock("GET", "/custom-too/usages")
            .match_header("authorization", "Bearer sk-test")
            .with_body(body)
            .expect(1)
            .create_async()
            .await;
        allow_mock(&base_url);
        let provider = crate::openai::OpenAiProvider::new_with_name(
            token(),
            "k3".into(),
            base_url.clone(),
            "custom-kimi".into(),
        );
        let expected = ProviderError::QuotaExhausted {
            resets_at: Some(at),
            window: QuotaWindow::Rolling5h,
        };
        let error = provider
            .complete(&[ChatMessage::user("hi")], &[])
            .await
            .unwrap_err();
        assert_eq!(ProviderFailure::find(&error).unwrap().error, expected);
        let events: Vec<StreamEvent> = provider
            .stream(vec![ChatMessage::user("hi")])
            .collect()
            .await;
        assert!(
            matches!(
                events.last(),
                Some(StreamEvent::Failure(failure))
                    if failure.error == expected && failure.provider == "custom-kimi"
            ),
            "{events:?}"
        );
        refused.assert_async().await;
        usages.assert_async().await;
    }
}
