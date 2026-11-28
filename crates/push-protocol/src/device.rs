//! Device registration: one record per device, whatever the transport.
//!
//! A device owns one Web Push key pair (`p256dh` + `auth`) used to encrypt
//! every payload, and lists its transports in fallback order: the daemon
//! tries the first one and moves to the next when it fails.

use {
    crate::{
        relay::RelayTarget,
        validate::{
            apns_token_error, decode_b64url, fcm_token_error, https_endpoint_error, is_identifier,
        },
    },
    serde::{Deserialize, Serialize},
    std::fmt,
};

pub const MAX_DEVICE_ID_LEN: usize = 64;
pub const MAX_LABEL_LEN: usize = 128;
/// One entry per transport kind at most.
pub const MAX_TRANSPORTS: usize = 4;
/// Uncompressed SEC1 P-256 point.
pub const P256DH_KEY_LEN: usize = 65;
pub const AUTH_SECRET_LEN: usize = 16;

/// How a notification reaches a device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum PushTransport {
    /// Standard Web Push (RFC 8030), sent by the daemon itself. Used by
    /// browsers, the PWA and desktop shells.
    WebPush { endpoint: String },
    /// UnifiedPush endpoint from a distributor such as ntfy. The endpoint
    /// speaks Web Push, so the daemon can reach it directly or through the
    /// relay.
    UnifiedPush {
        endpoint: String,
        #[serde(default)]
        route: UnifiedPushRoute,
    },
    /// Apple Push Notification service device token, sent through the relay.
    Apns {
        token: String,
        #[serde(default)]
        environment: ApnsEnvironment,
    },
    /// Firebase Cloud Messaging registration token, sent through the relay.
    Fcm { token: String },
}

/// Transport discriminant, for logs, stats and fallback bookkeeping.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransportKind {
    WebPush,
    UnifiedPush,
    Apns,
    Fcm,
}

impl TransportKind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::WebPush => "web_push",
            Self::UnifiedPush => "unified_push",
            Self::Apns => "apns",
            Self::Fcm => "fcm",
        }
    }
}

impl fmt::Display for TransportKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Who delivers to a UnifiedPush endpoint.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UnifiedPushRoute {
    /// The daemon posts to the endpoint with its own VAPID signature.
    #[default]
    Direct,
    /// The relay posts to the endpoint, hiding the daemon's address from the
    /// distributor. No VAPID signature is attached.
    Relay,
}

/// APNS gateway the token was issued for.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApnsEnvironment {
    #[default]
    Production,
    /// Development builds signed with a development provisioning profile.
    Sandbox,
}

impl PushTransport {
    #[must_use]
    pub fn kind(&self) -> TransportKind {
        match self {
            Self::WebPush { .. } => TransportKind::WebPush,
            Self::UnifiedPush { .. } => TransportKind::UnifiedPush,
            Self::Apns { .. } => TransportKind::Apns,
            Self::Fcm { .. } => TransportKind::Fcm,
        }
    }

    /// The Web Push endpoint the daemon posts to itself, when this transport
    /// does not go through the relay.
    #[must_use]
    pub fn direct_endpoint(&self) -> Option<&str> {
        match self {
            Self::WebPush { endpoint }
            | Self::UnifiedPush {
                endpoint,
                route: UnifiedPushRoute::Direct,
            } => Some(endpoint),
            _ => None,
        }
    }

    /// What to ask the relay for, when this transport goes through it.
    #[must_use]
    pub fn relay_target(&self) -> Option<RelayTarget> {
        match self {
            Self::WebPush { .. }
            | Self::UnifiedPush {
                route: UnifiedPushRoute::Direct,
                ..
            } => None,
            Self::UnifiedPush { endpoint, .. } => Some(RelayTarget::UnifiedPush {
                endpoint: endpoint.clone(),
            }),
            Self::Apns { token, environment } => Some(RelayTarget::Apns {
                token: token.clone(),
                environment: *environment,
            }),
            Self::Fcm { token } => Some(RelayTarget::Fcm {
                token: token.clone(),
            }),
        }
    }

    fn validate(&self) -> Result<(), DeviceValidationError> {
        let error = match self {
            Self::WebPush { endpoint } | Self::UnifiedPush { endpoint, .. } => {
                https_endpoint_error(endpoint)
            },
            Self::Apns { token, .. } => apns_token_error(token),
            Self::Fcm { token } => fcm_token_error(token),
        };
        match error {
            Some(reason) => Err(DeviceValidationError::Transport {
                kind: self.kind(),
                reason,
            }),
            None => Ok(()),
        }
    }
}

/// The device's Web Push encryption keys (RFC 8291), unpadded base64url.
///
/// The private half never leaves the device. The same keys serve every
/// transport, so the device decrypts the same way whichever one delivered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceKeys {
    /// Uncompressed P-256 public key (65 bytes).
    pub p256dh: String,
    /// Authentication secret (16 bytes).
    pub auth: String,
}

