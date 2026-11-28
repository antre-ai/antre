//! Fan a notification out to native devices, walking each device's
//! transports in its fallback order.

use {
    super::{
        FANOUT_CONCURRENCY, PUSH_TTL_SECONDS, PushPayload, PushSendStats, PushService,
        PushSubscription, VapidKeys, is_expired_endpoint_error, push_crypto,
        push_devices::PushDevice, push_relay::RelayOutcome,
    },
    antre_push_protocol::{RelayPushRequest, TransportKind, Urgency},
    anyhow::Result,
    base64::Engine,
    futures::{StreamExt, stream},
    tracing::{debug, warn},
};

/// Result of one transport attempt.
enum Attempt {
    Sent,
    Gone,
    Failed,
}

enum DeviceOutcome {
    Sent { fallback: bool },
    Failed,
    TimedOut,
}

struct DeviceDelivery {
    id: String,
    outcome: DeviceOutcome,
    dead: Vec<TransportKind>,
}

/// What every attempt for one notification shares.
struct Prepared<'a> {
    payload: &'a PushPayload,
    vapid: Option<&'a VapidKeys>,
    direct_json: &'a [u8],
    relay_plaintext: &'a [u8],
}

impl PushService {
    pub(super) async fn send_to_devices(&self, payload: &PushPayload) -> Result<PushSendStats> {
        let (devices, vapid) = {
            let store = self.store.read().await;
            (store.devices.clone(), store.vapid.clone())
        };
        if devices.is_empty() {
            return Ok(PushSendStats::default());
        }

        let watching = match payload.session_key.as_deref() {
            Some(key) => self.endpoints_watching(key).await,
            None => Vec::new(),
        };
        let (suppressed, targets): (Vec<PushDevice>, Vec<PushDevice>) =
            devices.into_iter().partition(|device| {
                watching.contains(&PushDevice::presence_key(&device.registration.id))
            });
        let mut stats = PushSendStats {
            targeted: targets.len(),
            suppressed: suppressed.len(),
            ..PushSendStats::default()
        };
        if targets.is_empty() {
            return Ok(stats);
        }

        let direct_json = serde_json::to_vec(payload)?;
        let relay_plaintext = push_crypto::relay_plaintext(payload)?;
        let prepared = Prepared {
            payload,
            vapid: vapid.as_ref(),
            direct_json: &direct_json,
            relay_plaintext: &relay_plaintext,
        };
        let prepared = &prepared;
        let deliveries: Vec<DeviceDelivery> =
            stream::iter(targets.into_iter().map(|device| async move {
                let id = device.registration.id.clone();
                match tokio::time::timeout(self.fanout_timeout, self.deliver(&device, prepared))
                    .await
                {
                    Ok(delivery) => delivery,
                    Err(_) => DeviceDelivery {
                        id,
                        outcome: DeviceOutcome::TimedOut,
                        dead: Vec::new(),
                    },
                }
            }))
            .buffer_unordered(FANOUT_CONCURRENCY)
            .collect()
            .await;

        let mut dead = Vec::new();
        for delivery in deliveries {
            match delivery.outcome {
                DeviceOutcome::Sent { fallback } => {
                    stats.sent += 1;
                    stats.fallbacks += usize::from(fallback);
                },
                DeviceOutcome::TimedOut => stats.timed_out += 1,
                DeviceOutcome::Failed => stats.failed += 1,
            }
            dead.extend(
                delivery
                    .dead
                    .into_iter()
                    .map(|kind| (delivery.id.clone(), kind)),
            );
        }
        let removed = self.drop_transports(&dead).await?;
        // A device whose every transport is dead counts as expired, not
        // failed, like a browser subscription that answered 410.
        stats.expired += removed;
        stats.failed = stats.failed.saturating_sub(removed);
        Ok(stats)
    }

    async fn deliver(&self, device: &PushDevice, prepared: &Prepared<'_>) -> DeviceDelivery {
        let registration = &device.registration;
        let mut dead = Vec::new();
        for (index, transport) in registration.transports.iter().enumerate() {
            let attempt = if let Some(endpoint) = transport.direct_endpoint() {
                self.attempt_direct(device, endpoint, prepared).await
            } else if let Some(target) = transport.relay_target() {
                self.attempt_relay(device, target, prepared).await
            } else {
                Attempt::Failed
            };
            match attempt {
                Attempt::Sent => {
                    return DeviceDelivery {
                        id: registration.id.clone(),
                        outcome: DeviceOutcome::Sent {
                            fallback: index > 0,
                        },
                        dead,
                    };
                },
                Attempt::Gone => dead.push(transport.kind()),
                Attempt::Failed => {},
            }
        }
        DeviceDelivery {
            id: registration.id.clone(),
            outcome: DeviceOutcome::Failed,
            dead,
        }
    }

    async fn attempt_direct(
        &self,
        device: &PushDevice,
        endpoint: &str,
        prepared: &Prepared<'_>,
    ) -> Attempt {
        let Some(vapid) = prepared.vapid else {
            return Attempt::Failed;
        };
        let subscription = PushSubscription {
            endpoint: endpoint.to_string(),
            p256dh: device.registration.keys.p256dh.clone(),
            auth: device.registration.keys.auth.clone(),
            user_agent: None,
            ip_address: None,
            created_at: device.created_at,
        };
        match tokio::time::timeout(
            self.send_timeout,
            self.send_to_subscription(
                vapid,
                &subscription,
                prepared.direct_json,
                prepared.payload.topic(),
            ),
        )
        .await
        {
            Ok(Ok(())) => Attempt::Sent,
            Ok(Err(error)) if is_expired_endpoint_error(&error) => Attempt::Gone,
            Ok(Err(_)) | Err(_) => Attempt::Failed,
        }
    }

    async fn attempt_relay(
        &self,
        device: &PushDevice,
        target: antre_push_protocol::RelayTarget,
        prepared: &Prepared<'_>,
    ) -> Attempt {
        let Some(relay) = &self.relay else {
            debug!(transport = %target.kind(), "no push relay configured, trying the next transport");
            return Attempt::Failed;
        };
        let keys = &device.registration.keys;
        let ciphertext = match push_crypto::encrypt(keys, prepared.relay_plaintext) {
            Ok(ciphertext) => ciphertext,
            Err(error) => {
                warn!(%error, "cannot encrypt push for device");
                return Attempt::Failed;
            },
        };
        let collapse_id = prepared
            .payload
            .session_key
            .as_deref()
            .and_then(|session_key| push_crypto::collapse_id(keys, session_key).ok());
        let request = RelayPushRequest {
            target,
            ciphertext: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(ciphertext),
            ttl_secs: PUSH_TTL_SECONDS,
            urgency: Urgency::High,
            collapse_id,
        };
        match tokio::time::timeout(self.send_timeout, self.relay_send(relay, &request)).await {
            Ok(RelayOutcome::Sent) => Attempt::Sent,
            Ok(RelayOutcome::Gone) => Attempt::Gone,
            Ok(RelayOutcome::Failed(_)) | Err(_) => Attempt::Failed,
        }
    }
}
