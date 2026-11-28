//! Per-URL cache of the last release feed, its `ETag`, and any rate-limit
//! back-off GitHub asked for.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use {
    reqwest::{StatusCode, header::HeaderMap},
    time::OffsetDateTime,
};

use super::feed::ReleaseFeed;

/// GitHub asks clients that hit a limit without being told when to retry to
/// wait at least a minute.
const DEFAULT_BACKOFF: Duration = Duration::from_secs(60);
const MAX_BACKOFF: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Default)]
struct Entry {
    etag: Option<String>,
    feed: Option<Arc<ReleaseFeed>>,
    blocked_until: Option<Instant>,
}

#[derive(Default)]
pub(super) struct FeedCache {
    entries: Mutex<HashMap<String, Entry>>,
}

/// What to do before sending a request.
pub(super) enum Gate {
    /// Send it, as a conditional request when an `ETag` is known.
    Send { etag: Option<String> },
    /// Still inside a back-off window: do not send.
    Wait {
        cached: Option<Arc<ReleaseFeed>>,
        retry_in: Duration,
    },
}

impl FeedCache {
    pub(super) fn gate(&self, url: &str, now: Instant) -> Gate {
        let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = entries.get(url) else {
            return Gate::Send { etag: None };
        };
        match entry.blocked_until {
            Some(until) if until > now => Gate::Wait {
                cached: entry.feed.clone(),
                retry_in: until - now,
            },
            _ => Gate::Send {
                etag: entry.feed.as_ref().and(entry.etag.clone()),
            },
        }
    }

    pub(super) fn store(
        &self,
        url: &str,
        feed: ReleaseFeed,
        etag: Option<String>,
        backoff: Option<Duration>,
        now: Instant,
    ) -> Arc<ReleaseFeed> {
        let feed = Arc::new(feed);
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let entry = entries.entry(url.to_owned()).or_default();
        entry.feed = Some(Arc::clone(&feed));
        entry.etag = etag;
        entry.blocked_until = backoff.map(|wait| now + wait);
        feed
    }

    /// Records a response that carried no new feed (`304`, a rate-limit
    /// refusal, another error) and returns the feed cached so far.
    pub(super) fn keep(
        &self,
        url: &str,
        backoff: Option<Duration>,
        now: Instant,
    ) -> Option<Arc<ReleaseFeed>> {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let entry = entries.entry(url.to_owned()).or_default();
        entry.blocked_until = backoff.map(|wait| now + wait);
        entry.feed.clone()
    }
}

/// How long GitHub asked us to wait before the next request, if at all.
///
/// Follows GitHub's REST API guidance: honour `retry-after`; when
/// `x-ratelimit-remaining` is `0`, wait until `x-ratelimit-reset`; and on a
/// 403 or 429 with neither, wait a minute.
pub(super) fn rate_limit_backoff(
    status: StatusCode,
    headers: &HeaderMap,
    now: OffsetDateTime,
) -> Option<Duration> {
    let refused = status == StatusCode::TOO_MANY_REQUESTS || status == StatusCode::FORBIDDEN;
    let retry_after = header_u64(headers, "retry-after").map(Duration::from_secs);
    let exhausted = header_u64(headers, "x-ratelimit-remaining") == Some(0);
    let until_reset = header_u64(headers, "x-ratelimit-reset")
        .and_then(|reset| i64::try_from(reset).ok())
        .and_then(|reset| OffsetDateTime::from_unix_timestamp(reset).ok())
        .map(|reset| Duration::try_from(reset - now).unwrap_or(Duration::ZERO));

    let wait = match (retry_after, exhausted, until_reset) {
        (Some(wait), ..) if refused || exhausted => Some(wait),
        (None, true, Some(wait)) => Some(wait),
        _ if refused => Some(DEFAULT_BACKOFF),
        _ => None,
    };
    wait.map(|wait| wait.min(MAX_BACKOFF))
}