impl DeviceKeys {
    /// Decoded `(p256dh, auth)` after structural checks. Point validity on
    /// the curve is checked by the daemon, which has the curve arithmetic.
    pub fn decode(&self) -> Result<(Vec<u8>, Vec<u8>), DeviceValidationError> {
        let p256dh = decode_b64url(&self.p256dh)
            .filter(|key| key.len() == P256DH_KEY_LEN && key.first() == Some(&0x04))
            .ok_or(DeviceValidationError::Keys(
                "p256dh must be a 65-byte uncompressed P-256 key in unpadded base64url",
            ))?;
        let auth = decode_b64url(&self.auth)
            .filter(|secret| secret.len() == AUTH_SECRET_LEN)
            .ok_or(DeviceValidationError::Keys(
                "auth must be a 16-byte secret in unpadded base64url",
            ))?;
        Ok((p256dh, auth))
    }
}

/// Informational platform tag, shown in settings.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DevicePlatform {
    Ios,
    Android,
    Macos,
    Windows,
    Linux,
    Web,
    #[default]
    Other,
}

/// What a client sends to register (or update) a device.
///
/// Registering again with the same `id` replaces the record, which is how a
/// client rotates a token or changes its fallback order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceRegistration {
    /// Stable identifier chosen by the client (`[A-Za-z0-9_-]`, max 64).
    pub id: String,
    /// Name shown in settings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default)]
    pub platform: DevicePlatform,
    pub keys: DeviceKeys,
    /// Transports in fallback order, one per kind.
    pub transports: Vec<PushTransport>,
}

impl DeviceRegistration {
    /// Structural validation of everything the client controls.
    pub fn validate(&self) -> Result<(), DeviceValidationError> {
        if !is_identifier(&self.id, MAX_DEVICE_ID_LEN) {
            return Err(DeviceValidationError::Id);
        }
        if let Some(label) = &self.label
            && (label.len() > MAX_LABEL_LEN || label.chars().any(char::is_control))
        {
            return Err(DeviceValidationError::Label);
        }
        self.keys.decode()?;
        if self.transports.is_empty() {
            return Err(DeviceValidationError::NoTransport);
        }
        if self.transports.len() > MAX_TRANSPORTS {
            return Err(DeviceValidationError::TooManyTransports);
        }
        for (index, transport) in self.transports.iter().enumerate() {
            if self.transports[..index]
                .iter()
                .any(|earlier| earlier.kind() == transport.kind())
            {
                return Err(DeviceValidationError::DuplicateTransport(transport.kind()));
            }
            transport.validate()?;
        }
        Ok(())
    }
}

