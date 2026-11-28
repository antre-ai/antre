//! Periodic check for a newer Antre release.
//!
//! The default feed is the GitHub Releases API of `antre-ai/antre`. A
//! `releases.json` manifest URL is still accepted through
//! `server.update_releases_url`. See `docs/src/configuration-reference.md`.

mod cache;
mod feed;
#[cfg(test)]
mod tests;
mod version;

use std::{
    sync::{Arc, LazyLock},
    time::{Duration, Instant},
};

use {
    reqwest::{
        StatusCode,
        header::{ACCEPT, ETAG, IF_NONE_MATCH},
    },
    time::OffsetDateTime,
};

use self::{
    cache::{FeedCache, Gate, rate_limit_backoff},
    feed::ReleaseFeed,
    version::is_newer_version,
};

#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct UpdateAvailability {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
}

pub const UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(60 * 60);

pub const DEFAULT_RELEASES_URL: &str =
    "https://api.github.com/repos/antre-ai/antre/releases?per_page=30";

const GITHUB_API_VERSION: &str = "2022-11-28";

/// Shared by every caller (periodic check, `/update`, the update API) so they
/// draw on one rate-limit budget and one `ETag`.
static FEED_CACHE: LazyLock<FeedCache> = LazyLock::new(FeedCache::default);

#[derive(Debug, thiserror::Error)]
enum FeedError {
    #[error("request failed: {0}")]
    Request(#[from] reqwest::Error),
    #[error("HTTP {0}")]
    Status(StatusCode),
    #[error("rate limited, retrying in {}s", .0.as_secs())]
    RateLimited(Duration),
    #[error("HTTP 304 without a cached feed")]
    NotModifiedWithoutCache,
}

/// Resolve the release feed URL from config, falling back to the default.
#[must_use]
pub fn resolve_releases_url(configured: Option<&str>) -> String {
    configured
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .unwrap_or(DEFAULT_RELEASES_URL)
        .to_owned()
}

/// Fetch update availability from the release feed.
///
/// Returns a default (no update) on any error — 404, parse failure, network
/// issues, rate limiting without a cached feed — so callers never have to
/// handle errors.
/// Dev builds (no `ANTRE_VERSION` at compile time) always return "no update".
#[tracing::instrument(skip(client))]
pub async fn fetch_update_availability(
    client: &reqwest::Client,
    releases_url: &str,
    current_version: &str,
) -> UpdateAvailability {
    if antre_config::version::IS_DEV_BUILD {
        tracing::debug!("update check skipped: dev build");
        return UpdateAvailability::default();
    }
    check_feed(client, &FEED_CACHE, releases_url, current_version).await
}

async fn check_feed(
    client: &reqwest::Client,
    cache: &FeedCache,
    releases_url: &str,
    current_version: &str,
) -> UpdateAvailability {
    match fetch_feed(client, cache, releases_url).await {
        Ok(feed) => availability(&feed, current_version),
        Err(e) => {
            tracing::debug!("update check skipped: {e}");
            UpdateAvailability::default()
        },
    }
}

fn availability(feed: &ReleaseFeed, current: &str) -> UpdateAvailability {
    feed.latest_for(current)
        .map(|latest| UpdateAvailability {
            available: is_newer_version(&latest.version, current),
            latest_version: Some(latest.version),
            release_url: latest.release_url,
        })
        .unwrap_or_default()
}

async fn fetch_feed(
    client: &reqwest::Client,
    cache: &FeedCache,
    url: &str,
) -> Result<Arc<ReleaseFeed>, FeedError> {
    let etag = match cache.gate(url, Instant::now()) {
        Gate::Send { etag } => etag,
        Gate::Wait { cached, retry_in } => {
            record_fetch("rate_limited");
            return cached.ok_or(FeedError::RateLimited(retry_in));
        },
    };

    let mut request = client
        .get(url)
        .header(ACCEPT, "application/vnd.github+json")
        .header("x-github-api-version", GITHUB_API_VERSION);
    if let Some(etag) = etag {
        request = request.header(IF_NONE_MATCH, etag);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(e) => {
            record_fetch("error");
            return Err(e.into());
        },
    };

    let status = response.status();
    let backoff = rate_limit_backoff(status, response.headers(), OffsetDateTime::now_utc());
    let now = Instant::now();

    if status == StatusCode::NOT_MODIFIED {
        record_fetch("not_modified");
        return cache
            .keep(url, backoff, now)
            .ok_or(FeedError::NotModifiedWithoutCache);
    }
    if !status.is_success() {
        let cached = cache.keep(url, backoff, now);
        return match (backoff, cached) {
            (Some(_), Some(cached)) => {
                record_fetch("rate_limited");
                tracing::debug!("update check rate limited (HTTP {status}), using cached feed");
                Ok(cached)
            },
            (Some(wait), None) => {
                record_fetch("rate_limited");
                Err(FeedError::RateLimited(wait))
            },
            (None, _) => {
                record_fetch("error");
                Err(FeedError::Status(status))
            },
        };
    }

    let new_etag = response
        .headers()
        .get(ETAG)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let feed: ReleaseFeed = match response.json().await {
        Ok(feed) => feed,
        Err(e) => {
            record_fetch("error");
            cache.keep(url, backoff, now);
            return Err(e.into());
        },
    };
    record_fetch("fetched");
    Ok(cache.store(url, feed, new_etag, backoff, now))
}

#[cfg_attr(not(feature = "metrics"), allow(unused_variables))]
fn record_fetch(status: &'static str) {
    #[cfg(feature = "metrics")]
    {
        use antre_metrics::{counter, labels};
        counter!(antre_metrics::update_check::FETCHES_TOTAL, labels::STATUS => status).increment(1);
    }
}
