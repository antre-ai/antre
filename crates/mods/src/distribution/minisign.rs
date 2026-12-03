//! Minisign (Ed25519) signatures: the alternative to Sigstore for
//! publishers who do not sign from CI, and the format of the registry's
//! offline recovery key.
//!
//! A signature must carry a trusted comment that names what it signs
//! (`antre-mod=<id>@<version>` for an archive, `antre-mods-index` for the
//! index), so a valid signature cannot be replayed onto another mod or
//! version. Format: <https://jedisct1.github.io/minisign/>.

use {
    base64::Engine,
    blake2::{Blake2b512, Digest},
    ring::signature::{ED25519, UnparsedPublicKey},
};

use crate::error::{Error, Result};

const ALG_LEGACY: &[u8; 2] = b"Ed";
const ALG_PREHASHED: &[u8; 2] = b"ED";
const MAX_COMMENT: usize = 1024;

fn refuse(message: impl Into<String>) -> Error {
    Error::Signature(format!("minisign: {}", message.into()))
}

fn b64(value: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(value.trim())
        .map_err(|_| refuse("invalid base64"))
}

/// A minisign public key (`RW…`, the second line of a `.pub` file).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicKey {
    key_id: [u8; 8],
    key: [u8; 32],
}

impl PublicKey {
    pub fn parse(text: &str) -> Result<Self> {
        let line = text
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.starts_with("untrusted comment:"))
            .ok_or_else(|| refuse("empty public key"))?;
        let bytes = b64(line)?;
        if bytes.len() != 42 || &bytes[..2] != ALG_LEGACY {
            return Err(refuse("not an Ed25519 public key"));
        }
        let mut key_id = [0u8; 8];
        key_id.copy_from_slice(&bytes[2..10]);
        let mut key = [0u8; 32];
        key.copy_from_slice(&bytes[10..42]);
        Ok(Self { key_id, key })
    }

    /// Key id as minisign prints it (hex, most significant byte first).
    #[must_use]
    pub fn key_id_hex(&self) -> String {
        self.key_id
            .iter()
            .rev()
            .map(|byte| format!("{byte:02X}"))
            .collect()
    }

    fn verify(&self, message: &[u8], signature: &[u8]) -> bool {
        UnparsedPublicKey::new(&ED25519, self.key)
            .verify(message, signature)
            .is_ok()
    }
}

/// A parsed `.minisig` file.
#[derive(Debug, Clone)]
pub struct Signature {
    prehashed: bool,
    key_id: [u8; 8],
    signature: [u8; 64],
    trusted_comment: String,
    global_signature: [u8; 64],
}

impl Signature {
    pub fn parse(text: &str) -> Result<Self> {
        let mut lines = text.lines().map(|line| line.trim_end_matches('\r'));
        let first = lines.next().ok_or_else(|| refuse("empty signature"))?;
        if !first.starts_with("untrusted comment:") {
            return Err(refuse("missing untrusted comment line"));
        }
        let sig = b64(lines
            .next()
            .ok_or_else(|| refuse("missing signature line"))?)?;
        if sig.len() != 74 {
            return Err(refuse("signature line has the wrong length"));
        }
        let prehashed = match &sig[..2] {
            alg if alg == ALG_PREHASHED => true,
            alg if alg == ALG_LEGACY => false,
            _ => return Err(refuse("unknown signature algorithm")),
        };
        let comment = lines
            .next()
            .and_then(|line| line.strip_prefix("trusted comment: "))
            .ok_or_else(|| refuse("missing trusted comment"))?;
        if comment.len() > MAX_COMMENT {
            return Err(refuse("trusted comment is too long"));
        }
        let global = b64(lines
            .next()
            .ok_or_else(|| refuse("missing global signature"))?)?;
        let global_signature: [u8; 64] = global
            .try_into()
            .map_err(|_| refuse("global signature has the wrong length"))?;
        let mut key_id = [0u8; 8];
        key_id.copy_from_slice(&sig[2..10]);
        let mut signature = [0u8; 64];
        signature.copy_from_slice(&sig[10..74]);
        Ok(Self {
            prehashed,
            key_id,
            signature,
            trusted_comment: comment.to_string(),
            global_signature,
        })
    }

    #[must_use]
    pub fn trusted_comment(&self) -> &str {
        &self.trusted_comment
    }
}

