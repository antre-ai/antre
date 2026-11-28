//! Push notifications.
//!
//! Browsers and desktop shells subscribe with Web Push and get pushes straight
//! from the daemon. Native devices register a [`PushDevice`] listing their
//! transports (Web Push, UnifiedPush, APNS, FCM) in fallback order; APNS, FCM
//! and relayed UnifiedPush go through the push relay. Every payload is
//! encrypted for the device (RFC 8291). See `docs/src/push-notifications.md`.

#[path = "push_client.rs"]
mod push_client;
#[path = "push_crypto.rs"]
mod push_crypto;
#[path = "push_devices.rs"]
mod push_devices;
#[path = "push_dispatch.rs"]
mod push_dispatch;
#[path = "push_order.rs"]
mod push_order;
#[path = "push_relay.rs"]
mod push_relay;
#[path = "push_store_io.rs"]
mod push_store_io;
#[path = "push_subscriptions.rs"]
mod push_subscriptions;

use {
    anyhow::{Context, Result},
    base64::Engine,
    chrono::{DateTime, Utc},
    futures::{StreamExt, stream},
    p256::{
        PublicKey, ecdsa::SigningKey, elliptic_curve::rand_core::OsRng, pkcs8::EncodePrivateKey,
    },
    serde::{Deserialize, Serialize},
    std::{
        collections::HashMap,
        path::PathBuf,
        sync::Arc,
        time::{Duration, Instant},
    },
    tokio::sync::{RwLock, Semaphore},
    tracing::{debug, error, info, warn},
    web_push::{
        ContentEncoding, SubscriptionInfo, Urgency, VapidSignatureBuilder, WebPushClient,
        WebPushError, WebPushMessageBuilder,
    },
};

use push_client::PinnedWebPushClient;
pub use {
    antre_push_protocol::{DeviceRegistration, PushTransport, TransportKind},
    push_devices::PushDevice,
    push_relay::RelaySettings,
};

/// How long a device's foreground presence report is trusted.
///
/// Clients heartbeat while focused, so this bounds how long a crashed or
/// force-quit client keeps suppressing its own notifications.
const PRESENCE_TTL: Duration = Duration::from_secs(120);

/// How long a push service should hold an undelivered message for an offline
/// device. Past this the notification is stale enough to not be worth showing.
const PUSH_TTL_SECONDS: u32 = 6 * 60 * 60;

const MAX_SUBSCRIPTIONS: usize = 100;
const MAX_ENDPOINT_LEN: usize = 2_048;
const MAX_P256DH_LEN: usize = 128;
const MAX_AUTH_LEN: usize = 64;
const MAX_USER_AGENT_LEN: usize = 512;
const MAX_IP_ADDRESS_LEN: usize = 64;
const MAX_CLIENT_ID_LEN: usize = 128;
const MAX_SESSION_KEY_LEN: usize = 512;
const MAX_PRESENCE_CLIENTS_PER_ENDPOINT: usize = 32;
const P256DH_KEY_LEN: usize = 65;
const AUTH_SECRET_LEN: usize = 16;
const FANOUT_CONCURRENCY: usize = 8;
const MAX_CONCURRENT_FANOUTS: usize = 4;
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
const FANOUT_TIMEOUT: Duration = Duration::from_secs(15);
const DNS_VALIDATION_TIMEOUT: Duration = Duration::from_secs(5);

/// A subscription was not safe or well-formed enough to retain.
#[derive(Debug, thiserror::Error)]
pub enum PushSubscriptionValidationError {
    #[error("invalid push subscription: {0}")]
    Invalid(String),
    #[error("push subscription limit reached ({MAX_SUBSCRIPTIONS})")]
    LimitReached,
    #[error("push subscription was revoked")]
    Revoked,
}

/// Outcome of an ordered client presence update.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PresenceUpdateResult {
    Recorded,
    UnknownEndpoint,
    Revoked,
    Stale,
    Invalid,
    TooManyClients,
}

/// Aggregate result of a push fanout.
#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct PushSendStats {
    pub targeted: usize,
    pub sent: usize,
    pub failed: usize,
    pub timed_out: usize,
    pub expired: usize,
    pub suppressed: usize,
    /// Native devices reached only through a later transport in their
    /// fallback order.
    pub fallbacks: usize,
}

