//! Firebase Cloud Messaging HTTP v1 client.
//!
//! Pushes are data-only, high priority messages carrying the ciphertext in
//! `data.p`, so Android hands them to the app's messaging service, which
//! decrypts and shows the notification. Google only sees the ciphertext.

use {
    crate::delivery::{DeliveryError, Push},
    antre_push_protocol::Urgency,
    jsonwebtoken::{Algorithm, EncodingKey, Header},
    serde::{Deserialize, Serialize},
    std::{
        fmt,
        time::{Duration, Instant},
    },
    time::OffsetDateTime,
    tokio::sync::Mutex,
};

pub const API_BASE: &str = "https://fcm.googleapis.com";
const SCOPE: &str = "https://www.googleapis.com/auth/firebase.messaging";
const ASSERTION_LIFETIME_SECS: i64 = 3_600;
/// Refresh the access token this long before Google says it expires.
const ACCESS_TOKEN_MARGIN: Duration = Duration::from_secs(60);

/// The fields of a Google service account JSON key the relay needs.
#[derive(Clone, Deserialize)]
pub struct ServiceAccount {
    pub client_email: String,
    pub private_key: String,
    pub token_uri: String,
    pub project_id: String,
}

impl fmt::Debug for ServiceAccount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServiceAccount")
            .field("client_email", &self.client_email)
            .field("private_key", &"[REDACTED]")
            .field("token_uri", &self.token_uri)
            .field("project_id", &self.project_id)
            .finish()
    }
}

pub struct FcmConfig {
    pub service_account: ServiceAccount,
    pub api_base: String,
}

struct AccessToken {
    value: String,
    expires: Instant,
}

pub struct FcmClient {
    http: reqwest::Client,
    key: EncodingKey,
    client_email: String,
    token_uri: String,
    send_url: String,
    access_token: Mutex<Option<AccessToken>>,
}

#[derive(Serialize)]
struct AssertionClaims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    iat: i64,
    exp: i64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
}

#[derive(Deserialize, Default)]
struct FcmErrorBody {
    #[serde(default)]
    error: FcmError,
}

#[derive(Deserialize, Default)]
struct FcmError {
    #[serde(default)]
    status: String,
    #[serde(default)]
    details: Vec<FcmErrorDetail>,
}

#[derive(Deserialize)]
struct FcmErrorDetail {
    #[serde(rename = "errorCode", default)]
    error_code: String,
}

impl FcmClient {
    pub fn new(config: FcmConfig, http: reqwest::Client) -> anyhow::Result<Self> {
        let account = config.service_account;
        let key = EncodingKey::from_rsa_pem(account.private_key.as_bytes())
            .map_err(|error| anyhow::anyhow!("invalid FCM service account key: {error}"))?;
        anyhow::ensure!(!account.project_id.is_empty(), "FCM project_id is required");
        Ok(Self {
            http,
            key,
            client_email: account.client_email,
            token_uri: account.token_uri,
            send_url: format!(
                "{}/v1/projects/{}/messages:send",
                config.api_base.trim_end_matches('/'),
                account.project_id
            ),
            access_token: Mutex::new(None),
        })
    }

    async fn access_token(&self) -> Result<String, DeliveryError> {
        let mut cached = self.access_token.lock().await;
        if let Some(token) = cached.as_ref()
            && Instant::now() < token.expires
        {
            return Ok(token.value.clone());
        }
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let claims = AssertionClaims {
            iss: &self.client_email,
            scope: SCOPE,
            aud: &self.token_uri,
            iat: now,
            exp: now + ASSERTION_LIFETIME_SECS,
        };
        let assertion = jsonwebtoken::encode(&Header::new(Algorithm::RS256), &claims, &self.key)
            .map_err(|error| {
                tracing::error!(%error, "cannot sign FCM assertion");
                DeliveryError::Misconfigured
            })?;
        let response = self
            .http
            .post(&self.token_uri)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .send()
            .await
            .map_err(DeliveryError::network)?;
        let status = response.status();
        if status.is_server_error() {
            return Err(DeliveryError::unavailable(response.headers()));
        }
        if !status.is_success() {
            tracing::warn!(%status, "Google refused the FCM service account");
            return Err(DeliveryError::Misconfigured);
        }
        let token: TokenResponse = response.json().await.map_err(|error| {
            tracing::warn!(%error, "unreadable Google token response");
            DeliveryError::Unavailable {
                retry_after_secs: None,
            }
        })?;
        let lifetime = Duration::from_secs(token.expires_in).saturating_sub(ACCESS_TOKEN_MARGIN);
        *cached = Some(AccessToken {
            value: token.access_token.clone(),
            expires: Instant::now() + lifetime,
        });
        Ok(token.access_token)
    }

