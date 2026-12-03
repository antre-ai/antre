//! `antre mods inspect` / `verify-release`: read what a package or release
//! archive declares, and run the same release checks the gateway runs. The
//! registry repository's CI calls these, so it never reimplements them.

use std::path::Path;

use serde::Serialize;

use {
    super::{
        archive,
        index::Index,
        verify::{self, ExpectedRelease, SignatureRecord, Signatures, TrustPolicy},
    },
    crate::{
        capability::CapabilitySet,
        error::{Error, Result},
        id::ModId,
        manifest::{MANIFEST_FILE, ModManifest, SdkVersion},
        package::PackageLimits,
    },
};

/// What a package declares.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    pub id: ModId,
    pub version: String,
    pub sdk: SdkVersion,
    pub capabilities: Vec<String>,
    pub consent_hash: String,
}

impl Inspection {
    fn of(manifest: &ModManifest, capabilities: &CapabilitySet) -> Self {
        Self {
            id: manifest.id.clone(),
            version: manifest.version.clone(),
            sdk: manifest.sdk,
            capabilities: capabilities.iter().map(ToString::to_string).collect(),
            consent_hash: capabilities.consent_hash().to_string(),
        }
    }
}

fn read_manifest(dir: &Path) -> Result<ModManifest> {
    ModManifest::parse(&std::fs::read_to_string(dir.join(MANIFEST_FILE))?)
}

/// Inspect a package folder or a `.tar.zst` release archive.
pub fn inspect(path: &Path) -> Result<Inspection> {
    if path.is_dir() {
        let manifest = read_manifest(path)?;
        return Ok(Inspection::of(&manifest, &manifest.capabilities()));
    }
    inspect_archive(&std::fs::read(path)?)
}

fn inspect_archive(bytes: &[u8]) -> Result<Inspection> {
    let scratch = tempdir()?;
    let target = scratch.join("package");
    let result = archive::extract(bytes, &target, PackageLimits::default())
        .and_then(|()| read_manifest(&target))
        .map(|manifest| Inspection::of(&manifest, &manifest.capabilities()));
    let _ = std::fs::remove_dir_all(&scratch);
    result
}

fn tempdir() -> Result<std::path::PathBuf> {
    let nanos = time::OffsetDateTime::now_utc().unix_timestamp_nanos();
    let dir =
        std::env::temp_dir().join(format!("antre-mods-inspect-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// The outcome of `verify-release`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseReport {
    pub inspection: Inspection,
    pub signature: SignatureRecord,
    pub sha256: String,
}

/// Check a release archive against its entry in `index_text` exactly as a
/// gateway installing it would: size, hash, signature from the entry's
/// signer, then id, version and consent hash against the manifest.
pub fn verify_release_files(
    index_text: &str,
    id: &ModId,
    version: &str,
    archive_bytes: &[u8],
    signatures: &Signatures,
) -> Result<ReleaseReport> {
    let index = Index::parse(index_text)?;
    let entry = index
        .entry(id)
        .ok_or_else(|| Error::Signature(format!("{id} is not in the index")))?;
    let release = entry
        .release(version)
        .ok_or_else(|| Error::Signature(format!("{id} has no release {version}")))?;
    let verified = verify::verify_release(
        &TrustPolicy::production()?,
        entry,
        release,
        archive_bytes,
        signatures,
    )?;
    let inspection = inspect_archive(archive_bytes)?;
    let scratch = tempdir()?;
    let target = scratch.join("package");
    let checked = archive::extract(archive_bytes, &target, PackageLimits::default())
        .and_then(|()| read_manifest(&target))
        .and_then(|manifest| {
            ExpectedRelease::of(entry, release).check(&manifest, &manifest.capabilities())
        });
    let _ = std::fs::remove_dir_all(&scratch);
    checked?;
    Ok(ReleaseReport {
        inspection,
        signature: verified.signature,
        sha256: verified.sha256,
    })
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::distribution::{index::tests::sample, minisign::testing::TestKey},
    };

    fn fixture() -> std::path::PathBuf {
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../web/ui/e2e/fixtures/mods/ui-demo")
    }

    fn package(version: &str) -> Vec<u8> {
        let manifest = std::fs::read_to_string(fixture().join(MANIFEST_FILE))
            .unwrap()
            .replace("id          = \"acme.ui-demo\"", "id = \"acme.board\"")
            .replace(
                "version     = \"0.2.0\"",
                &format!("version = \"{version}\""),
            );
        let wasm = std::fs::read(fixture().join("server/ui_demo.wasm")).unwrap();
        archive::build(&[
            (MANIFEST_FILE, manifest.as_bytes()),
            ("server/ui_demo.wasm", &wasm),
        ])
    }

    #[test]
    fn inspects_folders_and_archives() {
        let folder = inspect(&fixture()).unwrap();
        assert_eq!(folder.id.to_string(), "acme.ui-demo");
        assert!(folder.capabilities.contains(&"ui:pane".to_string()));
        let bytes = package("0.1.0");
        let archived = inspect_archive(&bytes).unwrap();
        assert_eq!(archived.version, "0.1.0");
    }

    #[test]
    fn verify_release_files_matches_the_gateway_checks() {
        let key = TestKey::new(21);
        let bytes = package("0.1.0");
        let consent = inspect_archive(&bytes).unwrap().consent_hash;
        let sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&bytes));
        // A minisign-only entry for acme.board 0.1.0 with this archive.
        let index = sample(1, &key.public())
            .replace(&"0".repeat(64), &sha)
            .replacen("size = 10", &format!("size = {}", bytes.len()), 1)
            .replacen(&format!("consent_hash = \"{sha}\""), &format!("consent_hash = \"{consent}\""), 1)
            .replace("[mods.signer.sigstore]\nrepository = \"github.com/acme/board\"\nworkflow = \".github/workflows/release.yml\"\n", "");
        let id = ModId::parse("acme.board").unwrap();
        let signatures = Signatures {
            sigstore: None,
            minisign: Some(key.sign(&bytes, "antre-mod=acme.board@0.1.0")),
        };
        let report = verify_release_files(&index, &id, "0.1.0", &bytes, &signatures).unwrap();
        assert_eq!(report.inspection.consent_hash, consent);

        assert!(
            verify_release_files(&index, &id, "0.1.0", &bytes, &Signatures::default()).is_err()
        );
        assert!(verify_release_files(&index, &id, "0.9.0", &bytes, &signatures).is_err());
    }
}