/// Verify `message` against `signature` made with `key`, and require the
/// trusted comment to contain the whitespace-separated word `binding`.
pub fn verify(key: &PublicKey, signature: &Signature, message: &[u8], binding: &str) -> Result<()> {
    if signature.key_id != key.key_id {
        return Err(refuse(format!(
            "signed with another key (expected key id {})",
            key.key_id_hex()
        )));
    }
    let signed = if signature.prehashed {
        key.verify(&Blake2b512::digest(message), &signature.signature)
    } else {
        key.verify(message, &signature.signature)
    };
    if !signed {
        return Err(refuse("signature does not match the content"));
    }
    let mut global = signature.signature.to_vec();
    global.extend_from_slice(signature.trusted_comment.as_bytes());
    if !key.verify(&global, &signature.global_signature) {
        return Err(refuse("trusted comment signature does not match"));
    }
    if !signature
        .trusted_comment
        .split_whitespace()
        .any(|word| word == binding)
    {
        return Err(refuse(format!(
            "trusted comment does not name `{binding}`, refusing a signature made for something else"
        )));
    }
    Ok(())
}

/// Sign like `minisign -S -t <comment>` (prehashed). Used by tests and by
/// `scripts` that build registry fixtures; never by the daemon.
#[cfg(test)]
pub(crate) mod testing {
    use {
        super::*,
        ring::signature::{Ed25519KeyPair, KeyPair},
    };

    pub(crate) struct TestKey {
        pair: Ed25519KeyPair,
        key_id: [u8; 8],
    }

    impl TestKey {
        pub(crate) fn new(seed: u8) -> Self {
            let pair = Ed25519KeyPair::from_seed_unchecked(&[seed; 32])
                .unwrap_or_else(|_| unreachable!("a 32-byte seed is always valid"));
            Self {
                pair,
                key_id: [seed; 8],
            }
        }

        pub(crate) fn public(&self) -> String {
            let mut bytes = ALG_LEGACY.to_vec();
            bytes.extend_from_slice(&self.key_id);
            bytes.extend_from_slice(self.pair.public_key().as_ref());
            base64::engine::general_purpose::STANDARD.encode(bytes)
        }

        pub(crate) fn sign(&self, message: &[u8], comment: &str) -> String {
            let signature = self.pair.sign(&Blake2b512::digest(message));
            let mut line = ALG_PREHASHED.to_vec();
            line.extend_from_slice(&self.key_id);
            line.extend_from_slice(signature.as_ref());
            let mut global = signature.as_ref().to_vec();
            global.extend_from_slice(comment.as_bytes());
            let global = self.pair.sign(&global);
            let engine = base64::engine::general_purpose::STANDARD;
            format!(
                "untrusted comment: test\n{}\ntrusted comment: {comment}\n{}\n",
                engine.encode(line),
                engine.encode(global.as_ref())
            )
        }
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::{testing::TestKey, *};

    const BINDING: &str = "antre-mod=acme.demo@0.1.0";

    #[test]
    fn valid_signature_with_binding_verifies() {
        let key = TestKey::new(7);
        let public = PublicKey::parse(&key.public()).unwrap();
        let sig =
            Signature::parse(&key.sign(b"archive", &format!("timestamp:1 {BINDING}"))).unwrap();
        verify(&public, &sig, b"archive", BINDING).unwrap();
        assert_eq!(public.key_id_hex().len(), 16);
    }

    #[test]
    fn tampering_is_refused() {
        let key = TestKey::new(7);
        let public = PublicKey::parse(&key.public()).unwrap();
        let text = key.sign(b"archive", BINDING);
        let sig = Signature::parse(&text).unwrap();
        assert!(
            verify(&public, &sig, b"archivE", BINDING).is_err(),
            "content"
        );

        let replay = Signature::parse(&key.sign(b"archive", "antre-mod=acme.demo@0.2.0")).unwrap();
        let error = verify(&public, &replay, b"archive", BINDING).unwrap_err();
        assert!(error.to_string().contains("does not name"), "{error}");

        let mut forged = sig.clone();
        forged.trusted_comment = BINDING.replace("0.1.0", "9.9.9");
        assert!(verify(&public, &forged, b"archive", "antre-mod=acme.demo@9.9.9").is_err());

        let prefix = Signature::parse(&key.sign(b"archive", "antre-mod=acme.demo@0.1.0x")).unwrap();
        assert!(
            verify(&public, &prefix, b"archive", BINDING).is_err(),
            "whole word only"
        );
    }

    #[test]
    fn other_key_is_refused() {
        let signer = TestKey::new(7);
        let other = PublicKey::parse(&TestKey::new(8).public()).unwrap();
        let sig = Signature::parse(&signer.sign(b"x", BINDING)).unwrap();
        let error = verify(&other, &sig, b"x", BINDING).unwrap_err();
        assert!(error.to_string().contains("another key"));
    }

    #[test]
    fn malformed_inputs_are_refused() {
        assert!(PublicKey::parse("").is_err());
        assert!(PublicKey::parse("RWQ").is_err());
        assert!(Signature::parse("").is_err());
        assert!(Signature::parse("untrusted comment: x\nAAAA\n").is_err());
        let key = TestKey::new(1);
        let text = key.sign(b"x", BINDING);
        let no_comment: String = text
            .lines()
            .filter(|line| !line.starts_with("trusted comment"))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(Signature::parse(&no_comment).is_err());
    }
}
