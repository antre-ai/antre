//! Daemon tokens: stateless, account-free relay credentials.
//!
//! A token is `v1.<daemon_id>.<key_tag>.<mac>` where the MAC is
//! HMAC-SHA256 over the first three parts under the relay secret. The relay
//! verifies tokens without storing anything. `key_tag` names the
//! registration key the daemon used (`open` when registration is open), so
//! removing a key from the relay's list revokes every daemon registered
//! with it. Rotating the relay secret revokes all tokens.

use {
    antre_push_protocol::relay::MAX_REGISTRATION_KEY_LEN,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    hmac::{Hmac, KeyInit, Mac},
    sha2::{Digest, Sha256},
    std::collections::HashSet,
};

type HmacSha256 = Hmac<Sha256>;

const TOKEN_VERSION: &str = "v1";
const OPEN_TAG: &str = "open";
pub const MIN_SECRET_LEN: usize = 32;
const KEY_TAG_LEN: usize = 16;

/// Who may register.
pub enum RegistrationPolicy {
    /// Anyone, limited by the per-IP registration rate.
    Open,
    /// Only holders of one of these keys, stored as SHA-256 digests.
    Keys(HashSet<[u8; 32]>),
}

impl RegistrationPolicy {
    /// Build from plain keys (one per line in the operator's file).
    #[must_use]
    pub fn from_keys<'a>(keys: impl IntoIterator<Item = &'a str>) -> Self {
        Self::Keys(
            keys.into_iter()
                .map(str::trim)
                .filter(|key| !key.is_empty() && !key.starts_with('#'))
                .map(|key| Sha256::digest(key.as_bytes()).into())
                .collect(),
        )
    }
}

