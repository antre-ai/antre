//! Trust decisions for the signed registry: which index and which release
//! archives are accepted. There is no switch that turns any of this off; the
//! only way to install an unsigned mod is a local folder, which the Mods page
//! shows with the Local tier.

use {
    serde::Serialize,
    sha2::{Digest, Sha256},
};

use {
    super::{
        index::{Entry, Index, Release, Signer, Tier},
        minisign, sigstore,
        trust_root::TrustRoot,
    },
    crate::{
        capability::CapabilitySet,
        error::{Error, Result},
        id::ModId,
        manifest::ModManifest,
    },
};

/// The workflow that publishes `index.toml` in the registry repository. A
/// change of repository or workflow needs a new Antre release, or an index
/// signed by the recovery key (not embedded yet, see plans/questions).
pub const INDEX_IDENTITY_REPOSITORY: &str = "github.com/antre-ai/mods";
pub const INDEX_IDENTITY_WORKFLOW: &str = ".github/workflows/publish.yml";
pub const INDEX_IDENTITY_REFS: &str = "refs/heads/main";
/// Word the index's minisign trusted comment must contain.
pub const INDEX_BINDING: &str = "antre-mods-index";

/// What signatures are checked against.
#[derive(Debug, Clone)]
pub struct TrustPolicy {
    pub root: TrustRoot,
    pub index_identity: sigstore::Identity,
    /// Offline key maintainers can sign an index with (Sigstore outage,
    /// workflow move).
    pub recovery_key: Option<minisign::PublicKey>,
}

impl TrustPolicy {
    /// The policy every gateway uses: the embedded Sigstore root and the
    /// pinned registry workflow.
    pub fn production() -> Result<Self> {
        Ok(Self {
            root: TrustRoot::public_good()?,
            index_identity: sigstore::Identity {
                issuer: sigstore::GITHUB_ISSUER.to_string(),
                repository: INDEX_IDENTITY_REPOSITORY.to_string(),
                workflow: INDEX_IDENTITY_WORKFLOW.to_string(),
                refs: INDEX_IDENTITY_REFS.to_string(),
            },
            recovery_key: None,
        })
    }
}

/// Detached signatures fetched next to a file.
#[derive(Debug, Clone, Default)]
pub struct Signatures {
    /// `<file>.sigstore.json`.
    pub sigstore: Option<String>,
    /// `<file>.minisig`.
    pub minisign: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scheme {
    Sigstore,
    Minisign,
}

/// Who signed, as recorded in the lock state and shown on the Mods page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignatureRecord {
    pub scheme: Scheme,
    /// Workflow URL and ref (Sigstore) or key id (minisign).
    pub identity: String,
    /// Rekor log index (Sigstore).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_index: Option<u64>,
}

/// A release archive that passed every check.
#[derive(Debug, Clone)]
pub struct VerifiedRelease {
    pub sha256: String,
    pub signature: SignatureRecord,
    pub signer: Signer,
    pub tier: Tier,
}

/// What the signed index says a release contains; checked against the
/// extracted manifest so an index cannot describe one thing and ship another.
#[derive(Debug, Clone)]
pub struct ExpectedRelease {
    pub id: ModId,
    pub version: String,
    pub consent_hash: String,
}

impl ExpectedRelease {
    #[must_use]
    pub fn of(entry: &Entry, release: &Release) -> Self {
        Self {
            id: entry.id.clone(),
            version: release.version.clone(),
            consent_hash: release.consent_hash.clone(),
        }
    }

    pub fn check(&self, manifest: &ModManifest, requested: &CapabilitySet) -> Result<()> {
        if manifest.id != self.id || manifest.version != self.version {
            return Err(Error::Signature(format!(
                "the archive contains {} {}, the index promised {} {}",
                manifest.id, manifest.version, self.id, self.version
            )));
        }
        let actual = requested.consent_hash();
        if !actual.as_str().eq_ignore_ascii_case(&self.consent_hash) {
            return Err(Error::Signature(format!(
                "{} {} asks for other capabilities than the index lists (consent hash {actual})",
                self.id, self.version
            )));
        }
        Ok(())
    }
}

fn refuse(message: impl Into<String>) -> Error {
    Error::Signature(message.into())
}

