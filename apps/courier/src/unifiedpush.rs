//! UnifiedPush delivery: a plain RFC 8030 Web Push POST to the distributor's
//! endpoint, carrying the daemon's `aes128gcm` body unchanged.
//!
//! The endpoint comes from the daemon, so the relay must not become a proxy
//! into private networks: hosts resolving to loopback, private, link-local
//! or CGNAT addresses are refused, and redirects are not followed.

use {
    crate::delivery::{DeliveryError, Push},
    antre_common::ssrf::is_private_ip,
    antre_push_protocol::Urgency,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    reqwest::dns::{Addrs, Name, Resolve, Resolving},
    std::{
        net::{IpAddr, SocketAddr},
        sync::Arc,
        time::Duration,
    },
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// RFC 8030 caps the `Topic` header at 32 base64url characters.
const MAX_TOPIC_LEN: usize = 32;

struct PublicOnlyResolver;

impl Resolve for PublicOnlyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addresses: Vec<SocketAddr> =
                tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            if addresses.is_empty() || addresses.iter().any(|address| is_private_ip(&address.ip()))
            {
                return Err("endpoint does not resolve to public addresses only".into());
            }
            let addresses: Addrs = Box::new(addresses.into_iter());
            Ok(addresses)
        })
    }
}

/// Checked before sending so a private endpoint is reported as refused, not
/// as a network failure. The resolver re-checks at connect time, which
/// covers DNS answers that change in between.
async fn is_public_endpoint(url: &reqwest::Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => !is_private_ip(&IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => !is_private_ip(&IpAddr::V6(ip)),
        Some(url::Host::Domain(domain)) => {
            let port = url.port_or_known_default().unwrap_or(443);
            match tokio::net::lookup_host((domain, port)).await {
                Ok(addresses) => {
                    let addresses: Vec<SocketAddr> = addresses.collect();
                    !addresses.is_empty()
                        && !addresses.iter().any(|address| is_private_ip(&address.ip()))
                },
                Err(_) => false,
            }
        },
        None => false,
    }
}

pub struct UnifiedPushClient {
    http: reqwest::Client,
    allow_private: bool,
}

impl UnifiedPushClient {
    pub fn new() -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .dns_resolver(Arc::new(PublicOnlyResolver))
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .build()?;
        Ok(Self {
            http,
            allow_private: false,
        })
    }

    #[cfg(test)]
    pub(crate) fn allowing_private_endpoints() -> Self {
        Self {
            http: reqwest::Client::new(),
            allow_private: true,
        }
    }

    pub async fn send(&self, endpoint: &str, push: &Push<'_>) -> Result<(), DeliveryError> {
        let url = reqwest::Url::parse(endpoint)
            .map_err(|_| DeliveryError::Rejected("invalid endpoint".into()))?;
        if !self.allow_private && !is_public_endpoint(&url).await {
            return Err(DeliveryError::Rejected("endpoint is not public".into()));
        }
        let body = URL_SAFE_NO_PAD
            .decode(push.ciphertext)
            .map_err(|_| DeliveryError::Rejected("invalid ciphertext".into()))?;
        let urgency = match push.urgency {
            Urgency::High => "high",
            Urgency::Normal => "normal",
        };
        let mut request = self
            .http
            .post(url)
            .header("content-type", "application/octet-stream")
            .header("content-encoding", "aes128gcm")
            .header("ttl", push.ttl_secs.to_string())
            .header("urgency", urgency)
            .body(body);
        if let Some(collapse_id) = push.collapse_id {
            let topic: String = collapse_id.chars().take(MAX_TOPIC_LEN).collect();
            request = request.header("topic", topic);
        }
        let response = request.send().await.map_err(|error| {
            if error.is_connect() || error.is_timeout() {
                DeliveryError::network(error)
            } else {
                DeliveryError::Rejected("endpoint unreachable".into())
            }
        })?;
        let status = response.status();
        match status.as_u16() {
            200..=299 => Ok(()),
            404 | 410 => Err(DeliveryError::Gone),
            429 | 500..=599 => Err(DeliveryError::unavailable(response.headers())),
            _ => Err(DeliveryError::Rejected(format!(
                "distributor answered {status}"
            ))),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        wiremock::{
            Mock, MockServer, ResponseTemplate,
            matchers::{header, method, path},
        },
    };

    fn push() -> Push<'static> {
        Push {
            ciphertext: "AQIDBA",
            ttl_secs: 30,
            urgency: Urgency::High,
            collapse_id: Some("0123456789012345678901234567890123456789"),
        }
    }

    #[tokio::test]
    async fn posts_the_raw_ciphertext_with_web_push_headers() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/upABC"))
            .and(header("content-encoding", "aes128gcm"))
            .and(header("ttl", "30"))
            .and(header("urgency", "high"))
            .and(header("topic", "01234567890123456789012345678901"))
            .respond_with(ResponseTemplate::new(201))
            .expect(1)
            .mount(&server)
            .await;
        UnifiedPushClient::allowing_private_endpoints()
            .send(&format!("{}/upABC", server.uri()), &push())
            .await
            .unwrap();
        let requests = server.received_requests().await.unwrap();
        assert_eq!(requests[0].body, vec![1, 2, 3, 4]);
    }

    #[tokio::test]
    async fn maps_distributor_errors() {
        for (status, expected) in [
            (404, DeliveryError::Gone),
            (410, DeliveryError::Gone),
            (503, DeliveryError::Unavailable {
                retry_after_secs: None,
            }),
            (
                413,
                DeliveryError::Rejected("distributor answered 413 Payload Too Large".into()),
            ),
        ] {
            let server = MockServer::start().await;
            Mock::given(method("POST"))
                .respond_with(ResponseTemplate::new(status))
                .mount(&server)
                .await;
            assert_eq!(
                UnifiedPushClient::allowing_private_endpoints()
                    .send(&format!("{}/up", server.uri()), &push())
                    .await,
                Err(expected),
                "status {status}"
            );
        }
    }

    #[tokio::test]
    async fn private_endpoints_are_refused() {
        let client = UnifiedPushClient::new().unwrap();
        for endpoint in [
            "https://127.0.0.1/up",
            "https://10.1.2.3/up",
            "https://[::1]/up",
            "https://169.254.169.254/latest",
            "https://localhost/up",
        ] {
            assert!(
                matches!(
                    client.send(endpoint, &push()).await,
                    Err(DeliveryError::Rejected(_))
                ),
                "{endpoint} was not refused"
            );
        }
    }
}