fn key_tag(digest: &[u8; 32]) -> String {
    let mut tag = String::with_capacity(KEY_TAG_LEN);
    for byte in &digest[..KEY_TAG_LEN / 2] {
        tag.push_str(&format!("{byte:02x}"));
    }
    tag
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum TokenError {
    #[error("malformed token")]
    Malformed,
    #[error("invalid token")]
    Invalid,
    #[error("token revoked")]
    Revoked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum RegistrationError {
    #[error("registration key required")]
    KeyRequired,
    #[error("unknown registration key")]
    UnknownKey,
}

/// A token that passed verification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedDaemon {
    pub daemon_id: String,
}

pub struct TokenAuthority {
    /// HMAC keyed with the relay secret, cloned for each token.
    keyed_mac: HmacSha256,
    policy: RegistrationPolicy,
    revoked: HashSet<String>,
}

impl TokenAuthority {
    pub fn new(
        secret: Vec<u8>,
        policy: RegistrationPolicy,
        revoked: HashSet<String>,
    ) -> anyhow::Result<Self> {
        anyhow::ensure!(
            secret.len() >= MIN_SECRET_LEN,
            "token secret must be at least {MIN_SECRET_LEN} bytes"
        );
        Ok(Self {
            keyed_mac: HmacSha256::new_from_slice(&secret)
                .map_err(|_| anyhow::anyhow!("invalid token secret"))?,
            policy,
            revoked,
        })
    }

    #[must_use]
    pub fn is_open(&self) -> bool {
        matches!(self.policy, RegistrationPolicy::Open)
    }

    fn mac(&self, message: &str) -> HmacSha256 {
        let mut mac = self.keyed_mac.clone();
        mac.update(message.as_bytes());
        mac
    }

    /// Issue a token for a new daemon.
    pub fn register(
        &self,
        registration_key: Option<&str>,
    ) -> Result<(String, String), RegistrationError> {
        let tag = match (&self.policy, registration_key) {
            (RegistrationPolicy::Open, _) => OPEN_TAG.to_string(),
            (RegistrationPolicy::Keys(_), None) => return Err(RegistrationError::KeyRequired),
            (RegistrationPolicy::Keys(keys), Some(key)) => {
                if key.len() > MAX_REGISTRATION_KEY_LEN {
                    return Err(RegistrationError::UnknownKey);
                }
                let digest: [u8; 32] = Sha256::digest(key.trim().as_bytes()).into();
                if !keys.contains(&digest) {
                    return Err(RegistrationError::UnknownKey);
                }
                key_tag(&digest)
            },
        };
        let daemon_id = URL_SAFE_NO_PAD.encode(uuid::Uuid::new_v4().as_bytes());
        let unsigned = format!("{TOKEN_VERSION}.{daemon_id}.{tag}");
        let mac = URL_SAFE_NO_PAD.encode(self.mac(&unsigned).finalize().into_bytes());
        Ok((daemon_id, format!("{unsigned}.{mac}")))
    }

    /// Check a bearer token.
    pub fn verify(&self, token: &str) -> Result<VerifiedDaemon, TokenError> {
        let mut parts = token.split('.');
        let (Some(version), Some(daemon_id), Some(tag), Some(mac), None) = (
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
        ) else {
            return Err(TokenError::Malformed);
        };
        if version != TOKEN_VERSION || daemon_id.is_empty() || tag.is_empty() {
            return Err(TokenError::Malformed);
        }
        let mac = URL_SAFE_NO_PAD
            .decode(mac)
            .map_err(|_| TokenError::Malformed)?;
        self.mac(&format!("{version}.{daemon_id}.{tag}"))
            .verify_slice(&mac)
            .map_err(|_| TokenError::Invalid)?;

        let tag_allowed = match &self.policy {
            RegistrationPolicy::Open => tag == OPEN_TAG,
            RegistrationPolicy::Keys(keys) => keys.iter().any(|digest| key_tag(digest) == tag),
        };
        if !tag_allowed || self.revoked.contains(daemon_id) {
            return Err(TokenError::Revoked);
        }
        Ok(VerifiedDaemon {
            daemon_id: daemon_id.to_string(),
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn secret() -> Vec<u8> {
        vec![42; MIN_SECRET_LEN]
    }

    fn open() -> TokenAuthority {
        TokenAuthority::new(secret(), RegistrationPolicy::Open, HashSet::new()).unwrap()
    }

    #[test]
    fn short_secrets_are_refused() {
        assert!(TokenAuthority::new(vec![1; 8], RegistrationPolicy::Open, HashSet::new()).is_err());
    }

    #[test]
    fn issued_tokens_verify_and_carry_the_daemon_id() {
        let authority = open();
        let (daemon_id, token) = authority.register(None).unwrap();
        assert_eq!(authority.verify(&token).unwrap().daemon_id, daemon_id);

        let (other_id, _) = authority.register(None).unwrap();
        assert_ne!(daemon_id, other_id, "daemon ids must be random");
    }

    #[test]
    fn tampered_or_foreign_tokens_are_refused() {
        let authority = open();
        let (_, token) = authority.register(None).unwrap();

        let mut parts: Vec<&str> = token.split('.').collect();
        let forged_id = URL_SAFE_NO_PAD.encode([0_u8; 16]);
        parts[1] = &forged_id;
        assert_eq!(authority.verify(&parts.join(".")), Err(TokenError::Invalid));

        let other =
            TokenAuthority::new(vec![7; 40], RegistrationPolicy::Open, HashSet::new()).unwrap();
        assert_eq!(other.verify(&token), Err(TokenError::Invalid));

        for malformed in [
            "",
            "v1",
            "v1.a.b",
            "v2.a.open.AAAA",
            "v1.a.open.!!!",
            "v1.a.b.c.d",
        ] {
            assert_eq!(
                authority.verify(malformed),
                Err(TokenError::Malformed),
                "{malformed}"
            );
        }
    }

    #[test]
    fn registration_keys_gate_and_revoke() {
        let authority = TokenAuthority::new(
            secret(),
            RegistrationPolicy::from_keys(["alpha", "# comment", "", " beta "]),
            HashSet::new(),
        )
        .unwrap();
        assert_eq!(
            authority.register(None),
            Err(RegistrationError::KeyRequired)
        );
        assert_eq!(
            authority.register(Some("gamma")),
            Err(RegistrationError::UnknownKey)
        );
        let (_, token) = authority.register(Some("beta")).unwrap();
        authority.verify(&token).unwrap();

        // Dropping "beta" from the operator's list revokes its daemons.
        let without_beta = TokenAuthority::new(
            secret(),
            RegistrationPolicy::from_keys(["alpha"]),
            HashSet::new(),
        )
        .unwrap();
        assert_eq!(without_beta.verify(&token), Err(TokenError::Revoked));

        // Tokens issued while open stop working once keys are required.
        let (_, open_token) = open().register(None).unwrap();
        assert_eq!(authority.verify(&open_token), Err(TokenError::Revoked));
    }

    #[test]
    fn revoked_daemons_are_refused() {
        let (daemon_id, token) = open().register(None).unwrap();
        let authority = TokenAuthority::new(
            secret(),
            RegistrationPolicy::Open,
            HashSet::from([daemon_id]),
        )
        .unwrap();
        assert_eq!(authority.verify(&token), Err(TokenError::Revoked));
    }
}
