//! HTTP API between a daemon and a push relay.
//!
//! - `POST /v1/daemons` with [`RegisterRequest`] returns a [`RegisterResponse`]
//!   holding the daemon's bearer token. No account, no stored state: the
//!   token is a MAC the relay can verify on its own.
//! - `POST /v1/push` with `Authorization: Bearer <token>` and a
//!   [`RelayPushRequest`] returns [`RelayPushResponse`] or a
//!   [`RelayErrorBody`].
//!
//! The relay only sees the target token or endpoint and an opaque
//! ciphertext. It never stores either.

use {
    crate::{
        device::ApnsEnvironment,
        validate::{
            apns_token_error, decode_b64url, fcm_token_error, https_endpoint_error, is_identifier,
        },
    },
    serde::{Deserialize, Serialize},
};

pub const REGISTER_PATH: &str = "/v1/daemons";
pub const PUSH_PATH: &str = "/v1/push";

/// Ciphertext size cap, in base64url characters. APNS and FCM both cap the
/// whole payload at 4 KiB; this leaves room for their JSON envelope.
pub const MAX_CIPHERTEXT_LEN: usize = 3_600;
/// An RFC 8188 `aes128gcm` body is at least its 86-byte header (with a
/// 65-byte key id) plus a 16-byte tag and one padding delimiter.
pub const MIN_CIPHERTEXT_BYTES: usize = 86 + 16 + 1;
/// APNS and FCM both keep an undelivered message for at most 28 days.
pub const MAX_TTL_SECS: u32 = 28 * 24 * 60 * 60;
/// APNS caps `apns-collapse-id` at 64 bytes.
pub const MAX_COLLAPSE_ID_LEN: usize = 64;
pub const MAX_REGISTRATION_KEY_LEN: usize = 256;

/// Ask the relay for a daemon token.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegisterRequest {
    /// Required by relays that only serve daemons their operator invited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub registration_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterResponse {
    /// Random identifier the relay rate-limits by. Not secret.
    pub daemon_id: String,
    /// Bearer token for `POST /v1/push`. Secret.
    pub token: String,
}

/// Where the relay should deliver.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum RelayTarget {
    Apns {
        token: String,
        #[serde(default)]
        environment: ApnsEnvironment,
    },
    Fcm {
        token: String,
    },
    UnifiedPush {
        endpoint: String,
    },
}

impl RelayTarget {
    #[must_use]
    pub fn kind(&self) -> crate::TransportKind {
        match self {
            Self::Apns { .. } => crate::TransportKind::Apns,
            Self::Fcm { .. } => crate::TransportKind::Fcm,
            Self::UnifiedPush { .. } => crate::TransportKind::UnifiedPush,
        }
    }
}

/// Delivery priority. `High` wakes the device immediately; `Normal` lets the
/// platform batch it to save battery.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Urgency {
    Normal,
    #[default]
    High,
}

/// One push, already encrypted for the device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RelayPushRequest {
    pub target: RelayTarget,
    /// RFC 8291 `aes128gcm` body, unpadded base64url.
    pub ciphertext: String,
    /// How long the platform may hold the push for an offline device.
    pub ttl_secs: u32,
    #[serde(default)]
    pub urgency: Urgency,
    /// Pushes sharing a collapse id replace each other on the device while
    /// it is offline. Opaque, `[A-Za-z0-9_-]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collapse_id: Option<String>,
}