fn header_u64(headers: &HeaderMap, name: &str) -> Option<u64> {
    headers.get(name)?.to_str().ok()?.trim().parse().ok()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod tests {
    use {
        super::*,
        reqwest::header::{HeaderName, HeaderValue},
    };

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(name, value)| {
                (
                    HeaderName::from_static(name),
                    HeaderValue::from_str(value).unwrap(),
                )
            })
            .collect()
    }

    fn at(unix: i64) -> OffsetDateTime {
        OffsetDateTime::from_unix_timestamp(unix).unwrap()
    }

    fn empty_feed() -> ReleaseFeed {
        ReleaseFeed::GitHub(Vec::new())
    }

    #[test]
    fn no_backoff_while_quota_remains() {
        let h = headers(&[
            ("x-ratelimit-remaining", "59"),
            ("x-ratelimit-reset", "2000"),
        ]);
        assert_eq!(rate_limit_backoff(StatusCode::OK, &h, at(1000)), None);
    }

    #[test]
    fn waits_until_reset_when_quota_is_spent() {
        let h = headers(&[
            ("x-ratelimit-remaining", "0"),
            ("x-ratelimit-reset", "1600"),
        ]);
        assert_eq!(
            rate_limit_backoff(StatusCode::OK, &h, at(1000)),
            Some(Duration::from_secs(600))
        );
        assert_eq!(
            rate_limit_backoff(StatusCode::FORBIDDEN, &h, at(1000)),
            Some(Duration::from_secs(600))
        );
    }

    #[test]
    fn reset_in_the_past_means_no_wait() {
        let h = headers(&[("x-ratelimit-remaining", "0"), ("x-ratelimit-reset", "900")]);
        assert_eq!(
            rate_limit_backoff(StatusCode::OK, &h, at(1000)),
            Some(Duration::ZERO)
        );
    }

    #[test]
    fn honours_retry_after() {
        let h = headers(&[("retry-after", "120")]);
        assert_eq!(
            rate_limit_backoff(StatusCode::TOO_MANY_REQUESTS, &h, at(0)),
            Some(Duration::from_secs(120))
        );
        assert_eq!(rate_limit_backoff(StatusCode::OK, &h, at(0)), None);
    }

    #[test]
    fn refusal_without_headers_waits_a_minute() {
        assert_eq!(
            rate_limit_backoff(StatusCode::FORBIDDEN, &HeaderMap::new(), at(0)),
            Some(DEFAULT_BACKOFF)
        );
        assert_eq!(
            rate_limit_backoff(StatusCode::NOT_FOUND, &HeaderMap::new(), at(0)),
            None
        );
    }

    #[test]
    fn caps_absurd_waits() {
        let h = headers(&[("retry-after", "99999999")]);
        assert_eq!(
            rate_limit_backoff(StatusCode::TOO_MANY_REQUESTS, &h, at(0)),
            Some(MAX_BACKOFF)
        );
    }

    #[test]
    fn unknown_url_is_sent_unconditionally() {
        let cache = FeedCache::default();
        assert!(matches!(cache.gate("u", Instant::now()), Gate::Send {
            etag: None
        }));
    }

    #[test]
    fn stored_etag_makes_the_next_request_conditional() {
        let cache = FeedCache::default();
        let now = Instant::now();
        cache.store("u", empty_feed(), Some("\"abc\"".into()), None, now);
        assert!(matches!(
            cache.gate("u", now),
            Gate::Send { etag: Some(ref e) } if e == "\"abc\""
        ));
    }

    #[test]
    fn etag_without_cached_feed_is_not_sent() {
        let cache = FeedCache::default();
        let now = Instant::now();
        cache.keep("u", None, now);
        assert!(matches!(cache.gate("u", now), Gate::Send { etag: None }));
    }

    #[test]
    fn backoff_blocks_until_it_expires() {
        let cache = FeedCache::default();
        let now = Instant::now();
        cache.store("u", empty_feed(), None, None, now);
        assert!(
            cache
                .keep("u", Some(Duration::from_secs(30)), now)
                .is_some()
        );

        match cache.gate("u", now + Duration::from_secs(10)) {
            Gate::Wait { cached, retry_in } => {
                assert!(cached.is_some());
                assert_eq!(retry_in, Duration::from_secs(20));
            },
            Gate::Send { .. } => panic!("expected the back-off to hold"),
        }
        assert!(matches!(
            cache.gate("u", now + Duration::from_secs(31)),
            Gate::Send { .. }
        ));
    }

    #[test]
    fn urls_are_cached_separately() {
        let cache = FeedCache::default();
        let now = Instant::now();
        cache.keep("a", Some(Duration::from_secs(30)), now);
        assert!(matches!(cache.gate("b", now), Gate::Send { .. }));
    }
}
