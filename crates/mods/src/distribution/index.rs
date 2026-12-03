//! The registry index (`index.toml` in the `antre-ai/mods` repository): one
//! entry per mod, with its signer and released versions. The index itself
//! is signed (see [`super::verify::verify_index`]); a client accepts it only
//! with a serial not lower than the last one it accepted and an expiry in
//! the future.

use {
    serde::{Deserialize, Serialize},
    time::OffsetDateTime,
};

use {
    super::sigstore::Identity,
    crate::{
        error::{Error, Result},
        id::ModId,
    },
};

const MAX_ENTRIES: usize = 5000;
const MAX_VERSIONS: usize = 200;
const MAX_TEXT: usize = 1024;

/// How a mod's releases are signed. A mod may name both; either valid
/// signature is accepted.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Signer {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sigstore: Option<Identity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minisign: Option<MinisignSigner>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MinisignSigner {
    /// Public key, `RW…`.
    pub key: String,
}

impl Signer {
    /// Whether `new` keeps every scheme `self` had with the same identity
    /// (adding a scheme is not a change; removing or replacing one is).
    #[must_use]
    pub fn is_kept_by(&self, new: &Self) -> bool {
        let sigstore_kept = self
            .sigstore
            .as_ref()
            .is_none_or(|old| new.sigstore.as_ref() == Some(old));
        let minisign_kept = self
            .minisign
            .as_ref()
            .is_none_or(|old| new.minisign.as_ref() == Some(old));
        sigstore_kept && minisign_kept
    }

    fn validate(&self, id: &str) -> Result<()> {
        if self.sigstore.is_none() && self.minisign.is_none() {
            return Err(invalid(format!("`{id}` names no signer")));
        }
        if let Some(identity) = &self.sigstore {
            identity
                .validate()
                .map_err(|error| invalid(format!("`{id}`: {error}")))?;
        }
        if let Some(minisign) = &self.minisign {
            super::minisign::PublicKey::parse(&minisign.key)
                .map_err(|error| invalid(format!("`{id}`: {error}")))?;
        }
        Ok(())
    }
}

/// Maintainer-assigned trust tier shown at install.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    /// Reviewed index entry.
    #[default]
    Registry,
    /// Publisher identity checked by maintainers.
    Verified,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Release {
    pub version: String,
    pub sdk: String,
    /// `https://` URL of `<id>-<version>.tar.zst`; signatures are at
    /// `<url>.sigstore.json` and `<url>.minisig`.
    pub url: String,
    /// SHA-256 of the archive, hex.
    pub sha256: String,
    pub size: u64,
    /// Commit the release was built from; required with a Sigstore signer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    /// Consent hash of the release's capabilities, checked after download.
    pub consent_hash: String,
    #[serde(default)]
    pub yanked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub id: ModId,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tier: Tier,
    pub signer: Signer,
    pub versions: Vec<Release>,
}

impl Entry {
    /// Newest release that is not yanked.
    #[must_use]
    pub fn latest(&self) -> Option<&Release> {
        self.versions
            .iter()
            .filter(|release| !release.yanked)
            .filter_map(|release| {
                semver::Version::parse(&release.version)
                    .ok()
                    .map(|version| (version, release))
            })
            .max_by(|left, right| left.0.cmp(&right.0))
            .map(|(_, release)| release)
    }