impl RelayPushRequest {
    pub fn validate(&self) -> Result<(), RelayValidationError> {
        let target_error = match &self.target {
            RelayTarget::Apns { token, .. } => apns_token_error(token),
            RelayTarget::Fcm { token } => fcm_token_error(token),
            RelayTarget::UnifiedPush { endpoint } => https_endpoint_error(endpoint),
        };
        if let Some(reason) = target_error {
            return Err(RelayValidationError::Target(reason));
        }
        if self.ciphertext.len() > MAX_CIPHERTEXT_LEN {
            return Err(RelayValidationError::CiphertextTooLarge);
        }
        if decode_b64url(&self.ciphertext).is_none_or(|bytes| bytes.len() < MIN_CIPHERTEXT_BYTES) {
            return Err(RelayValidationError::Ciphertext);
        }
        if self.ttl_secs > MAX_TTL_SECS {
            return Err(RelayValidationError::Ttl);
        }
        if let Some(collapse_id) = &self.collapse_id
            && !is_identifier(collapse_id, MAX_COLLAPSE_ID_LEN)
        {
            return Err(RelayValidationError::CollapseId);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelayPushStatus {
    Sent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelayPushResponse {
    pub status: RelayPushStatus,
}

/// Machine-readable relay failure.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelayErrorCode {
    /// Missing, malformed or revoked daemon token: register again.
    Unauthorized,
    /// Registration refused (missing or unknown registration key).
    Forbidden,
    InvalidRequest,
    RateLimited,
    /// APNS, FCM or the distributor says the token or endpoint is dead: the
    /// daemon must drop this transport.
    TargetGone,
    /// This relay is not configured for the requested transport.
    TransportUnavailable,
    /// The platform refused this push for another reason.
    UpstreamRejected,
    /// The platform is unreachable or overloaded: try later or another
    /// transport.
    UpstreamUnavailable,
    Internal,
}

impl RelayErrorCode {
    #[must_use]
    pub fn http_status(self) -> u16 {
        match self {
            Self::Unauthorized => 401,
            Self::Forbidden => 403,
            Self::InvalidRequest => 400,
            Self::RateLimited => 429,
            Self::TargetGone => 410,
            Self::TransportUnavailable => 501,
            Self::UpstreamRejected => 422,
            Self::UpstreamUnavailable => 502,
            Self::Internal => 500,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelayErrorBody {
    pub code: RelayErrorCode,
    #[serde(default)]
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_after_secs: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RelayValidationError {
    #[error("invalid target: {0}")]
    Target(&'static str),
    #[error("ciphertext exceeds {MAX_CIPHERTEXT_LEN} base64url characters")]
    CiphertextTooLarge,
    #[error("ciphertext must be an aes128gcm body in unpadded base64url")]
    Ciphertext,
    #[error("ttl_secs exceeds {MAX_TTL_SECS}")]
    Ttl,
    #[error("collapse_id must be 1 to {MAX_COLLAPSE_ID_LEN} characters of [A-Za-z0-9_-]")]
    CollapseId,
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    };

    fn request(target: RelayTarget) -> RelayPushRequest {
        RelayPushRequest {
            target,
            ciphertext: URL_SAFE_NO_PAD.encode([9_u8; 200]),
            ttl_secs: 3_600,
            urgency: Urgency::High,
            collapse_id: Some("abc_DEF-1".into()),
        }
    }

    #[test]
    fn wire_shape_round_trips() {
        let original = request(RelayTarget::Apns {
            token: "0a".repeat(32),
            environment: ApnsEnvironment::Sandbox,
        });
        let value = serde_json::to_value(&original).unwrap();
        assert_eq!(value["target"]["kind"], "apns");
        assert_eq!(value["target"]["environment"], "sandbox");
        assert_eq!(value["urgency"], "high");
        let parsed: RelayPushRequest = serde_json::from_value(value).unwrap();
        assert_eq!(parsed, original);
        parsed.validate().unwrap();
    }

    #[test]
    fn every_target_validates() {
        for target in [
            RelayTarget::Fcm {
                token: "tok:en".into(),
            },
            RelayTarget::UnifiedPush {
                endpoint: "https://ntfy.sh/upXYZ".into(),
            },
        ] {
            request(target).validate().unwrap();
        }
    }

    #[test]
    fn oversized_or_malformed_ciphertext_is_refused() {
        let target = RelayTarget::Fcm { token: "t".into() };
        let mut big = request(target.clone());
        big.ciphertext = "A".repeat(MAX_CIPHERTEXT_LEN + 1);
        assert_eq!(
            big.validate(),
            Err(RelayValidationError::CiphertextTooLarge)
        );

        let mut short = request(target.clone());
        short.ciphertext = URL_SAFE_NO_PAD.encode([1_u8; 10]);
        assert_eq!(short.validate(), Err(RelayValidationError::Ciphertext));

        let mut garbage = request(target);
        garbage.ciphertext = "not base64 !".into();
        assert_eq!(garbage.validate(), Err(RelayValidationError::Ciphertext));
    }

    #[test]
    fn ttl_collapse_id_and_targets_are_bounded() {
        let mut long_ttl = request(RelayTarget::Fcm { token: "t".into() });
        long_ttl.ttl_secs = MAX_TTL_SECS + 1;
        assert_eq!(long_ttl.validate(), Err(RelayValidationError::Ttl));

        let mut bad_collapse = request(RelayTarget::Fcm { token: "t".into() });
        bad_collapse.collapse_id = Some("has space".into());
        assert_eq!(
            bad_collapse.validate(),
            Err(RelayValidationError::CollapseId)
        );

        let insecure = request(RelayTarget::UnifiedPush {
            endpoint: "http://10.0.0.1/up".into(),
        });
        assert!(matches!(
            insecure.validate(),
            Err(RelayValidationError::Target(_))
        ));
    }

    #[test]
    fn error_codes_map_to_http_statuses() {
        assert_eq!(RelayErrorCode::TargetGone.http_status(), 410);
        assert_eq!(RelayErrorCode::Unauthorized.http_status(), 401);
        let body: RelayErrorBody =
            serde_json::from_str(r#"{"code":"rate_limited","retry_after_secs":30}"#).unwrap();
        assert_eq!(body.code, RelayErrorCode::RateLimited);
        assert_eq!(body.retry_after_secs, Some(30));
        assert!(body.message.is_empty());
    }
}