    async fn forget_access_token(&self) {
        *self.access_token.lock().await = None;
    }

    pub async fn send(
        &self,
        registration_token: &str,
        push: &Push<'_>,
    ) -> Result<(), DeliveryError> {
        let priority = match push.urgency {
            Urgency::High => "high",
            Urgency::Normal => "normal",
        };
        let mut android = serde_json::json!({
            "priority": priority,
            "ttl": format!("{}s", push.ttl_secs),
        });
        if let Some(collapse_id) = push.collapse_id {
            android["collapse_key"] = collapse_id.into();
        }
        let message = serde_json::json!({
            "message": {
                "token": registration_token,
                "data": { "p": push.ciphertext },
                "android": android,
            }
        });
        let response = self
            .http
            .post(&self.send_url)
            .bearer_auth(self.access_token().await?)
            .json(&message)
            .send()
            .await
            .map_err(DeliveryError::network)?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let headers = response.headers().clone();
        let body = response.json::<FcmErrorBody>().await.unwrap_or_default();
        let unregistered = body
            .error
            .details
            .iter()
            .any(|detail| detail.error_code == "UNREGISTERED");
        Err(match status.as_u16() {
            404 => DeliveryError::Gone,
            _ if unregistered => DeliveryError::Gone,
            401 | 403 => {
                self.forget_access_token().await;
                tracing::warn!(%status, "FCM refused the relay's access token");
                DeliveryError::Misconfigured
            },
            429 | 500 | 503 => DeliveryError::unavailable(&headers),
            _ => DeliveryError::Rejected(body.error.status),
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(crate) mod tests {
    use {
        super::*,
        aws_lc_rs::{
            encoding::AsDer,
            rsa::{KeyPair, KeySize},
        },
        base64::{Engine, engine::general_purpose::STANDARD},
        std::sync::OnceLock,
        wiremock::{
            Mock, MockServer, ResponseTemplate,
            matchers::{body_string_contains, header, method, path},
        },
    };

    fn rsa_pem() -> &'static str {
        static PEM: OnceLock<String> = OnceLock::new();
        PEM.get_or_init(|| {
            let key = KeyPair::generate(KeySize::Rsa2048).unwrap();
            let der: aws_lc_rs::encoding::Pkcs8V1Der = key.as_der().unwrap();
            let encoded = STANDARD.encode(der.as_ref());
            let lines: Vec<&str> = encoded
                .as_bytes()
                .chunks(64)
                .map(|chunk| std::str::from_utf8(chunk).unwrap())
                .collect();
            format!(
                "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
                lines.join("\n")
            )
        })
    }

    pub(crate) fn config(server: &str) -> FcmConfig {
        FcmConfig {
            service_account: ServiceAccount {
                client_email: "relay@antre-test.iam.gserviceaccount.com".into(),
                private_key: rsa_pem().to_string(),
                token_uri: format!("{server}/token"),
                project_id: "antre-test".into(),
            },
            api_base: server.to_string(),
        }
    }

    pub(crate) async fn mount_token(server: &MockServer) {
        Mock::given(method("POST"))
            .and(path("/token"))
            .and(body_string_contains("grant_type=urn"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "access_token": "ya29.test",
                "expires_in": 3600,
                "token_type": "Bearer"
            })))
            .mount(server)
            .await;
    }

    fn push() -> Push<'static> {
        Push {
            ciphertext: "Y2lwaGVy",
            ttl_secs: 120,
            urgency: Urgency::Normal,
            collapse_id: Some("chat-1"),
        }
    }

