//! Offline verification of Sigstore bundles (v0.1–v0.3, Rekor v1
//! `hashedrekord` entries), as produced by `cosign sign-blob --bundle` in a
//! GitHub Actions workflow.
//!
//! Checks, all against a [`TrustRoot`] (spec §10.2 "Verification"):
//! 1. the certificate chains to a Fulcio authority valid at signing time;
//! 2. its identity is exactly the expected workflow: OIDC issuer, SAN
//!    `https://<repository>/<workflow>@<ref>` with `<ref>` matching the
//!    allowed refs, and the source repository;
//! 3. the source commit extension equals the expected commit, when given;
//! 4. the Rekor entry describes this artifact, this signature and this
//!    certificate, and is proven by a signed entry timestamp or by an
//!    inclusion proof against a checkpoint signed by the log;
//! 5. the integrated time falls inside the certificate's validity;
//! 6. the signature covers the artifact.
//!
//! A bundle without a transparency log entry is refused.

use {
    base64::Engine,
    serde::Deserialize,
    sha2::{Digest, Sha256},
    time::OffsetDateTime,
    x509_parser::{
        certificate::X509Certificate, extensions::GeneralName, prelude::FromDer,
        x509::SubjectPublicKeyInfo,
    },
};

use {
    super::trust_root::{LogKey, LogKeyKind, TrustRoot},
    crate::error::{Error, Result},
};

const OID_ISSUER_V1: &str = "1.3.6.1.4.1.57264.1.1";
const OID_ISSUER_V2: &str = "1.3.6.1.4.1.57264.1.8";
const OID_SOURCE_REPOSITORY_URI: &str = "1.3.6.1.4.1.57264.1.12";
const OID_SOURCE_REPOSITORY_DIGEST: &str = "1.3.6.1.4.1.57264.1.13";
const OID_EC_P256: &str = "1.2.840.10045.3.1.7";
const OID_EC_P384: &str = "1.3.132.0.34";
const OID_ED25519: &str = "1.3.101.112";
/// GitHub Actions' OIDC issuer, the default for mod publishers.
pub const GITHUB_ISSUER: &str = "https://token.actions.githubusercontent.com";

fn refuse(message: impl Into<String>) -> Error {
    Error::Signature(format!("sigstore: {}", message.into()))
}

fn b64(field: &str, value: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(value)
        .map_err(|_| refuse(format!("{field} is not base64")))
}

/// Who must have signed: a workflow in a repository, on matching refs.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Identity {
    #[serde(default = "default_issuer")]
    pub issuer: String,
    /// `github.com/<owner>/<repo>`.
    pub repository: String,
    /// `.github/workflows/<file>.yml`.
    pub workflow: String,
    /// Glob on the workflow ref; `*` matches any run of characters.
    #[serde(default = "default_refs")]
    pub refs: String,
}

fn default_issuer() -> String {
    GITHUB_ISSUER.to_string()
}

fn default_refs() -> String {
    "refs/tags/v*".to_string()
}

impl Identity {
    /// Reject identities that would match more than one workflow.
    pub fn validate(&self) -> Result<()> {
        let segment_ok = |value: &str| {
            !value.is_empty()
                && !value.contains("..")
                && value
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '/' | '.' | '-' | '_'))
        };
        if !self.issuer.starts_with("https://") {
            return Err(refuse("issuer must be an https URL"));
        }
        if !segment_ok(&self.repository) || self.repository.split('/').count() != 3 {
            return Err(refuse(
                "repository must look like github.com/<owner>/<repo>",
            ));
        }
        if !segment_ok(&self.workflow) || !self.workflow.starts_with(".github/workflows/") {
            return Err(refuse("workflow must be a file under .github/workflows/"));
        }
        if self.refs.is_empty() || !self.refs.starts_with("refs/") {
            return Err(refuse("refs must start with refs/"));
        }
        Ok(())
    }

    fn san_prefix(&self) -> String {
        format!("https://{}/{}@", self.repository, self.workflow)
    }
}

