//! Apple Push Notification service client (token-based auth, HTTP/2).
//!
//! Pushes are visible alerts with `mutable-content: 1`: the app's
//! Notification Service Extension decrypts `p` and replaces the placeholder
//! text before iOS shows it. Apple only sees the placeholder and the
//! ciphertext.

use {
    crate::delivery::{DeliveryError, Push},
    antre_push_protocol::{ApnsEnvironment, Urgency},
    jsonwebtoken::{Algorithm, EncodingKey, Header},
    serde::{Deserialize, Serialize},
    std::{
        sync::Mutex,
        time::{Duration, Instant},
    },
    time::OffsetDateTime,
};

pub const PRODUCTION_URL: &str = "https://api.push.apple.com";
pub const SANDBOX_URL: &str = "https://api.sandbox.push.apple.com";

/// Apple refuses provider tokens older than an hour and throttles refreshes
/// more often than every 20 minutes.
const PROVIDER_TOKEN_LIFETIME: Duration = Duration::from_secs(40 * 60);

pub struct ApnsConfig {
    /// Contents of the `.p8` key from App Store Connect.
    pub key_pem: Vec<u8>,
    pub key_id: String,
    pub team_id: String,
    /// App bundle identifier (`apns-topic`).
    pub topic: String,
    /// Placeholder shown if the app cannot decrypt in time.
    pub alert_text: String,
    pub production_url: String,
    pub sandbox_url: String,
}

struct ProviderToken {
    jwt: String,
    issued: Instant,
}

pub struct ApnsClient {
    http: reqwest::Client,
    key: EncodingKey,
    key_id: String,
    team_id: String,
    topic: String,
    alert_text: String,
    production_url: String,
    sandbox_url: String,
    provider_token: Mutex<Option<ProviderToken>>,
}

#[derive(Serialize)]
struct ProviderClaims<'a> {
    iss: &'a str,
    iat: i64,
}

#[derive(Deserialize)]
struct ApnsErrorBody {
    #[serde(default)]
    reason: String,
}

impl ApnsClient {
    pub fn new(config: ApnsConfig, http: reqwest::Client) -> anyhow::Result<Self> {
        let key = EncodingKey::from_ec_pem(&config.key_pem)
            .map_err(|error| anyhow::anyhow!("invalid APNS .p8 key: {error}"))?;
        anyhow::ensure!(!config.key_id.is_empty(), "APNS key id is required");
        anyhow::ensure!(!config.team_id.is_empty(), "APNS team id is required");
        anyhow::ensure!(!config.topic.is_empty(), "APNS topic is required");
        Ok(Self {
            http,
            key,
            key_id: config.key_id,
            team_id: config.team_id,
            topic: config.topic,
            alert_text: config.alert_text,
            production_url: config.production_url,
            sandbox_url: config.sandbox_url,
            provider_token: Mutex::new(None),
        })
    }

    fn provider_token(&self) -> Result<String, DeliveryError> {
        let mut cached = self
            .provider_token
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(token) = cached.as_ref()
            && token.issued.elapsed() < PROVIDER_TOKEN_LIFETIME
        {
            return Ok(token.jwt.clone());
        }
        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some(self.key_id.clone());
        let claims = ProviderClaims {
            iss: &self.team_id,
            iat: OffsetDateTime::now_utc().unix_timestamp(),
        };
        let jwt = jsonwebtoken::encode(&header, &claims, &self.key).map_err(|error| {
            tracing::error!(%error, "cannot sign APNS provider token");
            DeliveryError::Misconfigured
        })?;
        *cached = Some(ProviderToken {
            jwt: jwt.clone(),
            issued: Instant::now(),
        });
        Ok(jwt)
    }