impl PushSendStats {
    fn merge(self, other: Self) -> Self {
        Self {
            targeted: self.targeted + other.targeted,
            sent: self.sent + other.sent,
            failed: self.failed + other.failed,
            timed_out: self.timed_out + other.timed_out,
            expired: self.expired + other.expired,
            suppressed: self.suppressed + other.suppressed,
            fallbacks: self.fallbacks + other.fallbacks,
        }
    }
}

/// VAPID keys for push notifications.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VapidKeys {
    /// Base64 URL-safe encoded public key (for the browser).
    pub public_key: String,
    /// PEM-encoded private key (for signing).
    pub private_key_pem: String,
}

/// A push subscription from a browser.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushSubscription {
    /// The push endpoint URL.
    pub endpoint: String,
    /// The p256dh key (base64 URL-safe encoded).
    pub p256dh: String,
    /// The auth secret (base64 URL-safe encoded).
    pub auth: String,
    /// User agent string (for debugging).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    /// Client IP address.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ip_address: Option<String>,
    /// When the subscription was created.
    pub created_at: DateTime<Utc>,
}

/// Payload for a push notification.
#[derive(Debug, Clone, Serialize)]
pub struct PushPayload {
    /// Notification title.
    pub title: String,
    /// Notification body text.
    pub body: String,
    /// URL to open when clicked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Session key for deduplication.
    #[serde(rename = "sessionKey", skip_serializing_if = "Option::is_none")]
    pub session_key: Option<String>,
    /// Monotonic assistant message index within the session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order: Option<u64>,
    /// Unique id for this notification, so the service worker can tell a fresh
    /// notification apart from a redelivery of one it already showed.
    #[serde(rename = "notificationId")]
    pub notification_id: String,
    /// When the underlying event happened (ISO 8601).
    pub timestamp: DateTime<Utc>,
}

impl PushPayload {
    /// Build a payload, stamping it with a fresh id and the current time.
    #[must_use]
    pub fn new(
        title: impl Into<String>,
        body: impl Into<String>,
        url: Option<String>,
        session_key: Option<String>,
    ) -> Self {
        Self {
            title: title.into(),
            body: body.into(),
            url,
            session_key,
            order: None,
            notification_id: uuid::Uuid::new_v4().to_string(),
            timestamp: Utc::now(),
        }
    }

    /// Attach a monotonic per-session delivery order.
    #[must_use]
    pub fn with_order(mut self, order: u64) -> Self {
        self.order = Some(order);
        self
    }

    /// Collapse key for the push service.
    ///
    /// Messages sharing a topic supersede each other while the device is
    /// offline, so a phone that was away for an hour wakes to the latest
    /// message per session instead of a backlog of every one it missed.
    ///
    /// The Topic header is capped at 32 base64url characters, which is shorter
    /// than many session keys. Truncating the encoded key itself would make any
    /// two keys sharing a long prefix — `telegram:bot123:chat…`, or the nested
    /// project/session keys this app generates — collapse onto one another, so
    /// one chat would silently swallow another chat's pending notification.
    /// Hashing first keeps the whole key significant.
    fn topic(&self) -> Option<String> {
        use sha2::{Digest, Sha256};

        self.session_key.as_ref().map(|key| {
            let digest = Sha256::digest(key.as_bytes());
            let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest);
            // 32 base64url chars of SHA-256 keeps 192 bits — collisions are not
            // a practical concern.
            encoded.chars().take(32).collect()
        })
    }
}

/// What a subscribed device reported it is currently looking at.
#[derive(Debug, Clone)]
struct Presence {
    /// The session on screen, if the app is in the foreground.
    session_key: Option<String>,
    /// Whether the app is visible and focused.
    visible: bool,
    /// When the report arrived, used to expire stale presence.
    reported_at: Instant,
    /// Monotonically increasing sequence number from this client.
    sequence: Option<u64>,
}

impl Presence {
    /// True when this device is actively watching `session_key` right now.
    fn is_watching(&self, session_key: &str) -> bool {
        self.visible
            && self.reported_at.elapsed() < PRESENCE_TTL
            && self.session_key.as_deref() == Some(session_key)
    }
}

/// Stored push data (VAPID keys + subscriptions).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PushStore {
    #[serde(skip_serializing_if = "Option::is_none")]
    vapid: Option<VapidKeys>,
    #[serde(default)]
    subscriptions: Vec<PushSubscription>,
    #[serde(default)]
    revoked_endpoints: Vec<RevokedEndpoint>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    devices: Vec<PushDevice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relay_credentials: Option<push_relay::RelayCredentials>,
}