/// Accept an index only with a valid signature from the pinned workflow (or
/// the recovery key). Serial and expiry are checked by the caller, which
/// knows the last accepted serial.
pub fn verify_index(
    policy: &TrustPolicy,
    text: &str,
    signatures: &Signatures,
) -> Result<(Index, SignatureRecord)> {
    let mut reasons = Vec::new();
    if let Some(bundle) = &signatures.sigstore {
        match sigstore::verify(
            &policy.root,
            bundle,
            text.as_bytes(),
            &policy.index_identity,
            None,
        ) {
            Ok(verified) => {
                return Ok((Index::parse(text)?, SignatureRecord {
                    scheme: Scheme::Sigstore,
                    identity: verified.identity,
                    log_index: Some(verified.log_index),
                }));
            },
            Err(error) => reasons.push(error.to_string()),
        }
    }
    if let (Some(key), Some(signature)) = (&policy.recovery_key, &signatures.minisign) {
        match minisign::Signature::parse(signature)
            .and_then(|signature| minisign::verify(key, &signature, text.as_bytes(), INDEX_BINDING))
        {
            Ok(()) => {
                return Ok((Index::parse(text)?, SignatureRecord {
                    scheme: Scheme::Minisign,
                    identity: key.key_id_hex(),
                    log_index: None,
                }));
            },
            Err(error) => reasons.push(error.to_string()),
        }
    }
    if reasons.is_empty() {
        reasons.push("no signature".into());
    }
    Err(refuse(format!(
        "registry index refused: {}",
        reasons.join("; ")
    )))
}

/// Accept a release archive only when its size and SHA-256 match the signed
/// index and a signature from the entry's signer covers it.
pub fn verify_release(
    policy: &TrustPolicy,
    entry: &Entry,
    release: &Release,
    archive: &[u8],
    signatures: &Signatures,
) -> Result<VerifiedRelease> {
    let id = &entry.id;
    if archive.len() as u64 != release.size {
        return Err(refuse(format!(
            "{id} {}: the download is {} bytes, the index says {}",
            release.version,
            archive.len(),
            release.size
        )));
    }
    let sha256 = hex::encode(Sha256::digest(archive));
    if !sha256.eq_ignore_ascii_case(&release.sha256) {
        return Err(refuse(format!(
            "{id} {}: the download does not match the index (sha256 {sha256}), refusing a tampered archive",
            release.version
        )));
    }
    let mut reasons = Vec::new();
    if let (Some(identity), Some(bundle)) = (&entry.signer.sigstore, &signatures.sigstore) {
        match sigstore::verify(
            &policy.root,
            bundle,
            archive,
            identity,
            release.commit.as_deref(),
        ) {
            Ok(verified) => {
                return Ok(VerifiedRelease {
                    sha256,
                    signature: SignatureRecord {
                        scheme: Scheme::Sigstore,
                        identity: verified.identity,
                        log_index: Some(verified.log_index),
                    },
                    signer: entry.signer.clone(),
                    tier: entry.tier,
                });
            },
            Err(error) => reasons.push(error.to_string()),
        }
    }
    if let (Some(signer), Some(signature)) = (&entry.signer.minisign, &signatures.minisign) {
        let binding = format!("antre-mod={id}@{}", release.version);
        let outcome = minisign::PublicKey::parse(&signer.key).and_then(|key| {
            minisign::Signature::parse(signature)
                .and_then(|signature| minisign::verify(&key, &signature, archive, &binding))
                .map(|()| key.key_id_hex())
        });
        match outcome {
            Ok(key_id) => {
                return Ok(VerifiedRelease {
                    sha256,
                    signature: SignatureRecord {
                        scheme: Scheme::Minisign,
                        identity: key_id,
                        log_index: None,
                    },
                    signer: entry.signer.clone(),
                    tier: entry.tier,
                });
            },
            Err(error) => reasons.push(error.to_string()),
        }
    }
    if reasons.is_empty() {
        reasons.push(
            "it is unsigned, or signed with a scheme its registry entry does not name".into(),
        );
    }
    Err(refuse(format!(
        "{id} {} refused: {}",
        release.version,
        reasons.join("; ")
    )))
}

#[cfg(test)]
#[path = "verify_tests.rs"]
mod tests;
