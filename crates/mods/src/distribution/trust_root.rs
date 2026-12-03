//! Sigstore trust root (`trusted_root.json`): the Fulcio certificate chains
//! and the Rekor log keys signatures are checked against.
//!
//! The public-good root is embedded at build time. It is not configurable:
//! a config key that swapped it would be a way to turn verification off by
//! accident. Tests build their own root with [`TrustRoot::from_parts`].

use {
    base64::Engine,
    serde::Deserialize,
    sha2::{Digest, Sha256},
    time::OffsetDateTime,
};

use crate::error::{Error, Result};

const PUBLIC_GOOD: &str = include_str!("trusted_root.json");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRoot {
    tlogs: Vec<RawLog>,
    certificate_authorities: Vec<RawAuthority>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLog {
    public_key: RawKey,
    log_id: RawLogId,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawKey {
    raw_bytes: String,
    key_details: String,
    #[serde(default)]
    valid_for: Option<RawValidity>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLogId {
    key_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAuthority {
    cert_chain: RawChain,
    #[serde(default)]
    valid_for: Option<RawValidity>,
}

#[derive(Debug, Deserialize)]
struct RawChain {
    certificates: Vec<RawCert>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCert {
    raw_bytes: String,
}

#[derive(Debug, Deserialize)]
struct RawValidity {
    #[serde(default, with = "time::serde::rfc3339::option")]
    start: Option<OffsetDateTime>,
    #[serde(default, with = "time::serde::rfc3339::option")]
    end: Option<OffsetDateTime>,
}

/// When a key or authority may be used.
#[derive(Debug, Clone, Copy, Default)]
pub struct Validity {
    pub start: Option<OffsetDateTime>,
    pub end: Option<OffsetDateTime>,
}

impl Validity {
    #[must_use]
    pub fn contains(&self, at: OffsetDateTime) -> bool {
        self.start.is_none_or(|start| at >= start) && self.end.is_none_or(|end| at <= end)
    }
}

impl From<Option<RawValidity>> for Validity {
    fn from(raw: Option<RawValidity>) -> Self {
        raw.map(|raw| Self {
            start: raw.start,
            end: raw.end,
        })
        .unwrap_or_default()
    }
}

/// Signature schemes the trust root's log keys use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogKeyKind {
    EcdsaP256Sha256,
    Ed25519,
}

/// A transparency log key.
#[derive(Debug, Clone)]
pub struct LogKey {
    /// SHA-256 of the DER SubjectPublicKeyInfo: the log id.
    pub log_id: [u8; 32],
    pub kind: LogKeyKind,
    /// DER SubjectPublicKeyInfo.
    pub spki: Vec<u8>,
    pub validity: Validity,
}

/// A certificate authority: its chain from the issuing certificate up to the
/// root, all DER.
#[derive(Debug, Clone)]
pub struct Authority {
    pub chain: Vec<Vec<u8>>,
    pub validity: Validity,
}

#[derive(Debug, Clone)]
pub struct TrustRoot {
    pub logs: Vec<LogKey>,
    pub authorities: Vec<Authority>,
}

fn decode(field: &str, value: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(value)
        .map_err(|error| Error::Signature(format!("trust root {field}: {error}")))
}

impl TrustRoot {
    /// The Sigstore public-good root embedded in this binary.
    pub fn public_good() -> Result<Self> {
        Self::parse(PUBLIC_GOOD)
    }

    pub fn parse(json: &str) -> Result<Self> {
        let raw: RawRoot = serde_json::from_str(json)
            .map_err(|error| Error::Signature(format!("invalid trust root: {error}")))?;
        let logs = raw
            .tlogs
            .into_iter()
            .filter_map(|log| {
                let kind = match log.public_key.key_details.as_str() {
                    "PKIX_ECDSA_P256_SHA_256" => LogKeyKind::EcdsaP256Sha256,
                    "PKIX_ED25519" => LogKeyKind::Ed25519,
                    _ => return None,
                };
                Some((kind, log))
            })
            .map(|(kind, log)| {
                let spki = decode("log key", &log.public_key.raw_bytes)?;
                let id = decode("log id", &log.log_id.key_id)?;
                let log_id: [u8; 32] = id
                    .try_into()
                    .map_err(|_| Error::Signature("trust root log id is not 32 bytes".into()))?;
                Ok(LogKey {
                    log_id,
                    kind,
                    spki,
                    validity: log.public_key.valid_for.into(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let authorities = raw
            .certificate_authorities
            .into_iter()
            .map(|authority| {
                Ok(Authority {
                    chain: authority
                        .cert_chain
                        .certificates
                        .iter()
                        .map(|cert| decode("certificate", &cert.raw_bytes))
                        .collect::<Result<Vec<_>>>()?,
                    validity: authority.valid_for.into(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        if logs.is_empty() || authorities.is_empty() {
            return Err(Error::Signature(
                "trust root has no usable log key or authority".into(),
            ));
        }
        Ok(Self { logs, authorities })
    }

    /// Build a root from parts (tests and future TUF refresh).
    #[must_use]
    pub fn from_parts(logs: Vec<LogKey>, authorities: Vec<Authority>) -> Self {
        Self { logs, authorities }
    }

    #[must_use]
    pub fn log(&self, log_id: &[u8]) -> Option<&LogKey> {
        self.logs.iter().find(|log| log.log_id.as_slice() == log_id)
    }
}

/// Log id of a DER SubjectPublicKeyInfo, as Rekor computes it.
#[must_use]
pub fn log_id_of(spki: &[u8]) -> [u8; 32] {
    Sha256::digest(spki).into()
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_good_root_parses_with_rekor_and_fulcio() {
        let root = TrustRoot::public_good().unwrap();
        assert!(
            root.logs
                .iter()
                .any(|log| log.kind == LogKeyKind::EcdsaP256Sha256)
        );
        assert!(
            root.authorities
                .iter()
                .any(|authority| authority.chain.len() == 2)
        );
        // Rekor v1 (ECDSA) log ids are the SPKI hash; Rekor v2 logs differ.
        for log in root
            .logs
            .iter()
            .filter(|log| log.kind == LogKeyKind::EcdsaP256Sha256)
        {
            assert_eq!(log.log_id, log_id_of(&log.spki), "log id is the SPKI hash");
        }
    }

    #[test]
    fn validity_windows() {
        let at = OffsetDateTime::from_unix_timestamp(1_000).unwrap();
        let before = OffsetDateTime::from_unix_timestamp(500).unwrap();
        let after = OffsetDateTime::from_unix_timestamp(2_000).unwrap();
        assert!(Validity::default().contains(at));
        assert!(
            Validity {
                start: Some(before),
                end: Some(after)
            }
            .contains(at)
        );
        assert!(
            !Validity {
                start: Some(after),
                end: None
            }
            .contains(at)
        );
    }

    #[test]
    fn bad_roots_are_refused() {
        assert!(TrustRoot::parse("{}").is_err());
        assert!(TrustRoot::parse(r#"{"tlogs":[],"certificateAuthorities":[]}"#).is_err());
    }
}