    fn forget_provider_token(&self) {
        *self
            .provider_token
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn payload(&self, ciphertext: &str) -> serde_json::Value {
        serde_json::json!({
            "aps": {
                "alert": { "body": self.alert_text },
                "mutable-content": 1,
                "sound": "default",
            },
            "p": ciphertext,
        })
    }

    pub async fn send(
        &self,
        device_token: &str,
        environment: ApnsEnvironment,
        push: &Push<'_>,
    ) -> Result<(), DeliveryError> {
        let base = match environment {
            ApnsEnvironment::Production => &self.production_url,
            ApnsEnvironment::Sandbox => &self.sandbox_url,
        };
        let expiration = if push.ttl_secs == 0 {
            0
        } else {
            OffsetDateTime::now_utc().unix_timestamp() + i64::from(push.ttl_secs)
        };
        let priority = match push.urgency {
            Urgency::High => "10",
            Urgency::Normal => "5",
        };
        let mut request = self
            .http
            .post(format!("{base}/3/device/{device_token}"))
            .bearer_auth(self.provider_token()?)
            .header("apns-topic", &self.topic)
            .header("apns-push-type", "alert")
            .header("apns-priority", priority)
            .header("apns-expiration", expiration.to_string())
            .json(&self.payload(push.ciphertext));
        if let Some(collapse_id) = push.collapse_id {
            request = request.header("apns-collapse-id", collapse_id);
        }
        let response = request.send().await.map_err(DeliveryError::network)?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let headers = response.headers().clone();
        let reason = response
            .json::<ApnsErrorBody>()
            .await
            .map(|body| body.reason)
            .unwrap_or_default();
        Err(match (status.as_u16(), reason.as_str()) {
            (410, _) | (400, "BadDeviceToken" | "DeviceTokenNotForTopic") => DeliveryError::Gone,
            (403, _) => {
                self.forget_provider_token();
                tracing::warn!(%reason, "APNS refused the relay's provider token");
                DeliveryError::Misconfigured
            },
            (429 | 500 | 503, _) => DeliveryError::unavailable(&headers),
            _ => DeliveryError::Rejected(reason),
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(crate) mod tests {
    use {
        super::*,
        p256::{ecdsa::SigningKey, elliptic_curve::rand_core::OsRng, pkcs8::EncodePrivateKey},
        wiremock::{
            Mock, MockServer, ResponseTemplate,
            matchers::{header, header_exists, method, path},
        },
    };

    pub(crate) const TOKEN: &str =
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    pub(crate) fn config(url: &str) -> ApnsConfig {
        let key = SigningKey::random(&mut OsRng);
        ApnsConfig {
            key_pem: key
                .to_pkcs8_pem(p256::pkcs8::LineEnding::LF)
                .unwrap()
                .as_bytes()
                .to_vec(),
            key_id: "KEYID12345".into(),
            team_id: "TEAMID1234".into(),
            topic: "ai.antre.app".into(),
            alert_text: "New message".into(),
            production_url: url.to_string(),
            sandbox_url: format!("{url}/sandbox"),
        }
    }

    fn push() -> Push<'static> {
        Push {
            ciphertext: "Y2lwaGVy",
            ttl_secs: 60,
            urgency: Urgency::High,
            collapse_id: Some("chat-1"),
        }
    }

    #[test]
    fn rejects_invalid_keys() {
        let mut bad = config("http://localhost");
        bad.key_pem = b"not a key".to_vec();
        assert!(ApnsClient::new(bad, reqwest::Client::new()).is_err());
    }

    #[tokio::test]
    async fn sends_an_encrypted_alert_with_apns_headers() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path(format!("/3/device/{TOKEN}")))
            .and(header("apns-topic", "ai.antre.app"))
            .and(header("apns-push-type", "alert"))
            .and(header("apns-priority", "10"))
            .and(header("apns-collapse-id", "chat-1"))
            .and(header_exists("apns-expiration"))
            .and(header_exists("authorization"))
            .respond_with(ResponseTemplate::new(200))
            .expect(2)
            .mount(&server)
            .await;
        let client = ApnsClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
        client
            .send(TOKEN, ApnsEnvironment::Production, &push())
            .await
            .unwrap();
        client
            .send(TOKEN, ApnsEnvironment::Production, &push())
            .await
            .unwrap();

        let requests = server.received_requests().await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&requests[0].body).unwrap();
        assert_eq!(body["p"], "Y2lwaGVy");
        assert_eq!(body["aps"]["mutable-content"], 1);
        assert_eq!(body["aps"]["alert"]["body"], "New message");
        let auth = |index: usize| {
            requests[index]
                .headers
                .get("authorization")
                .unwrap()
                .to_str()
                .unwrap()
                .to_string()
        };
        assert!(auth(0).starts_with("Bearer ey"));
        assert_eq!(auth(0), auth(1), "the provider token is reused");
    }

    #[tokio::test]
    async fn sandbox_tokens_use_the_sandbox_gateway() {
        let server = MockServer::start().await;
        Mock::given(path(format!("/sandbox/3/device/{TOKEN}")))
            .respond_with(ResponseTemplate::new(200))
            .expect(1)
            .mount(&server)
            .await;
        let client = ApnsClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
        client
            .send(TOKEN, ApnsEnvironment::Sandbox, &push())
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn maps_apns_errors() {
        for (status, reason, expected) in [
            (410, "Unregistered", DeliveryError::Gone),
            (400, "BadDeviceToken", DeliveryError::Gone),
            (403, "InvalidProviderToken", DeliveryError::Misconfigured),
            (429, "TooManyRequests", DeliveryError::Unavailable {
                retry_after_secs: None,
            }),
            (
                413,
                "PayloadTooLarge",
                DeliveryError::Rejected("PayloadTooLarge".into()),
            ),
        ] {
            let server = MockServer::start().await;
            Mock::given(method("POST"))
                .respond_with(
                    ResponseTemplate::new(status)
                        .set_body_json(serde_json::json!({ "reason": reason })),
                )
                .mount(&server)
                .await;
            let client = ApnsClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
            assert_eq!(
                client
                    .send(TOKEN, ApnsEnvironment::Production, &push())
                    .await,
                Err(expected),
                "status {status}"
            );
        }
    }
}