impl PushStore {
    fn is_revoked(&self, endpoint: &str, replaces: Option<&str>) -> bool {
        self.revoked_endpoints.iter().any(|revoked| {
            revoked.endpoint == endpoint || replaces == Some(revoked.endpoint.as_str())
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RevokedEndpoint {
    endpoint: String,
    revoked_at: DateTime<Utc>,
}

/// Push notification service.
pub struct PushService {
    store: RwLock<PushStore>,
    store_path: PathBuf,
    client: Box<dyn WebPushClient + Send + Sync>,
    /// Foreground leases per endpoint and client. In-memory only — presence is
    /// meaningless across a restart because every client reconnects anyway.
    presence: RwLock<HashMap<String, HashMap<String, Presence>>>,
    send_timeout: Duration,
    fanout_timeout: Duration,
    fanout_slots: Semaphore,
    ordered_deliveries: push_order::OrderedDeliveryGates,
    relay: Option<push_relay::RelayClient>,
}

fn invalid_subscription(message: impl Into<String>) -> PushSubscriptionValidationError {
    PushSubscriptionValidationError::Invalid(message.into())
}

fn validate_bounded_field(
    name: &str,
    value: &str,
    max_len: usize,
) -> std::result::Result<(), PushSubscriptionValidationError> {
    if value.is_empty() {
        return Err(invalid_subscription(format!("{name} must not be empty")));
    }
    if value.len() > max_len {
        return Err(invalid_subscription(format!(
            "{name} exceeds the {max_len}-byte limit"
        )));
    }
    Ok(())
}

fn validate_endpoint(
    endpoint: &str,
) -> std::result::Result<url::Url, PushSubscriptionValidationError> {
    validate_bounded_field("endpoint", endpoint, MAX_ENDPOINT_LEN)?;
    let parsed = url::Url::parse(endpoint).map_err(|error| {
        invalid_subscription(format!("endpoint is not an absolute URL: {error}"))
    })?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err(invalid_subscription(
            "endpoint must be an absolute HTTPS URL",
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(invalid_subscription(
            "endpoint must not contain embedded credentials",
        ));
    }
    if parsed.fragment().is_some() {
        return Err(invalid_subscription("endpoint must not contain a fragment"));
    }

    // web-push's VAPID signer unwraps the parsed URI's scheme and host. Check
    // the exact URI parser it uses before the subscription can be retained.
    let uri = endpoint
        .parse::<http::Uri>()
        .map_err(|_| invalid_subscription("endpoint is not a valid HTTP URI"))?;
    if uri.scheme_str() != Some("https") || uri.host().is_none() {
        return Err(invalid_subscription(
            "endpoint must be an absolute HTTPS URI",
        ));
    }
    Ok(parsed)
}

async fn validate_endpoint_destination(
    endpoint: &url::Url,
) -> std::result::Result<(), PushSubscriptionValidationError> {
    tokio::time::timeout(
        DNS_VALIDATION_TIMEOUT,
        antre_common::ssrf::ssrf_check(endpoint, &[]),
    )
    .await
    .map_err(|_| invalid_subscription("endpoint DNS resolution timed out"))?
    .map_err(|error| invalid_subscription(error.to_string()))
}

fn prune_presence(presence: &mut HashMap<String, HashMap<String, Presence>>) {
    presence.retain(|_, clients| {
        clients.retain(|_, lease| lease.reported_at.elapsed() < PRESENCE_TTL);
        !clients.is_empty()
    });
}

fn is_expired_endpoint_error(error: &anyhow::Error) -> bool {
    matches!(
        error.downcast_ref::<WebPushError>(),
        Some(WebPushError::EndpointNotFound(_) | WebPushError::EndpointNotValid(_))
    )
}

fn same_subscription_material(current: &PushSubscription, attempted: &PushSubscription) -> bool {
    current.endpoint == attempted.endpoint
        && current.p256dh == attempted.p256dh
        && current.auth == attempted.auth
}

impl PushService {
    /// Create a new push service, loading or generating VAPID keys.
    pub async fn new(data_dir: &std::path::Path) -> Result<Arc<Self>> {
        Self::new_with_relay(data_dir, None).await
    }

    /// Create the service with a push relay for APNS, FCM and relayed
    /// UnifiedPush devices.
    pub async fn new_with_relay(
        data_dir: &std::path::Path,
        relay: Option<RelaySettings>,
    ) -> Result<Arc<Self>> {
        let client: Box<dyn WebPushClient + Send + Sync> = Box::new(PinnedWebPushClient);
        Self::build(data_dir, client, SEND_TIMEOUT, FANOUT_TIMEOUT, relay).await
    }

    #[cfg(test)]
    async fn new_with_client(
        data_dir: &std::path::Path,
        client: Box<dyn WebPushClient + Send + Sync>,
        send_timeout: Duration,
        fanout_timeout: Duration,
    ) -> Result<Arc<Self>> {
        Self::build(data_dir, client, send_timeout, fanout_timeout, None).await
    }

    async fn build(
        data_dir: &std::path::Path,
        client: Box<dyn WebPushClient + Send + Sync>,
        send_timeout: Duration,
        fanout_timeout: Duration,
        relay: Option<RelaySettings>,
    ) -> Result<Arc<Self>> {
        let store_path = data_dir.join("push.json");
        let store = push_store_io::load(&store_path).await?;
        let relay = relay.map(push_relay::RelayClient::new).transpose()?;

        let service = Arc::new(Self {
            store: RwLock::new(store),
            store_path,
            client,
            presence: RwLock::new(HashMap::new()),
            send_timeout,
            fanout_timeout,
            fanout_slots: Semaphore::new(MAX_CONCURRENT_FANOUTS),
            ordered_deliveries: push_order::OrderedDeliveryGates::default(),
            relay,
        });

        // Generate VAPID keys if not present.
        if service.store.read().await.vapid.is_none() {
            service.generate_vapid_keys().await?;
        }

        Ok(service)
    }

    /// Generate new VAPID keys and save them.
    async fn generate_vapid_keys(&self) -> Result<()> {
        info!("Generating new VAPID keys for push notifications");

        // Generate a new ECDSA P-256 key pair.
        let signing_key = SigningKey::random(&mut OsRng);
        let public_key = PublicKey::from(signing_key.verifying_key());

        // Get the public key in uncompressed point format and encode as base64 URL-safe.
        let public_key_bytes = public_key.to_sec1_bytes();
        let public_key_b64 =
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&public_key_bytes);

        // Get the private key as PEM.
        let private_key_pem = signing_key
            .to_pkcs8_pem(p256::pkcs8::LineEnding::LF)
            .context("Failed to encode private key as PEM")?;

        let keys = VapidKeys {
            public_key: public_key_b64,
            private_key_pem: private_key_pem.to_string(),
        };

        let mut store = self.store.write().await;
        let mut candidate = store.clone();
        candidate.vapid = Some(keys);
        self.commit_store(&mut store, candidate).await?;
        info!("VAPID keys generated and saved");
        Ok(())
    }

    /// Get the VAPID public key for clients.
    pub async fn vapid_public_key(&self) -> Option<String> {
        self.store
            .read()
            .await
            .vapid
            .as_ref()
            .map(|v| v.public_key.clone())
    }

    /// Validate all attacker-controlled subscription data before retaining it.
    pub async fn validate_subscription(
        sub: &PushSubscription,
    ) -> std::result::Result<(), PushSubscriptionValidationError> {
        let endpoint = Self::validate_subscription_shape(sub)?;
        validate_endpoint_destination(&endpoint).await?;
        Ok(())
    }

    fn validate_subscription_shape(
        sub: &PushSubscription,
    ) -> std::result::Result<url::Url, PushSubscriptionValidationError> {
        let endpoint = validate_endpoint(&sub.endpoint)?;
        validate_bounded_field("p256dh", &sub.p256dh, MAX_P256DH_LEN)?;
        validate_bounded_field("auth", &sub.auth, MAX_AUTH_LEN)?;
        if let Some(user_agent) = &sub.user_agent {
            validate_bounded_field("user_agent", user_agent, MAX_USER_AGENT_LEN)?;
        }
        if let Some(ip_address) = &sub.ip_address {
            validate_bounded_field("ip_address", ip_address, MAX_IP_ADDRESS_LEN)?;
        }

        let p256dh = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(&sub.p256dh)
            .map_err(|_| invalid_subscription("p256dh must be unpadded base64url"))?;
        if p256dh.len() != P256DH_KEY_LEN
            || p256dh.first() != Some(&0x04)
            || PublicKey::from_sec1_bytes(&p256dh).is_err()
        {
            return Err(invalid_subscription(
                "p256dh must be a valid 65-byte uncompressed P-256 public key",
            ));
        }

        let auth = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(&sub.auth)
            .map_err(|_| invalid_subscription("auth must be unpadded base64url"))?;
        if auth.len() != AUTH_SECRET_LEN {
            return Err(invalid_subscription("auth must decode to a 16-byte secret"));
        }

        Ok(endpoint)
    }

    async fn commit_store(&self, store: &mut PushStore, candidate: PushStore) -> Result<()> {
        push_store_io::save(&self.store_path, &candidate).await?;
        *store = candidate;
        Ok(())
    }

    /// Record what a device is currently looking at.
    ///
    /// Unknown endpoints are ignored so an unsubscribed or spoofed endpoint
    /// cannot grow the presence map without bound.
    pub async fn record_presence(
        &self,
        endpoint: &str,
        client_id: &str,
        sequence: Option<u64>,
        session_key: Option<String>,
        visible: bool,
    ) -> PresenceUpdateResult {
        if endpoint.len() > MAX_ENDPOINT_LEN
            || client_id.is_empty()
            || client_id.len() > MAX_CLIENT_ID_LEN
            || session_key
                .as_ref()
                .is_some_and(|key| key.len() > MAX_SESSION_KEY_LEN)
        {
            return PresenceUpdateResult::Invalid;
        }

        // Keep the store guard until the lease is written. Subscription
        // removal follows the same store -> presence lock order, so it cannot
        // remove an endpoint and then race with an already-authorized insert.
        let store = self.store.read().await;
        if !store
            .subscriptions
            .iter()
            .any(|subscription| subscription.endpoint == endpoint)
        {
            let endpoint_id = push_client::endpoint_identifier(endpoint);
            if store
                .revoked_endpoints
                .iter()
                .any(|revoked| revoked.endpoint == endpoint)
            {
                debug!(%endpoint_id, "ignoring presence for revoked push subscription");
                return PresenceUpdateResult::Revoked;
            }
            debug!(%endpoint_id, "ignoring presence for unknown push subscription");
            return PresenceUpdateResult::UnknownEndpoint;
        }

        self.record_lease(endpoint, client_id, sequence, session_key, visible)
            .await
    }

    /// Store a foreground lease under `key` (an endpoint, or a device's
    /// presence key). Callers check that the key belongs to a subscriber.
    async fn record_lease(
        &self,
        key: &str,
        client_id: &str,
        sequence: Option<u64>,
        session_key: Option<String>,
        visible: bool,
    ) -> PresenceUpdateResult {
        let mut presence = self.presence.write().await;
        prune_presence(&mut presence);
        let clients = presence.entry(key.to_string()).or_default();
        if sequence.is_some_and(|incoming| {
            clients
                .get(client_id)
                .and_then(|current| current.sequence)
                .is_some_and(|current| incoming <= current)
        }) {
            return PresenceUpdateResult::Stale;
        }
        if !clients.contains_key(client_id) && clients.len() >= MAX_PRESENCE_CLIENTS_PER_ENDPOINT {
            return PresenceUpdateResult::TooManyClients;
        }
        clients.insert(client_id.to_string(), Presence {
            session_key,
            visible,
            reported_at: Instant::now(),
            sequence,
        });
        PresenceUpdateResult::Recorded
    }

    /// Endpoints that reported themselves actively viewing `session_key`.
    async fn endpoints_watching(&self, session_key: &str) -> Vec<String> {
        let mut presence = self.presence.write().await;
        prune_presence(&mut presence);
        presence
            .iter()
            .filter(|(_, clients)| {
                clients
                    .values()
                    .any(|presence| presence.is_watching(session_key))
            })
            .map(|(endpoint, _)| endpoint.clone())
            .collect()
    }

    /// Get the number of active subscriptions.
    pub async fn subscription_count(&self) -> usize {
        self.store.read().await.subscriptions.len()
    }

    /// Get all subscriptions (for admin display).
    pub async fn list_subscriptions(&self) -> Vec<PushSubscription> {
        self.store.read().await.subscriptions.clone()
    }

    /// Send a push notification to every subscription that is not already
    /// looking at the session the notification is about.
    ///
    /// Returns the number of endpoints the push was accepted for. Devices
    /// suppressed by presence are not counted as sends.
    pub async fn send_to_all(&self, payload: &PushPayload) -> Result<usize> {
        Ok(self.send_to_all_with_stats(payload).await?.sent)
    }

    /// Send to all eligible browsers and devices and return aggregate
    /// delivery stats.
    pub async fn send_to_all_with_stats(&self, payload: &PushPayload) -> Result<PushSendStats> {
        let _ordered_delivery = if let (Some(session_key), Some(order)) =
            (payload.session_key.as_deref(), payload.order)
        {
            let Some(guard) = self.ordered_deliveries.start(session_key, order).await? else {
                debug!(session_key, order, "skipping stale push notification");
                return Ok(PushSendStats::default());
            };
            Some(guard)
        } else {
            None
        };

        let (browsers, devices) = tokio::join!(
            self.send_to_browsers(payload),
            self.send_to_devices(payload)
        );
        Ok(browsers?.merge(devices?))
    }

    async fn send_to_browsers(&self, payload: &PushPayload) -> Result<PushSendStats> {
        let (vapid, subscriptions) = {
            let store = self.store.read().await;
            (store.vapid.clone(), store.subscriptions.clone())
        };

        let Some(vapid) = vapid else {
            warn!("No VAPID keys configured, cannot send push notifications");
            return Ok(PushSendStats::default());
        };

        if subscriptions.is_empty() {
            debug!("No push subscriptions, skipping notification");
            return Ok(PushSendStats::default());
        }

        // Skip the device the user is reading this very message on.
        let watching = match payload.session_key.as_deref() {
            Some(key) => self.endpoints_watching(key).await,
            None => Vec::new(),
        };
        let suppressed = watching.len();
        let targets: Vec<PushSubscription> = subscriptions
            .into_iter()
            .filter(|sub| !watching.contains(&sub.endpoint))
            .collect();

        if targets.is_empty() {
            debug!(
                suppressed,
                "all subscribed devices are viewing this session, skipping push"
            );
            return Ok(PushSendStats {
                suppressed,
                ..PushSendStats::default()
            });
        }

        let payload_json = serde_json::to_vec(payload)?;
        let topic = payload.topic();
        let targeted = targets.len();
        let deadline = tokio::time::sleep(self.fanout_timeout);
        tokio::pin!(deadline);
        let _fanout_slot = tokio::select! {
            permit = self.fanout_slots.acquire() => match permit {
                Ok(permit) => permit,
                Err(error) => {
                    error!(%error, targeted, "push fanout semaphore closed");
                    return Ok(PushSendStats {
                        targeted,
                        failed: targeted,
                        suppressed,
                        ..PushSendStats::default()
                    });
                },
            },
            () = &mut deadline => {
                warn!(targeted, "push fanout timed out waiting for capacity");
                return Ok(PushSendStats {
                    targeted,
                    timed_out: targeted,
                    suppressed,
                    ..PushSendStats::default()
                });
            },
        };

        // Bound fanout and every individual send. The upstream web-push client
        // explicitly never times out, so an endpoint must not be able to hold
        // this completion path forever.
        let vapid = &vapid;
        let mut sends = Box::pin(
            stream::iter(targets.into_iter().map(|sub| {
                let topic = topic.clone();
                let payload_json = payload_json.as_slice();
                async move {
                    let result = tokio::time::timeout(
                        self.send_timeout,
                        self.send_to_subscription(vapid, &sub, payload_json, topic),
                    )
                    .await;
                    (sub, result)
                }
            }))
            .buffer_unordered(FANOUT_CONCURRENCY),
        );
        let mut results = Vec::with_capacity(targeted);
        loop {
            tokio::select! {
                result = sends.next() => {
                    let Some(result) = result else {
                        break;
                    };
                    results.push(result);
                },
                () = &mut deadline => {
                    break;
                },
            }
        }
        let fanout_timed_out = targeted.saturating_sub(results.len());

        let mut stats = PushSendStats {
            targeted,
            suppressed,
            timed_out: fanout_timed_out,
            ..PushSendStats::default()
        };
        let mut expired_subscriptions = Vec::new();
        for (subscription, result) in results {
            let endpoint_id = push_client::endpoint_identifier(&subscription.endpoint);
            match result {
                Ok(Ok(())) => stats.sent += 1,
                Ok(Err(e)) => {
                    // Match the typed error rather than sniffing the message for
                    // "410": the push service's wording is not an API contract.
                    if is_expired_endpoint_error(&e) {
                        info!(%endpoint_id, "push endpoint expired, removing subscription");
                        expired_subscriptions.push(subscription);
                        stats.expired += 1;
                    } else {
                        let error_kind = e
                            .downcast_ref::<WebPushError>()
                            .map(WebPushError::short_description)
                            .unwrap_or("push_error");
                        error!(%endpoint_id, error_kind, "Failed to send push notification");
                        stats.failed += 1;
                    }
                },
                Err(_) => {
                    warn!(%endpoint_id, timeout_secs = self.send_timeout.as_secs_f64(), "push notification send timed out");
                    stats.timed_out += 1;
                },
            }
        }

        // Clean up invalid subscriptions.
        if !expired_subscriptions.is_empty() {
            let mut store = self.store.write().await;
            let mut candidate = store.clone();
            let mut removed_endpoints = Vec::new();
            for expired in &expired_subscriptions {
                if let Some(index) = candidate
                    .subscriptions
                    .iter()
                    .position(|current| same_subscription_material(current, expired))
                {
                    candidate.subscriptions.remove(index);
                    removed_endpoints.push(expired.endpoint.clone());
                }
            }
            if !removed_endpoints.is_empty() {
                self.commit_store(&mut store, candidate).await?;
                let mut presence = self.presence.write().await;
                for endpoint in removed_endpoints {
                    presence.remove(&endpoint);
                }
            }
        }

        if stats.failed > 0 || stats.timed_out > 0 || stats.expired > 0 {
            warn!(
                targeted = stats.targeted,
                sent = stats.sent,
                failed = stats.failed,
                timed_out = stats.timed_out,
                expired = stats.expired,
                suppressed = stats.suppressed,
                "push notification fanout completed with partial delivery"
            );
        } else {
            debug!(
                targeted = stats.targeted,
                sent = stats.sent,
                suppressed = stats.suppressed,
                "push notification fanout completed"
            );
        }

        Ok(stats)
    }

    /// Send a push notification to a single subscription.
    async fn send_to_subscription(
        &self,
        vapid: &VapidKeys,
        sub: &PushSubscription,
        payload: &[u8],
        topic: Option<String>,
    ) -> Result<()> {
        // Re-check syntax and crypto before message construction. The custom
        // client performs the send-time DNS resolution and pins those exact
        // addresses into the actual HTTP request.
        Self::validate_subscription_shape(sub)?;
        let subscription_info = SubscriptionInfo {
            endpoint: sub.endpoint.clone(),
            keys: web_push::SubscriptionKeys {
                p256dh: sub.p256dh.clone(),
                auth: sub.auth.clone(),
            },
        };

        let sig_builder =
            VapidSignatureBuilder::from_pem(vapid.private_key_pem.as_bytes(), &subscription_info)?
                .build()?;

        let mut builder = WebPushMessageBuilder::new(&subscription_info);
        builder.set_payload(ContentEncoding::Aes128Gcm, payload);
        builder.set_vapid_signature(sig_builder);
        // Without a TTL some push services drop the message immediately when the
        // device is offline; without an urgency they may batch it for hours.
        builder.set_ttl(PUSH_TTL_SECONDS);
        builder.set_urgency(Urgency::High);
        if let Some(topic) = topic {
            builder.set_topic(topic);
        }

        let message = builder.build()?;
        self.client.send(message).await?;

        let endpoint_id = push_client::endpoint_identifier(&sub.endpoint);
        debug!(%endpoint_id, "Sent push notification");
        Ok(())
    }
}

/// Send a push notification to all subscribers.
pub async fn send_push_notification(
    push_service: &Arc<PushService>,
    title: &str,
    body: &str,
    url: Option<&str>,
    session_key: Option<&str>,
) -> Result<usize> {
    let payload = PushPayload::new(
        title,
        body,
        url.map(String::from),
        session_key.map(String::from),
    );

    push_service.send_to_all(&payload).await
}

/// Send an ordered push notification to all subscribers.
pub async fn send_ordered_push_notification(
    push_service: &Arc<PushService>,
    title: &str,
    body: &str,
    url: Option<&str>,
    session_key: Option<&str>,
    order: u64,
) -> Result<usize> {
    let payload = PushPayload::new(
        title,
        body,
        url.map(String::from),
        session_key.map(String::from),
    )
    .with_order(order);

    push_service.send_to_all(&payload).await
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "concurrency_tests.rs"]
mod concurrency_tests;

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "push_tests.rs"]
mod tests;

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "push_device_tests.rs"]
mod device_tests;