/// A registration was refused.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DeviceValidationError {
    #[error("device id must be 1 to {MAX_DEVICE_ID_LEN} characters of [A-Za-z0-9_-]")]
    Id,
    #[error("label must be at most {MAX_LABEL_LEN} bytes without control characters")]
    Label,
    #[error("{0}")]
    Keys(&'static str),
    #[error("a device needs at least one transport")]
    NoTransport,
    #[error("a device has at most {MAX_TRANSPORTS} transports")]
    TooManyTransports,
    #[error("transport {0} is listed more than once")]
    DuplicateTransport(TransportKind),
    #[error("invalid {kind} transport: {reason}")]
    Transport {
        kind: TransportKind,
        reason: &'static str,
    },
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    };

    fn keys() -> DeviceKeys {
        let mut point = vec![0x04];
        point.extend([7_u8; 64]);
        DeviceKeys {
            p256dh: URL_SAFE_NO_PAD.encode(point),
            auth: URL_SAFE_NO_PAD.encode([1_u8; AUTH_SECRET_LEN]),
        }
    }

    fn registration(transports: Vec<PushTransport>) -> DeviceRegistration {
        DeviceRegistration {
            id: "pixel-8".into(),
            label: Some("Pixel 8".into()),
            platform: DevicePlatform::Android,
            keys: keys(),
            transports,
        }
    }

    fn apns() -> PushTransport {
        PushTransport::Apns {
            token: "ab".repeat(32),
            environment: ApnsEnvironment::Production,
        }
    }

    fn fcm() -> PushTransport {
        PushTransport::Fcm {
            token: "fcm-token:APA91b".into(),
        }
    }

    fn unified(route: UnifiedPushRoute) -> PushTransport {
        PushTransport::UnifiedPush {
            endpoint: "https://ntfy.example.org/upABC?up=1".into(),
            route,
        }
    }

    #[test]
    fn json_shape_is_tagged_and_defaults_apply() {
        let parsed: DeviceRegistration = serde_json::from_value(serde_json::json!({
            "id": "phone",
            "keys": { "p256dh": keys().p256dh, "auth": keys().auth },
            "transports": [
                { "kind": "fcm", "token": "abc" },
                { "kind": "unified_push", "endpoint": "https://ntfy.example.org/x" },
                { "kind": "apns", "token": "ab".repeat(32) }
            ]
        }))
        .unwrap();
        assert_eq!(parsed.platform, DevicePlatform::Other);
        assert_eq!(parsed.transports[0].kind(), TransportKind::Fcm);
        assert_eq!(parsed.transports[1], PushTransport::UnifiedPush {
            endpoint: "https://ntfy.example.org/x".into(),
            route: UnifiedPushRoute::Direct,
        });
        assert_eq!(parsed.transports[2], PushTransport::Apns {
            token: "ab".repeat(32),
            environment: ApnsEnvironment::Production,
        });
        parsed.validate().unwrap();

        let value = serde_json::to_value(&parsed.transports[1]).unwrap();
        assert_eq!(value["kind"], "unified_push");
        assert_eq!(value["route"], "direct");
    }

    #[test]
    fn unknown_fields_and_transports_are_refused() {
        assert!(
            serde_json::from_value::<PushTransport>(
                serde_json::json!({ "kind": "sms", "number": "1" })
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<PushTransport>(
                serde_json::json!({ "kind": "fcm", "token": "a", "extra": 1 })
            )
            .is_err()
        );
    }

    #[test]
    fn valid_registration_with_every_transport() {
        registration(vec![
            fcm(),
            unified(UnifiedPushRoute::Relay),
            apns(),
            PushTransport::WebPush {
                endpoint: "https://fcm.googleapis.com/fcm/send/abc".into(),
            },
        ])
        .validate()
        .unwrap();
    }

    #[test]
    fn duplicate_and_empty_transport_lists_are_refused() {
        assert_eq!(
            registration(vec![]).validate(),
            Err(DeviceValidationError::NoTransport)
        );
        assert_eq!(
            registration(vec![fcm(), fcm()]).validate(),
            Err(DeviceValidationError::DuplicateTransport(
                TransportKind::Fcm
            ))
        );
        assert_eq!(
            registration(vec![
                unified(UnifiedPushRoute::Direct),
                unified(UnifiedPushRoute::Relay)
            ])
            .validate(),
            Err(DeviceValidationError::DuplicateTransport(
                TransportKind::UnifiedPush
            ))
        );
    }

    #[test]
    fn ids_labels_and_keys_are_checked() {
        let mut bad_id = registration(vec![fcm()]);
        bad_id.id = "../etc".into();
        assert_eq!(bad_id.validate(), Err(DeviceValidationError::Id));

        let mut bad_label = registration(vec![fcm()]);
        bad_label.label = Some("a\nb".into());
        assert_eq!(bad_label.validate(), Err(DeviceValidationError::Label));

        let mut bad_key = registration(vec![fcm()]);
        bad_key.keys.p256dh = URL_SAFE_NO_PAD.encode([4_u8; 33]);
        assert!(matches!(
            bad_key.validate(),
            Err(DeviceValidationError::Keys(_))
        ));

        let mut padded_auth = registration(vec![fcm()]);
        padded_auth.keys.auth = format!("{}==", padded_auth.keys.auth);
        assert!(matches!(
            padded_auth.validate(),
            Err(DeviceValidationError::Keys(_))
        ));
    }

    #[test]
    fn transport_values_are_checked() {
        for transport in [
            PushTransport::Apns {
                token: "zz".repeat(32),
                environment: ApnsEnvironment::Sandbox,
            },
            PushTransport::Apns {
                token: "abc".into(),
                environment: ApnsEnvironment::Production,
            },
            PushTransport::Fcm {
                token: "has space".into(),
            },
            PushTransport::Fcm { token: "".into() },
            PushTransport::WebPush {
                endpoint: "http://push.example.org/x".into(),
            },
            PushTransport::UnifiedPush {
                endpoint: "https://user:pw@ntfy.example.org/x".into(),
                route: UnifiedPushRoute::Direct,
            },
            PushTransport::UnifiedPush {
                endpoint: "https://ntfy.example.org/x#frag".into(),
                route: UnifiedPushRoute::Relay,
            },
        ] {
            let kind = transport.kind();
            assert!(
                matches!(
                    registration(vec![transport]).validate(),
                    Err(DeviceValidationError::Transport { kind: k, .. }) if k == kind
                ),
                "accepted an invalid {kind} transport"
            );
        }
    }

    #[test]
    fn routing_splits_direct_and_relay_transports() {
        let web = PushTransport::WebPush {
            endpoint: "https://push.example.org/a".into(),
        };
        assert_eq!(web.direct_endpoint(), Some("https://push.example.org/a"));
        assert!(web.relay_target().is_none());

        let direct = unified(UnifiedPushRoute::Direct);
        assert!(direct.direct_endpoint().is_some());
        assert!(direct.relay_target().is_none());

        let relayed = unified(UnifiedPushRoute::Relay);
        assert!(relayed.direct_endpoint().is_none());
        assert!(matches!(
            relayed.relay_target(),
            Some(RelayTarget::UnifiedPush { .. })
        ));

        assert!(matches!(
            apns().relay_target(),
            Some(RelayTarget::Apns { .. })
        ));
        assert!(matches!(
            fcm().relay_target(),
            Some(RelayTarget::Fcm { .. })
        ));
        assert!(fcm().direct_endpoint().is_none());
    }
}
