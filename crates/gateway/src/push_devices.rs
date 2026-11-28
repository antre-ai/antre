//! Native device registry: one record per device, transports in fallback
//! order. Browser subscriptions keep their own list (`subscriptions`).

use {
    super::{
        MAX_SUBSCRIPTIONS, PresenceUpdateResult, PushService, PushSubscriptionValidationError,
        invalid_subscription, validate_endpoint, validate_endpoint_destination,
    },
    antre_push_protocol::{DeviceRegistration, TransportKind},
    anyhow::Result,
    chrono::{DateTime, Utc},
    p256::PublicKey,
    serde::{Deserialize, Serialize},
};

/// A registered native device.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushDevice {
    pub registration: DeviceRegistration,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl PushDevice {
    /// Key of this device's foreground leases in the presence map. Browser
    /// leases are keyed by endpoint URL, which can never start with this.
    pub(super) fn presence_key(id: &str) -> String {
        format!("device:{id}")
    }
}

fn validation_error(error: impl ToString) -> PushSubscriptionValidationError {
    invalid_subscription(error.to_string())
}

impl PushService {
    /// Register a device, or replace the one with the same id (new tokens,
    /// new fallback order).
    pub async fn register_device(&self, registration: DeviceRegistration) -> Result<PushDevice> {
        registration.validate().map_err(validation_error)?;
        let (p256dh, _) = registration.keys.decode().map_err(validation_error)?;
        if PublicKey::from_sec1_bytes(&p256dh).is_err() {
            return Err(invalid_subscription("p256dh is not a point on P-256").into());
        }
        for endpoint in registration
            .transports
            .iter()
            .filter_map(|transport| transport.direct_endpoint())
        {
            // The daemon itself posts to direct endpoints: same SSRF rules
            // as browser subscriptions. Relayed endpoints are the relay's
            // to check.
            let parsed = validate_endpoint(endpoint)?;
            validate_endpoint_destination(&parsed).await?;
        }

        let mut store = self.store.write().await;
        let mut candidate = store.clone();
        let now = Utc::now();
        let created_at = candidate
            .devices
            .iter()
            .find(|device| device.registration.id == registration.id)
            .map_or(now, |device| device.created_at);
        candidate
            .devices
            .retain(|device| device.registration.id != registration.id);
        if candidate.devices.len() >= MAX_SUBSCRIPTIONS {
            return Err(PushSubscriptionValidationError::LimitReached.into());
        }
        let device = PushDevice {
            registration,
            created_at,
            updated_at: now,
        };
        candidate.devices.push(device.clone());
        self.commit_store(&mut store, candidate).await?;
        tracing::info!(
            transports = ?device
                .registration
                .transports
                .iter()
                .map(|transport| transport.kind())
                .collect::<Vec<_>>(),
            "registered push device"
        );
        Ok(device)
    }

    /// Forget a device. Returns whether it existed.
    pub async fn remove_device(&self, id: &str) -> Result<bool> {
        let mut store = self.store.write().await;
        let mut candidate = store.clone();
        let before = candidate.devices.len();
        candidate
            .devices
            .retain(|device| device.registration.id != id);
        if candidate.devices.len() == before {
            return Ok(false);
        }
        self.commit_store(&mut store, candidate).await?;
        self.presence
            .write()
            .await
            .remove(&PushDevice::presence_key(id));
        tracing::info!("removed push device");
        Ok(true)
    }

    pub async fn list_devices(&self) -> Vec<PushDevice> {
        self.store.read().await.devices.clone()
    }

    /// Record what a registered device is looking at, so it is not pushed
    /// about the conversation it already shows.
    pub async fn record_device_presence(
        &self,
        id: &str,
        client_id: &str,
        sequence: Option<u64>,
        session_key: Option<String>,
        visible: bool,
    ) -> PresenceUpdateResult {
        if client_id.is_empty()
            || client_id.len() > super::MAX_CLIENT_ID_LEN
            || session_key
                .as_ref()
                .is_some_and(|key| key.len() > super::MAX_SESSION_KEY_LEN)
        {
            return PresenceUpdateResult::Invalid;
        }
        // Same store -> presence lock order as browser presence.
        let store = self.store.read().await;
        if !store
            .devices
            .iter()
            .any(|device| device.registration.id == id)
        {
            return PresenceUpdateResult::UnknownEndpoint;
        }
        let result = self
            .record_lease(
                &PushDevice::presence_key(id),
                client_id,
                sequence,
                session_key,
                visible,
            )
            .await;
        drop(store);
        result
    }

    /// Drop transports the platforms reported as dead, and devices left
    /// without any. Returns how many devices were removed.
    pub(super) async fn drop_transports(&self, dead: &[(String, TransportKind)]) -> Result<usize> {
        if dead.is_empty() {
            return Ok(0);
        }
        let mut store = self.store.write().await;
        let mut candidate = store.clone();
        for device in &mut candidate.devices {
            device.registration.transports.retain(|transport| {
                !dead
                    .iter()
                    .any(|(id, kind)| *id == device.registration.id && *kind == transport.kind())
            });
        }
        let removed: Vec<String> = candidate
            .devices
            .iter()
            .filter(|device| device.registration.transports.is_empty())
            .map(|device| device.registration.id.clone())
            .collect();
        candidate
            .devices
            .retain(|device| !device.registration.transports.is_empty());
        self.commit_store(&mut store, candidate).await?;
        if !removed.is_empty() {
            let mut presence = self.presence.write().await;
            for id in &removed {
                presence.remove(&PushDevice::presence_key(id));
            }
            tracing::info!(
                count = removed.len(),
                "removed push devices with no live transport"
            );
        }
        Ok(removed.len())
    }
}
