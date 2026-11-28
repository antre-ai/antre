//! What every transport receives and how it reports failure.

use {
    antre_push_protocol::{RelayErrorCode, Urgency},
    reqwest::header::{HeaderMap, RETRY_AFTER},
};

/// One push, already encrypted by the daemon.
#[derive(Debug, Clone, Copy)]
pub struct Push<'a> {
    /// Unpadded base64url `aes128gcm` body.
    pub ciphertext: &'a str,
    pub ttl_secs: u32,
    pub urgency: Urgency,
    pub collapse_id: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DeliveryError {
    #[error("the platform reports the target as gone")]
    Gone,
    #[error("the platform rejected the push: {0}")]
    Rejected(String),
    #[error("the platform is unavailable")]
    Unavailable { retry_after_secs: Option<u64> },
    /// The relay's own credentials were refused: an operator problem, not
    /// the daemon's.
    #[error("the platform refused the relay's credentials")]
    Misconfigured,
}

impl DeliveryError {
    #[must_use]
    pub fn code(&self) -> RelayErrorCode {
        match self {
            Self::Gone => RelayErrorCode::TargetGone,
            Self::Rejected(_) => RelayErrorCode::UpstreamRejected,
            Self::Unavailable { .. } | Self::Misconfigured => RelayErrorCode::UpstreamUnavailable,
        }
    }

    #[must_use]
    pub fn retry_after_secs(&self) -> Option<u64> {
        match self {
            Self::Unavailable { retry_after_secs } => *retry_after_secs,
            _ => None,
        }
    }

    pub(crate) fn unavailable(headers: &HeaderMap) -> Self {
        Self::Unavailable {
            retry_after_secs: headers
                .get(RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse().ok()),
        }
    }

    pub(crate) fn network(_error: reqwest::Error) -> Self {
        Self::Unavailable {
            retry_after_secs: None,
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn codes_and_retry_after() {
        assert_eq!(DeliveryError::Gone.code(), RelayErrorCode::TargetGone);
        assert_eq!(
            DeliveryError::Misconfigured.code(),
            RelayErrorCode::UpstreamUnavailable
        );
        let mut headers = HeaderMap::new();
        headers.insert(RETRY_AFTER, "30".parse().unwrap());
        assert_eq!(
            DeliveryError::unavailable(&headers).retry_after_secs(),
            Some(30)
        );
        assert_eq!(
            DeliveryError::unavailable(&HeaderMap::new()).retry_after_secs(),
            None
        );
    }
}