/// `*` matches any run of characters (including `/`); everything else is
/// literal.
#[must_use]
pub fn glob_matches(pattern: &str, value: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == value;
    }
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if !value.starts_with(first) || !value.ends_with(last) || value.len() < first.len() + last.len()
    {
        return false;
    }
    let mut rest = &value[first.len()..value.len() - last.len()];
    for middle in &parts[1..parts.len() - 1] {
        match rest.find(middle) {
            Some(at) => rest = &rest[at + middle.len()..],
            None => return false,
        }
    }
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBundle {
    media_type: String,
    verification_material: RawMaterial,
    message_signature: Option<RawMessageSignature>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMaterial {
    #[serde(default)]
    certificate: Option<RawBytes>,
    #[serde(default)]
    x509_certificate_chain: Option<RawChain>,
    #[serde(default)]
    tlog_entries: Vec<RawEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBytes {
    raw_bytes: String,
}

#[derive(Debug, Deserialize)]
struct RawChain {
    certificates: Vec<RawBytes>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMessageSignature {
    message_digest: RawDigest,
    signature: String,
}

#[derive(Debug, Deserialize)]
struct RawDigest {
    algorithm: String,
    digest: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEntry {
    log_index: String,
    log_id: RawLogId,
    kind_version: RawKindVersion,
    integrated_time: String,
    #[serde(default)]
    inclusion_promise: Option<RawPromise>,
    #[serde(default)]
    inclusion_proof: Option<RawProof>,
    canonicalized_body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLogId {
    key_id: String,
}

#[derive(Debug, Deserialize)]
struct RawKindVersion {
    kind: String,
    version: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPromise {
    signed_entry_timestamp: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProof {
    log_index: String,
    root_hash: String,
    tree_size: String,
    hashes: Vec<String>,
    checkpoint: RawCheckpoint,
}

#[derive(Debug, Deserialize)]
struct RawCheckpoint {
    envelope: String,
}

#[derive(Debug, Deserialize)]
struct HashedRekord {
    kind: String,
    #[serde(rename = "apiVersion")]
    api_version: String,
    spec: HashedRekordSpec,
}

#[derive(Debug, Deserialize)]
struct HashedRekordSpec {
    data: HashedRekordData,
    signature: HashedRekordSignature,
}

#[derive(Debug, Deserialize)]
struct HashedRekordData {
    hash: HashedRekordHash,
}

#[derive(Debug, Deserialize)]
struct HashedRekordHash {
    algorithm: String,
    value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HashedRekordSignature {
    content: String,
    public_key: HashedRekordKey,
}

#[derive(Debug, Deserialize)]
struct HashedRekordKey {
    content: String,
}

/// What a verified bundle proves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verified {
    /// The certificate's SAN: workflow URL and ref.
    pub identity: String,
    pub log_index: u64,
    pub integrated_time: OffsetDateTime,
}

/// Verify `bundle_json` for `artifact` signed by `identity` at `commit`.
pub fn verify(
    root: &TrustRoot,
    bundle_json: &str,
    artifact: &[u8],
    identity: &Identity,
    commit: Option<&str>,
) -> Result<Verified> {
    identity.validate()?;
    let bundle: RawBundle = serde_json::from_str(bundle_json)
        .map_err(|error| refuse(format!("invalid bundle: {error}")))?;
    if !bundle
        .media_type
        .starts_with("application/vnd.dev.sigstore.bundle")
    {
        return Err(refuse("not a Sigstore bundle"));
    }
    let leaf_der = match (
        &bundle.verification_material.certificate,
        &bundle.verification_material.x509_certificate_chain,
    ) {
        (Some(cert), _) => b64("certificate", &cert.raw_bytes)?,
        (None, Some(chain)) => b64(
            "certificate",
            &chain
                .certificates
                .first()
                .ok_or_else(|| refuse("empty certificate chain"))?
                .raw_bytes,
        )?,
        (None, None) => return Err(refuse("bundle has no certificate")),
    };
    let (_, leaf) =
        X509Certificate::from_der(&leaf_der).map_err(|_| refuse("invalid certificate"))?;
    let message = bundle
        .message_signature
        .as_ref()
        .ok_or_else(|| refuse("bundle has no message signature (DSSE is not supported)"))?;
    let digest = Sha256::digest(artifact);
    if message.message_digest.algorithm != "SHA2_256"
        || b64("digest", &message.message_digest.digest)? != digest.as_slice()
    {
        return Err(refuse("the bundle signs another artifact"));
    }
    let signature = b64("signature", &message.signature)?;

    let entry = match bundle.verification_material.tlog_entries.as_slice() {
        [] => return Err(refuse("bundle has no transparency log entry")),
        [entry] => entry,
        _ => return Err(refuse("bundle has more than one transparency log entry")),
    };
    let integrated_time = entry
        .integrated_time
        .parse::<i64>()
        .ok()
        .and_then(|seconds| OffsetDateTime::from_unix_timestamp(seconds).ok())
        .ok_or_else(|| refuse("invalid integrated time"))?;

    check_chain(root, &leaf, integrated_time)?;
    let san = check_identity(&leaf, identity, commit)?;
    check_validity(&leaf, integrated_time)?;
    let log_index = check_entry(root, entry, &digest, &signature, &leaf_der, integrated_time)?;
    check_artifact_signature(&leaf, artifact, &signature)?;
    Ok(Verified {
        identity: san,
        log_index,
        integrated_time,
    })
}

fn check_chain(root: &TrustRoot, leaf: &X509Certificate<'_>, at: OffsetDateTime) -> Result<()> {
    for authority in root
        .authorities
        .iter()
        .filter(|authority| authority.validity.contains(at))
    {
        let Ok(chain) = authority
            .chain
            .iter()
            .map(|der| {
                X509Certificate::from_der(der)
                    .map(|(_, cert)| cert)
                    .map_err(|_| ())
            })
            .collect::<std::result::Result<Vec<_>, ()>>()
        else {
            continue;
        };
        let Some(issuer) = chain.first() else {
            continue;
        };
        if leaf.verify_signature(Some(issuer.public_key())).is_err() {
            continue;
        }
        let links_ok = chain
            .windows(2)
            .all(|pair| pair[0].verify_signature(Some(pair[1].public_key())).is_ok());
        let root_ok = chain
            .last()
            .is_some_and(|top| top.verify_signature(None).is_ok());
        if links_ok && root_ok {
            return Ok(());
        }
    }
    Err(refuse(
        "certificate does not chain to a Sigstore authority valid at signing time",
    ))
}

/// Read a Fulcio extension value: a DER string (V2) or raw bytes (V1).
fn extension_text(cert: &X509Certificate<'_>, oid: &str, der: bool) -> Option<String> {
    let ext = cert
        .extensions()
        .iter()
        .find(|ext| ext.oid.to_id_string() == oid)?;
    let value = ext.value;
    if !der {
        return String::from_utf8(value.to_vec()).ok();
    }
    let (&tag, rest) = value.split_first()?;
    if !matches!(tag, 0x0c | 0x13 | 0x16) {
        return None;
    }
    let (&first, rest) = rest.split_first()?;
    let (len, body) = if first < 0x80 {
        (usize::from(first), rest)
    } else {
        let count = usize::from(first & 0x7f);
        if count == 0 || count > 2 || rest.len() < count {
            return None;
        }
        let len = rest[..count]
            .iter()
            .fold(0usize, |acc, byte| (acc << 8) | usize::from(*byte));
        (len, &rest[count..])
    };
    (body.len() == len)
        .then(|| String::from_utf8(body.to_vec()).ok())
        .flatten()
}

fn check_identity(
    leaf: &X509Certificate<'_>,
    identity: &Identity,
    commit: Option<&str>,
) -> Result<String> {
    let issuer = extension_text(leaf, OID_ISSUER_V2, true)
        .or_else(|| extension_text(leaf, OID_ISSUER_V1, false))
        .ok_or_else(|| refuse("certificate has no OIDC issuer"))?;
    if issuer != identity.issuer {
        return Err(refuse(format!(
            "issued for `{issuer}`, expected `{}`",
            identity.issuer
        )));
    }
    let san = leaf
        .subject_alternative_name()
        .ok()
        .flatten()
        .and_then(|ext| {
            ext.value.general_names.iter().find_map(|name| match name {
                GeneralName::URI(uri) => Some((*uri).to_string()),
                _ => None,
            })
        })
        .ok_or_else(|| refuse("certificate has no workflow identity"))?;
    let prefix = identity.san_prefix();
    let Some(workflow_ref) = san.strip_prefix(&prefix) else {
        return Err(refuse(format!(
            "signed by `{san}`, expected a run of `{prefix}…`"
        )));
    };
    if !glob_matches(&identity.refs, workflow_ref) {
        return Err(refuse(format!(
            "signed from `{workflow_ref}`, which does not match `{}`",
            identity.refs
        )));
    }
    let repository = extension_text(leaf, OID_SOURCE_REPOSITORY_URI, true)
        .ok_or_else(|| refuse("certificate has no source repository"))?;
    if repository != format!("https://{}", identity.repository) {
        return Err(refuse(format!(
            "built from `{repository}`, expected `https://{}`",
            identity.repository
        )));
    }
    if let Some(expected) = commit {
        let actual = extension_text(leaf, OID_SOURCE_REPOSITORY_DIGEST, true)
            .ok_or_else(|| refuse("certificate has no source commit"))?;
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(refuse(format!(
                "signed at commit {actual}, expected {expected}"
            )));
        }
    }
    Ok(san)
}

fn check_validity(leaf: &X509Certificate<'_>, at: OffsetDateTime) -> Result<()> {
    let seconds = at.unix_timestamp();
    let validity = leaf.validity();
    if seconds < validity.not_before.timestamp() || seconds > validity.not_after.timestamp() {
        return Err(refuse(
            "the log entry is outside the certificate's validity",
        ));
    }
    Ok(())
}

fn pem_to_der(pem: &str) -> Option<Vec<u8>> {
    let body: String = pem
        .lines()
        .filter(|line| !line.starts_with("-----"))
        .collect();
    base64::engine::general_purpose::STANDARD.decode(body).ok()
}

fn check_body(entry: &RawEntry, digest: &[u8], signature: &[u8], leaf_der: &[u8]) -> Result<()> {
    if entry.kind_version.kind != "hashedrekord" || entry.kind_version.version != "0.0.1" {
        return Err(refuse(format!(
            "unsupported log entry {} {}",
            entry.kind_version.kind, entry.kind_version.version
        )));
    }
    let body = b64("log entry body", &entry.canonicalized_body)?;
    let rekord: HashedRekord =
        serde_json::from_slice(&body).map_err(|_| refuse("invalid log entry body"))?;
    let matches = rekord.kind == "hashedrekord"
        && rekord.api_version == "0.0.1"
        && rekord.spec.data.hash.algorithm == "sha256"
        && rekord
            .spec
            .data
            .hash
            .value
            .eq_ignore_ascii_case(&hex::encode(digest))
        && b64("log signature", &rekord.spec.signature.content)? == signature
        && String::from_utf8(b64("log key", &rekord.spec.signature.public_key.content)?)
            .ok()
            .and_then(|pem| pem_to_der(&pem))
            .is_some_and(|der| der == leaf_der);
    if matches {
        Ok(())
    } else {
        Err(refuse(
            "the log entry does not match this artifact, signature or certificate",
        ))
    }
}

fn log_key_verify(log: &LogKey, message: &[u8], signature: &[u8]) -> bool {
    let Ok((_, spki)) = SubjectPublicKeyInfo::from_der(&log.spki) else {
        return false;
    };
    let algorithm: &dyn ring::signature::VerificationAlgorithm = match log.kind {
        LogKeyKind::EcdsaP256Sha256 => &ring::signature::ECDSA_P256_SHA256_ASN1,
        LogKeyKind::Ed25519 => &ring::signature::ED25519,
    };
    ring::signature::UnparsedPublicKey::new(algorithm, &spki.subject_public_key.data)
        .verify(message, signature)
        .is_ok()
}

fn check_promise(
    log: &LogKey,
    entry: &RawEntry,
    promise: &RawPromise,
    log_index: u64,
    integrated: i64,
) -> Result<()> {
    // Rekor signs the canonical JSON of these four fields, keys sorted.
    let payload = format!(
        r#"{{"body":"{}","integratedTime":{integrated},"logID":"{}","logIndex":{log_index}}}"#,
        entry.canonicalized_body,
        hex::encode(log.log_id)
    );
    let set = b64("signed entry timestamp", &promise.signed_entry_timestamp)?;
    if log_key_verify(log, payload.as_bytes(), &set) {
        Ok(())
    } else {
        Err(refuse("the signed entry timestamp does not verify"))
    }
}

fn hash_children(left: &[u8], right: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update([1u8]);
    hasher.update(left);
    hasher.update(right);
    hasher.finalize().into()
}

/// RFC 9162 §2.1.3.2: the root an inclusion proof implies.
fn inclusion_root(index: u64, size: u64, leaf: [u8; 32], proof: &[Vec<u8>]) -> Option<[u8; 32]> {
    if index >= size {
        return None;
    }
    let (mut fnode, mut snode, mut hash) = (index, size - 1, leaf);
    for sibling in proof {
        if snode == 0 {
            return None;
        }
        if fnode & 1 == 1 || fnode == snode {
            hash = hash_children(sibling, &hash);
            while fnode & 1 == 0 && fnode != 0 {
                fnode >>= 1;
                snode >>= 1;
            }
        } else {
            hash = hash_children(&hash, sibling);
        }
        fnode >>= 1;
        snode >>= 1;
    }
    (snode == 0).then_some(hash)
}

fn check_checkpoint(log: &LogKey, envelope: &str, root_hash: &[u8], size: u64) -> Result<()> {
    let (note, signatures) = envelope
        .split_once("\n\n")
        .ok_or_else(|| refuse("malformed checkpoint"))?;
    let text = format!("{note}\n");
    let mut lines = note.lines();
    let _origin = lines.next();
    let claimed_size = lines.next().and_then(|line| line.parse::<u64>().ok());
    let claimed_root = lines.next().map(|line| b64("checkpoint root", line));
    if claimed_size != Some(size)
        || !matches!(claimed_root, Some(Ok(ref root)) if root == root_hash)
    {
        return Err(refuse("checkpoint does not match the inclusion proof"));
    }
    let verified = signatures.lines().any(|line| {
        let Some(rest) = line.strip_prefix("\u{2014} ") else {
            return false;
        };
        let Some((_, signature)) = rest.rsplit_once(' ') else {
            return false;
        };
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(signature) else {
            return false;
        };
        bytes.len() > 4
            && bytes[..4] == log.log_id[..4]
            && log_key_verify(log, text.as_bytes(), &bytes[4..])
    });
    if verified {
        Ok(())
    } else {
        Err(refuse("checkpoint is not signed by the log"))
    }
}

fn check_proof(log: &LogKey, entry: &RawEntry, proof: &RawProof) -> Result<()> {
    let index: u64 = proof
        .log_index
        .parse()
        .map_err(|_| refuse("invalid proof index"))?;
    let size: u64 = proof
        .tree_size
        .parse()
        .map_err(|_| refuse("invalid tree size"))?;
    let body = b64("log entry body", &entry.canonicalized_body)?;
    let mut leaf = Sha256::new();
    leaf.update([0u8]);
    leaf.update(&body);
    let hashes = proof
        .hashes
        .iter()
        .map(|hash| b64("proof hash", hash))
        .collect::<Result<Vec<_>>>()?;
    let root_hash = b64("root hash", &proof.root_hash)?;
    let computed = inclusion_root(index, size, leaf.finalize().into(), &hashes)
        .ok_or_else(|| refuse("invalid inclusion proof"))?;
    if computed.as_slice() != root_hash {
        return Err(refuse("the inclusion proof does not lead to the root hash"));
    }
    check_checkpoint(log, &proof.checkpoint.envelope, &root_hash, size)
}

fn check_entry(
    root: &TrustRoot,
    entry: &RawEntry,
    digest: &[u8],
    signature: &[u8],
    leaf_der: &[u8],
    integrated_time: OffsetDateTime,
) -> Result<u64> {
    check_body(entry, digest, signature, leaf_der)?;
    let log_id = b64("log id", &entry.log_id.key_id)?;
    let log = root
        .log(&log_id)
        .filter(|log| log.validity.contains(integrated_time))
        .ok_or_else(|| refuse("the entry is in a log this trust root does not know"))?;
    let log_index: u64 = entry
        .log_index
        .parse()
        .map_err(|_| refuse("invalid log index"))?;
    let promise = entry
        .inclusion_promise
        .as_ref()
        .map(|promise| {
            check_promise(
                log,
                entry,
                promise,
                log_index,
                integrated_time.unix_timestamp(),
            )
        })
        .transpose()?;
    let proof = entry
        .inclusion_proof
        .as_ref()
        .map(|proof| check_proof(log, entry, proof))
        .transpose()?;
    if promise.is_none() && proof.is_none() {
        return Err(refuse(
            "the log entry has neither a signed timestamp nor an inclusion proof",
        ));
    }
    Ok(log_index)
}

fn check_artifact_signature(
    leaf: &X509Certificate<'_>,
    artifact: &[u8],
    signature: &[u8],
) -> Result<()> {
    let spki = leaf.public_key();
    let algorithm: &dyn ring::signature::VerificationAlgorithm =
        if spki.algorithm.algorithm.to_id_string() == OID_ED25519 {
            &ring::signature::ED25519
        } else {
            match spki
                .algorithm
                .parameters
                .as_ref()
                .and_then(|params| params.as_oid().ok())
                .map(|oid| oid.to_id_string())
                .as_deref()
            {
                Some(OID_EC_P256) => &ring::signature::ECDSA_P256_SHA256_ASN1,
                Some(OID_EC_P384) => &ring::signature::ECDSA_P384_SHA384_ASN1,
                _ => return Err(refuse("unsupported signing key")),
            }
        };
    ring::signature::UnparsedPublicKey::new(algorithm, &spki.subject_public_key.data)
        .verify(artifact, signature)
        .map_err(|_| refuse("the signature does not match the artifact"))
}

#[cfg(test)]
#[path = "sigstore_tests.rs"]
mod tests;
