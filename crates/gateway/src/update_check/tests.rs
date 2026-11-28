#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::{Arc, Mutex};

use {
    time::OffsetDateTime,
    tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    },
};

use super::*;

/// Serves the scripted raw HTTP responses in order, one per connection, and
/// records each request head.
struct ScriptedServer {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl ScriptedServer {
    async fn start(responses: Vec<String>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/releases", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        tokio::spawn(async move {
            for response in responses {
                let Ok((mut socket, _)) = listener.accept().await else {
                    return;
                };
                let mut head = Vec::new();
                let mut buf = [0u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    let Ok(read) = socket.read(&mut buf).await else {
                        break;
                    };
                    if read == 0 {
                        break;
                    }
                    head.extend_from_slice(&buf[..read]);
                }
                seen.lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&head).to_lowercase());
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        Self { url, requests }
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

fn response(status: &str, headers: &[(&str, String)], body: &str) -> String {
    let mut out = format!(
        "HTTP/1.1 {status}\r\nconnection: close\r\ncontent-length: {}\r\n",
        body.len()
    );
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    out.push_str(body);
    out
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("antre-gateway/test")
        .build()
        .unwrap()
}

const RELEASES: &str = r#"[
    {"tag_name":"20261201.01","html_url":"https://github.com/antre-ai/antre/releases/tag/20261201.01","draft":false,"prerelease":false},
    {"tag_name":"20261120.02","html_url":"https://github.com/antre-ai/antre/releases/tag/20261120.02","draft":false,"prerelease":false}
]"#;

fn reset_in(seconds: i64) -> String {
    (OffsetDateTime::now_utc().unix_timestamp() + seconds).to_string()
}

#[test]
fn default_url_is_the_antre_github_releases_api() {
    assert!(
        DEFAULT_RELEASES_URL.starts_with("https://api.github.com/repos/antre-ai/antre/releases")
    );
}

#[test]
fn resolves_releases_url_with_config_override() {
    assert_eq!(
        resolve_releases_url(Some(" https://example.com/releases.json ")),
        "https://example.com/releases.json"
    );
}

#[test]
fn resolves_releases_url_default_when_missing_or_blank() {
    assert_eq!(resolve_releases_url(Some("   ")), DEFAULT_RELEASES_URL);
    assert_eq!(resolve_releases_url(None), DEFAULT_RELEASES_URL);
}

#[tokio::test]
async fn reports_newer_github_release() {
    let server = ScriptedServer::start(vec![response("200 OK", &[], RELEASES)]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261101.01").await;

    assert_eq!(update, UpdateAvailability {
        available: true,
        latest_version: Some("20261201.01".into()),
        release_url: Some("https://github.com/antre-ai/antre/releases/tag/20261201.01".into()),
    });
    let request = &server.requests()[0];
    assert!(request.contains("accept: application/vnd.github+json"));
    assert!(request.contains("x-github-api-version: 2022-11-28"));
    assert!(request.contains("user-agent: antre-gateway/test"));
    assert!(!request.contains("if-none-match"));
}

#[tokio::test]
async fn current_release_is_not_an_update() {
    let server = ScriptedServer::start(vec![response("200 OK", &[], RELEASES)]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261201.01").await;
    assert!(!update.available);
    assert_eq!(update.latest_version.as_deref(), Some("20261201.01"));
}

#[tokio::test]
async fn no_published_release_means_no_update() {
    let server = ScriptedServer::start(vec![response("200 OK", &[], "[]")]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261101.01").await;
    assert_eq!(update, UpdateAvailability::default());
}

#[tokio::test]
async fn revalidates_with_etag_and_reuses_feed_on_304() {
    let server = ScriptedServer::start(vec![
        response("200 OK", &[("etag", "\"v1\"".into())], RELEASES),
        response("304 Not Modified", &[], ""),
    ])
    .await;
    let cache = FeedCache::default();

    let first = check_feed(&client(), &cache, &server.url, "20261101.01").await;
    let second = check_feed(&client(), &cache, &server.url, "20261101.01").await;

    assert_eq!(first, second);
    assert!(second.available);
    let requests = server.requests();
    assert_eq!(requests.len(), 2);
    assert!(requests[1].contains("if-none-match: \"v1\""));
}

#[tokio::test]
async fn backs_off_after_rate_limit_without_cache() {
    let server = ScriptedServer::start(vec![response(
        "403 Forbidden",
        &[
            ("x-ratelimit-remaining", "0".into()),
            ("x-ratelimit-reset", reset_in(600)),
        ],
        r#"{"message":"API rate limit exceeded"}"#,
    )])
    .await;
    let cache = FeedCache::default();

    let first = check_feed(&client(), &cache, &server.url, "20261101.01").await;
    let second = check_feed(&client(), &cache, &server.url, "20261101.01").await;

    assert_eq!(first, UpdateAvailability::default());
    assert_eq!(second, UpdateAvailability::default());
    assert_eq!(
        server.requests().len(),
        1,
        "second check must not hit the API"
    );
}

#[tokio::test]
async fn keeps_last_feed_while_rate_limited() {
    let server = ScriptedServer::start(vec![
        response("200 OK", &[], RELEASES),
        response(
            "429 Too Many Requests",
            &[("retry-after", "120".into())],
            "",
        ),
    ])
    .await;
    let cache = FeedCache::default();

    check_feed(&client(), &cache, &server.url, "20261101.01").await;
    let limited = check_feed(&client(), &cache, &server.url, "20261101.01").await;
    let waiting = check_feed(&client(), &cache, &server.url, "20261101.01").await;

    assert!(limited.available);
    assert_eq!(limited, waiting);
    assert_eq!(server.requests().len(), 2);
}

#[tokio::test]
async fn spent_quota_on_success_delays_the_next_request() {
    let server = ScriptedServer::start(vec![response(
        "200 OK",
        &[
            ("x-ratelimit-remaining", "0".into()),
            ("x-ratelimit-reset", reset_in(600)),
        ],
        RELEASES,
    )])
    .await;
    let cache = FeedCache::default();

    let first = check_feed(&client(), &cache, &server.url, "20261101.01").await;
    let second = check_feed(&client(), &cache, &server.url, "20261101.01").await;

    assert!(first.available);
    assert_eq!(first, second);
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn http_errors_mean_no_update() {
    let server = ScriptedServer::start(vec![response("404 Not Found", &[], "")]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261101.01").await;
    assert_eq!(update, UpdateAvailability::default());
}

#[tokio::test]
async fn invalid_body_means_no_update() {
    let server = ScriptedServer::start(vec![response("200 OK", &[], "<html>")]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261101.01").await;
    assert_eq!(update, UpdateAvailability::default());
}

#[tokio::test]
async fn still_reads_a_releases_manifest() {
    let manifest = r#"{"stable":{"version":"20261201.01","release_url":"https://example.com/r"}}"#;
    let server = ScriptedServer::start(vec![response("200 OK", &[], manifest)]).await;
    let update = check_feed(&client(), &FeedCache::default(), &server.url, "20261101.01").await;
    assert!(update.available);
    assert_eq!(update.release_url.as_deref(), Some("https://example.com/r"));
}
