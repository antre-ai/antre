//! End-to-end payload encryption for relayed transports.
//!
//! Relayed pushes use the same scheme as Web Push (RFC 8291, `aes128gcm`
//! from RFC 8188) with the device's own keys, so a device decrypts every
//! push the same way whichever transport delivered it, and the relay, Apple
//! and Google only see ciphertext.

use {
    super::PushPayload,
    antre_push_protocol::DeviceKeys,
    anyhow::{Context, Result},
    base64::Engine,
    hmac::{Hmac, KeyInit, Mac},
    sha2::Sha256,
};

/// Largest plaintext that still fits the relay's ciphertext cap
/// (`MAX_CIPHERTEXT_LEN` base64url characters) once encrypted: 2 400 bytes,
/// plus at most 128 bytes of padding and 103 bytes of `aes128gcm` overhead,
/// is 2 631 bytes, 3 508 in base64url.
pub(super) const RELAY_PLAINTEXT_BUDGET: usize = 2_400;
const COLLAPSE_ID_LEN: usize = 32;
const COLLAPSE_CONTEXT: &[u8] = b"antre-push-collapse-v1\0";
const ELLIPSIS: char = '\u{2026}';

/// Encrypt `plaintext` for the device holding `keys`.
pub(super) fn encrypt(keys: &DeviceKeys, plaintext: &[u8]) -> Result<Vec<u8>> {
    let (p256dh, auth) = keys.decode()?;
    ece::encrypt(&p256dh, &auth, plaintext).context("encrypting push payload")
}

/// Per-device collapse id for a session.
///
/// Keyed with the device's auth secret, so the relay can collapse pushes
/// for one chat on one device but cannot tell that two devices receive
/// pushes about the same chat.
pub(super) fn collapse_id(keys: &DeviceKeys, session_key: &str) -> Result<String> {
    let (_, auth) = keys.decode()?;
    let mut mac = Hmac::<Sha256>::new_from_slice(&auth)
        .map_err(|_| anyhow::anyhow!("invalid auth secret"))?;
    mac.update(COLLAPSE_CONTEXT);
    mac.update(session_key.as_bytes());
    let encoded =
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    Ok(encoded.chars().take(COLLAPSE_ID_LEN).collect())
}

fn shorten(text: &mut String) {
    let keep = text.chars().count() * 3 / 4;
    *text = text.chars().take(keep).collect();
    text.push(ELLIPSIS);
}

/// The JSON a relayed device receives, shortened to fit APNS and FCM size
/// limits. The body is cut first, then the title.
pub(super) fn relay_plaintext(payload: &PushPayload) -> Result<Vec<u8>> {
    let mut fitted = payload.clone();
    loop {
        let json = serde_json::to_vec(&fitted)?;
        if json.len() <= RELAY_PLAINTEXT_BUDGET {
            return Ok(json);
        }
        if fitted.body.chars().count() > 1 {
            shorten(&mut fitted.body);
        } else if fitted.title.chars().count() > 1 {
            fitted.body.clear();
            shorten(&mut fitted.title);
        } else {
            anyhow::bail!("push payload does not fit the relay size limit");
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(super) mod tests {
    use {super::*, base64::engine::general_purpose::URL_SAFE_NO_PAD, ece::EcKeyComponents};

    /// A device's key pair, as the client contract asks a device to create.
    pub(crate) struct DeviceSecrets {
        pub keys: DeviceKeys,
        components: EcKeyComponents,
        auth: [u8; 16],
    }

    impl DeviceSecrets {
        pub fn generate() -> Self {
            let (pair, auth) = ece::generate_keypair_and_auth_secret().unwrap();
            Self {
                keys: DeviceKeys {
                    p256dh: URL_SAFE_NO_PAD.encode(pair.pub_as_raw().unwrap()),
                    auth: URL_SAFE_NO_PAD.encode(auth),
                },
                components: pair.raw_components().unwrap(),
                auth,
            }
        }

        pub fn decrypt(&self, ciphertext: &[u8]) -> Vec<u8> {
            ece::decrypt(&self.components, &self.auth, ciphertext).unwrap()
        }
    }

    #[test]
    fn device_decrypts_what_the_daemon_encrypts() {
        let device = DeviceSecrets::generate();
        let ciphertext = encrypt(&device.keys, b"{\"title\":\"hi\"}").unwrap();
        assert_ne!(&ciphertext[..], b"{\"title\":\"hi\"}");
        assert_eq!(device.decrypt(&ciphertext), b"{\"title\":\"hi\"}");

        let other = DeviceSecrets::generate();
        assert!(
            ece::decrypt(&other.components, &other.auth, &ciphertext).is_err(),
            "another device must not be able to read it"
        );
    }

    #[test]
    fn collapse_ids_are_per_device_and_per_session() {
        let a = DeviceSecrets::generate();
        let b = DeviceSecrets::generate();
        let id = collapse_id(&a.keys, "main").unwrap();
        assert_eq!(id, collapse_id(&a.keys, "main").unwrap());
        assert_eq!(id.len(), COLLAPSE_ID_LEN);
        assert!(
            id.bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        );
        assert_ne!(id, collapse_id(&a.keys, "other").unwrap());
        assert_ne!(id, collapse_id(&b.keys, "main").unwrap());
    }

    #[test]
    fn oversized_payloads_are_shortened_to_the_budget() {
        let payload = PushPayload::new("Title", "é".repeat(5_000), None, Some("main".into()));
        let plaintext = relay_plaintext(&payload).unwrap();
        assert!(plaintext.len() <= RELAY_PLAINTEXT_BUDGET);
        let value: serde_json::Value = serde_json::from_slice(&plaintext).unwrap();
        assert_eq!(value["title"], "Title");
        assert!(value["body"].as_str().unwrap().ends_with(ELLIPSIS));

        let device = DeviceSecrets::generate();
        let encoded = URL_SAFE_NO_PAD.encode(encrypt(&device.keys, &plaintext).unwrap());
        assert!(encoded.len() <= antre_push_protocol::relay::MAX_CIPHERTEXT_LEN);
    }

    #[test]
    fn small_payloads_are_untouched() {
        let payload = PushPayload::new("Title", "Body", None, None);
        assert_eq!(
            relay_plaintext(&payload).unwrap(),
            serde_json::to_vec(&payload).unwrap()
        );
    }
}
