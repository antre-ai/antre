//! Installs and updates from the signed registry. Network access stays in
//! the gateway; this module accepts an index only after its signature check
//! and rollback check, and installs an archive only after
//! [`verify_release`] accepted it.

use std::fs;

use {serde::Serialize, time::OffsetDateTime, tracing::info};

pub use crate::distribution::verify::ExpectedRelease;
use {
    super::{InstallOutcome, ModService, lock},
    crate::{
        distribution::{
            archive,
            index::{Entry, Index, Tier},
            verify::{self, Signatures, TrustPolicy, VerifiedRelease},
        },
        error::{Error, Result},
        id::ModId,
        state::{ModSource, Provenance},
    },
};

/// A registry entry as the Mods page lists it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryEntryView {
    pub id: ModId,
    pub name: String,
    pub description: String,
    pub tier: Tier,
    pub latest: Option<LatestView>,
    pub signer: SignerView,
}

#[derive(Debug, Clone, Serialize)]
pub struct LatestView {
    pub version: String,
    pub sdk: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SignerView {
    pub sigstore: Option<SigstoreView>,
    pub minisign: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SigstoreView {
    pub repository: String,
    pub workflow: String,
}

/// An installed registry mod with a newer release.
#[derive(Debug, Clone, Serialize)]
pub struct UpdateView {
    pub id: ModId,
    pub installed: String,
    pub available: String,
}

impl From<&Entry> for RegistryEntryView {
    fn from(entry: &Entry) -> Self {
        Self {
            id: entry.id.clone(),
            name: entry.name.clone(),
            description: entry.description.clone(),
            tier: entry.tier,
            latest: entry.latest().map(|release| LatestView {
                version: release.version.clone(),
                sdk: release.sdk.clone(),
            }),
            signer: SignerView {
                sigstore: entry.signer.sigstore.as_ref().map(|identity| SigstoreView {
                    repository: identity.repository.clone(),
                    workflow: identity.workflow.clone(),
                }),
                minisign: entry.signer.minisign.is_some(),
            },
        }
    }
}

impl ModService {
    /// Highest index serial accepted so far.
    #[must_use]
    pub fn registry_serial(&self) -> Option<u64> {
        lock(&self.state).registry_serial
    }

    /// Verify an index's signature and refuse a rollback; remember its
    /// serial. A stale index is returned (listing still works) and the
    /// caller refuses installs from it.
    pub fn accept_index(
        &self,
        policy: &TrustPolicy,
        text: &str,
        signatures: &Signatures,
        now: OffsetDateTime,
    ) -> Result<Index> {
        let (index, record) = verify::verify_index(policy, text, signatures)?;
        let mut state = lock(&self.state);
        index.check_freshness(state.registry_serial, now, true)?;
        if state.registry_serial.is_none_or(|last| index.serial > last) {
            state.registry_serial = Some(index.serial);
            self.save(&state)?;
        }
        info!(serial = index.serial, signer = %record.identity, "registry index accepted");
        Ok(index)
    }

    /// Install or update from an archive [`verify::verify_release`] accepted.
    /// The archive is extracted into the staging area and goes through the
    /// same checks as a local folder, then the manifest is matched against
    /// what the index promised.
    pub fn install_release(
        &self,
        registry: &str,
        archive_bytes: &[u8],
        expected: &ExpectedRelease,
        verified: VerifiedRelease,
    ) -> Result<InstallOutcome> {
        let target = self.settings.dir.join("staging").join(format!(
            "release-{}-{}",
            expected.id,
            &verified.sha256[..16]
        ));
        if target.exists() {
            fs::remove_dir_all(&target)?;
        }
        archive::extract(archive_bytes, &target, self.settings.package_limits)?;
        let source = ModSource::Registry {
            registry: registry.to_string(),
            version: expected.version.clone(),
        };
        let provenance = Provenance {
            signer: verified.signer,
            signature: verified.signature,
            tier: verified.tier,
        };
        let result = self.install_dir(&target, source, Some(provenance), Some(expected));
        let _ = fs::remove_dir_all(&target);
        result
    }

    /// Registry-installed mods with a newer, unyanked release in `index`.
    #[must_use]
    pub fn updates(&self, index: &Index) -> Vec<UpdateView> {
        let state = lock(&self.state);
        state
            .mods
            .iter()
            .filter(|(_, installed)| matches!(installed.source, ModSource::Registry { .. }))
            .filter_map(|(id, installed)| {
                let latest = index.entry(id)?.latest()?;
                let newer = semver::Version::parse(&latest.version).ok()?
                    > semver::Version::parse(&installed.version).ok()?;
                let already_pending = installed
                    .pending_update
                    .as_ref()
                    .is_some_and(|pending| pending.version == latest.version);
                (newer && !already_pending).then(|| UpdateView {
                    id: id.clone(),
                    installed: installed.version.clone(),
                    available: latest.version.clone(),
                })
            })
            .collect()
    }

    /// Where an installed mod came from, for `mods.update`.
    pub fn installed_source(&self, id: &ModId) -> Result<ModSource> {
        lock(&self.state)
            .mods
            .get(id)
            .map(|installed| installed.source.clone())
            .ok_or_else(|| Error::NotInstalled(id.clone()))
    }
}

/// Refuse installs and updates from an expired index.
pub fn require_fresh(index: &Index, now: OffsetDateTime) -> Result<()> {
    index.check_freshness(None, now, false)
}

#[cfg(test)]
#[path = "service_registry_tests.rs"]
mod tests;
