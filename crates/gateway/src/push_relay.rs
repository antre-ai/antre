//! Client for the push relay (`antre-courier`).
//!
//! The daemon registers once, keeps the bearer token the relay issues in
//! `push.json`, and registers again if the relay stops accepting it.

use {
    super::PushService,
    antre_push_protocol::{
        RegisterRequest, RegisterResponse, RelayErrorBody, RelayErrorCode, RelayPushRequest,
        relay::{PUSH_PATH, REGISTER_PATH},
    },
    anyhow::{Context, Result},
    secrecy::{ExposeSecret, SecretString},
    serde::{Deserialize, Serialize},
    std::{fmt, time::Duration},
    tracing::{debug, info, warn},
};

const RELAY_TIMEOUT: Duration = Duration::from_secs(10);

/// Where the relay is and how to register with it.
#[derive(Clone)]
pub struct RelaySettings {
    pub url: String,
    pub registration_key: Option<SecretString>,
}

impl fmt::Debug for RelaySettings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RelaySettings")
            .field("url", &self.url)
            .field(
                "registration_key",
                &self.registration_key.as_ref().map(|_| "[REDACTED]"),
            )
            .finish()
    }
}

impl RelaySettings {
    /// Settings from `[push.relay]`, when a relay is configured.
    #[must_use]
    pub fn from_config(config: &antre_config::schema::PushRelayConfig) -> Option<Self> {
        let url = config.url.as_deref()?.trim();
        (!url.is_empty()).then(|| Self {
            url: url.to_string(),
            registration_key: config.registration_key.clone(),
        })
    }
}

/// The token the relay issued to this daemon.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct RelayCredentials {
    relay_url: String,
    daemon_id: String,
    token: String,
}

impl fmt::Debug for RelayCredentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RelayCredentials")
            .field("relay_url", &self.relay_url)
            .field("daemon_id", &self.daemon_id)
            .field("token", &"[REDACTED]")
            .finish()
    }
}

/// What a relayed attempt means for the device's fallback order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum RelayOutcome {
    Sent,
    /// The platform says the token or endpoint is dead.
    Gone,
    /// Try the next transport.
    Failed(String),
}

enum PostOutcome {
    Done(RelayOutcome),
    Unauthorized,
}

pub(super) struct RelayClient {
    http: reqwest::Client,
    url: String,
    registration_key: Option<SecretString>,
    /// Token in use, loaded from the store on first need.
    credentials: tokio::sync::Mutex<Option<RelayCredentials>>,
}

impl RelayClient {
    pub(super) fn new(settings: RelaySettings) -> Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(RELAY_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            http,
            url: settings.url.trim_end_matches('/').to_string(),
            registration_key: settings.registration_key,
            credentials: tokio::sync::Mutex::new(None),
        })
    }

    async fn register(&self) -> Result<RelayCredentials> {
        let request = RegisterRequest {
            registration_key: self
                .registration_key
                .as_ref()
                .map(|key| key.expose_secret().to_owned()),
        };
        let response = self
            .http
            .post(format!("{}{REGISTER_PATH}", self.url))
            .json(&request)
            .send()
            .await
            .context("push relay unreachable")?;
        let status = response.status();
        if !status.is_success() {
            let code = response
                .json::<RelayErrorBody>()
                .await
                .map(|body| body.code)
                .ok();
            anyhow::bail!("push relay refused registration ({status}, {code:?})");
        }
        let registered: RegisterResponse = response
            .json()
            .await
            .context("unreadable push relay registration")?;
        info!(daemon_id = %registered.daemon_id, "registered with the push relay");
        Ok(RelayCredentials {
            relay_url: self.url.clone(),
            daemon_id: registered.daemon_id,
            token: registered.token,
        })
    }

    async fn post(&self, token: &str, request: &RelayPushRequest) -> PostOutcome {
        let response = match self
            .http
            .post(format!("{}{PUSH_PATH}", self.url))
            .bearer_auth(token)
            .json(request)
            .send()
            .await
        {
            Ok(response) => response,
            Err(_) => return PostOutcome::Done(RelayOutcome::Failed("relay unreachable".into())),
        };
        if response.status().is_success() {
            return PostOutcome::Done(RelayOutcome::Sent);
        }
        let status = response.status();
        let code = response
            .json::<RelayErrorBody>()
            .await
            .map(|body| body.code)
            .ok();
        match code {
            Some(RelayErrorCode::TargetGone) => PostOutcome::Done(RelayOutcome::Gone),
            Some(RelayErrorCode::Unauthorized) => PostOutcome::Unauthorized,
            Some(code) => PostOutcome::Done(RelayOutcome::Failed(format!("{code:?}"))),
            None => PostOutcome::Done(RelayOutcome::Failed(format!("relay answered {status}"))),
        }
    }
}

impl PushService {
    /// Current relay token. With `stale`, the caller saw that token refused:
    /// register again unless another task already did.
    async fn relay_token(&self, relay: &RelayClient, stale: Option<&str>) -> Result<String> {
        let mut cached = relay.credentials.lock().await;
        if cached.is_none() {
            *cached = self
                .store
                .read()
                .await
                .relay_credentials
                .clone()
                .filter(|credentials| credentials.relay_url == relay.url);
        }
        if let Some(credentials) = cached.as_ref()
            && stale != Some(credentials.token.as_str())
        {
            return Ok(credentials.token.clone());
        }

        let credentials = relay.register().await?;
        let mut store = self.store.write().await;
        let mut candidate = store.clone();
        candidate.relay_credentials = Some(credentials.clone());
        self.commit_store(&mut store, candidate).await?;
        let token = credentials.token.clone();
        *cached = Some(credentials);
        Ok(token)
    }

    /// Hand one encrypted push to the relay.
    pub(super) async fn relay_send(
        &self,
        relay: &RelayClient,
        request: &RelayPushRequest,
    ) -> RelayOutcome {
        let mut refused: Option<String> = None;
        for _ in 0..2 {
            let token = match self.relay_token(relay, refused.as_deref()).await {
                Ok(token) => token,
                Err(error) => {
                    warn!(%error, "push relay registration failed");
                    return RelayOutcome::Failed("relay registration failed".into());
                },
            };
            match relay.post(&token, request).await {
                PostOutcome::Done(outcome) => {
                    debug!(transport = %request.target.kind(), ?outcome, "relay push");
                    return outcome;
                },
                PostOutcome::Unauthorized => refused = Some(token),
            }
        }
        RelayOutcome::Failed("relay refused the daemon token".into())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn settings_come_from_config_only_when_a_url_is_set() {
        let mut config = antre_config::schema::PushRelayConfig::default();
        assert!(RelaySettings::from_config(&config).is_none());
        config.url = Some("  ".into());
        assert!(RelaySettings::from_config(&config).is_none());
        config.url = Some("https://push.example.org/".into());
        config.registration_key = Some(SecretString::from("invite"));
        let settings = RelaySettings::from_config(&config).unwrap();
        assert_eq!(settings.url, "https://push.example.org/");
        assert!(!format!("{settings:?}").contains("invite"));
        assert_eq!(
            RelayClient::new(settings).unwrap().url,
            "https://push.example.org"
        );
    }

    #[test]
    fn credentials_debug_hides_the_token() {
        let credentials = RelayCredentials {
            relay_url: "https://r".into(),
            daemon_id: "d".into(),
            token: "v1.secret".into(),
        };
        assert!(!format!("{credentials:?}").contains("v1.secret"));
    }
}