    #[test]
    fn debug_redacts_the_private_key() {
        let account = config("http://localhost").service_account;
        let debug = format!("{account:?}");
        assert!(debug.contains("[REDACTED]"));
        assert!(!debug.contains("PRIVATE KEY"));
    }

    #[tokio::test]
    async fn exchanges_the_service_account_and_sends_a_data_message() {
        let server = MockServer::start().await;
        mount_token(&server).await;
        Mock::given(method("POST"))
            .and(path("/v1/projects/antre-test/messages:send"))
            .and(header("authorization", "Bearer ya29.test"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "name": "projects/antre-test/messages/1"
            })))
            .expect(2)
            .mount(&server)
            .await;
        let client = FcmClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
        client.send("device-token", &push()).await.unwrap();
        client.send("device-token", &push()).await.unwrap();

        let requests = server.received_requests().await.unwrap();
        let token_requests = requests
            .iter()
            .filter(|request| request.url.path() == "/token")
            .count();
        assert_eq!(token_requests, 1, "the access token is cached");

        let token_request = &requests[0];
        let form = String::from_utf8(token_request.body.clone()).unwrap();
        let assertion = form.split("assertion=").nth(1).unwrap();
        assert_eq!(assertion.split('.').count(), 3, "assertion is a JWT");

        let send = requests
            .iter()
            .find(|request| request.url.path().ends_with("messages:send"))
            .unwrap();
        let body: serde_json::Value = serde_json::from_slice(&send.body).unwrap();
        assert_eq!(body["message"]["token"], "device-token");
        assert_eq!(body["message"]["data"]["p"], "Y2lwaGVy");
        assert_eq!(body["message"]["android"]["priority"], "normal");
        assert_eq!(body["message"]["android"]["ttl"], "120s");
        assert_eq!(body["message"]["android"]["collapse_key"], "chat-1");
        assert!(
            body["message"].get("notification").is_none(),
            "content must never be in a notification block"
        );
    }

    #[tokio::test]
    async fn maps_fcm_errors() {
        let unregistered = serde_json::json!({ "error": {
            "code": 400, "status": "INVALID_ARGUMENT",
            "details": [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", "errorCode": "UNREGISTERED" }]
        }});
        for (status, body, expected) in [
            (404, serde_json::json!({}), DeliveryError::Gone),
            (400, unregistered, DeliveryError::Gone),
            (
                400,
                serde_json::json!({ "error": { "status": "INVALID_ARGUMENT" } }),
                DeliveryError::Rejected("INVALID_ARGUMENT".into()),
            ),
            (401, serde_json::json!({}), DeliveryError::Misconfigured),
            (503, serde_json::json!({}), DeliveryError::Unavailable {
                retry_after_secs: None,
            }),
        ] {
            let server = MockServer::start().await;
            mount_token(&server).await;
            Mock::given(path("/v1/projects/antre-test/messages:send"))
                .respond_with(ResponseTemplate::new(status).set_body_json(body))
                .mount(&server)
                .await;
            let client = FcmClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
            assert_eq!(
                client.send("device-token", &push()).await,
                Err(expected),
                "status {status}"
            );
        }
    }

    #[tokio::test]
    async fn refused_service_account_is_a_relay_problem() {
        let server = MockServer::start().await;
        Mock::given(path("/token"))
            .respond_with(ResponseTemplate::new(400))
            .mount(&server)
            .await;
        let client = FcmClient::new(config(&server.uri()), reqwest::Client::new()).unwrap();
        assert_eq!(
            client.send("device-token", &push()).await,
            Err(DeliveryError::Misconfigured)
        );
    }
}