    #[must_use]
    pub fn release(&self, version: &str) -> Option<&Release> {
        self.versions
            .iter()
            .find(|release| release.version == version && !release.yanked)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Index {
    pub schema: u32,
    /// Increases with every publish; a lower serial is a rollback.
    pub serial: u64,
    #[serde(with = "toml_time")]
    pub generated: OffsetDateTime,
    /// After this date the index is stale: installed mods keep working,
    /// installs and updates are refused.
    #[serde(with = "toml_time")]
    pub expires: OffsetDateTime,
    #[serde(default)]
    pub mods: Vec<Entry>,
}

/// Dates written as TOML datetimes (`2027-01-01T00:00:00Z`) or RFC 3339
/// strings.
mod toml_time {
    use {
        serde::{Deserialize, Deserializer, Serializer},
        time::{OffsetDateTime, format_description::well_known::Rfc3339},
    };

    pub fn serialize<S: Serializer>(
        value: &OffsetDateTime,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        let text = value.format(&Rfc3339).map_err(serde::ser::Error::custom)?;
        serializer.serialize_str(&text)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<OffsetDateTime, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            Native(toml::value::Datetime),
            Text(String),
        }
        let text = match Raw::deserialize(deserializer)? {
            Raw::Native(datetime) => datetime.to_string(),
            Raw::Text(text) => text,
        };
        OffsetDateTime::parse(&text, &Rfc3339).map_err(serde::de::Error::custom)
    }
}

fn invalid(message: impl Into<String>) -> Error {
    Error::Signature(format!("registry index: {}", message.into()))
}

fn check_hex(field: &str, value: &str, len: usize) -> Result<()> {
    if value.len() == len && value.chars().all(|ch| ch.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(invalid(format!("`{field}` must be {len} hex characters")))
    }
}

impl Index {
    /// Parse and validate (without checking signature, serial or expiry).
    pub fn parse(text: &str) -> Result<Self> {
        let index: Self = toml::from_str(text).map_err(|error| invalid(error.to_string()))?;
        if index.schema != 1 {
            return Err(invalid(format!("unsupported schema {}", index.schema)));
        }
        if index.mods.len() > MAX_ENTRIES {
            return Err(invalid("too many entries"));
        }
        let mut seen = std::collections::BTreeSet::new();
        for entry in &index.mods {
            let id = entry.id.to_string();
            if entry.id.is_host_owned() {
                return Err(invalid(format!("`{id}` uses a reserved publisher")));
            }
            if !seen.insert(&entry.id) {
                return Err(invalid(format!("duplicate entry `{id}`")));
            }
            if entry.name.is_empty() || entry.name.len() > 80 || entry.description.len() > MAX_TEXT
            {
                return Err(invalid(format!(
                    "`{id}` has an invalid name or description"
                )));
            }
            entry.signer.validate(&id)?;
            if entry.versions.is_empty() || entry.versions.len() > MAX_VERSIONS {
                return Err(invalid(format!("`{id}` lists no or too many versions")));
            }
            for release in &entry.versions {
                semver::Version::parse(&release.version)
                    .map_err(|_| invalid(format!("`{id}` version `{}`", release.version)))?;
                if !release.url.starts_with("https://") {
                    return Err(invalid(format!("`{id}` release URLs must be https")));
                }
                check_hex("sha256", &release.sha256, 64)?;
                check_hex("consent_hash", &release.consent_hash, 64)?;
                match (&entry.signer.sigstore, &release.commit) {
                    (Some(_), None) => {
                        return Err(invalid(format!(
                            "`{id}` {} needs `commit` for its Sigstore signer",
                            release.version
                        )));
                    },
                    (_, Some(commit)) => check_hex("commit", commit, 40)?,
                    (None, None) => {},
                }
            }
        }
        Ok(index)
    }

    /// Refuse a rollback (serial lower than the last accepted) and, unless
    /// `allow_stale`, an expired index.
    pub fn check_freshness(
        &self,
        last_serial: Option<u64>,
        now: OffsetDateTime,
        allow_stale: bool,
    ) -> Result<()> {
        if let Some(last) = last_serial
            && self.serial < last
        {
            return Err(invalid(format!(
                "serial {} is older than the last accepted {last} (rollback refused)",
                self.serial
            )));
        }
        if !allow_stale && self.is_stale(now) {
            return Err(invalid(format!(
                "expired on {}; installs and updates wait for a fresh index",
                self.expires
            )));
        }
        Ok(())
    }

    #[must_use]
    pub fn is_stale(&self, now: OffsetDateTime) -> bool {
        now > self.expires
    }

    #[must_use]
    pub fn entry(&self, id: &ModId) -> Option<&Entry> {
        self.mods.iter().find(|entry| &entry.id == id)
    }
}

#[cfg(test)]
#[path = "index_tests.rs"]
pub(crate) mod tests;
