//! `antre mods`: offline checks on mod packages and registry releases, with
//! the same code the gateway uses. The `antre-ai/mods` registry CI runs
//! `verify-release` on every submitted release.

use std::path::PathBuf;

use {
    antre_mods::{
        ModId,
        distribution::{
            inspect,
            verify::{self, Signatures, TrustPolicy},
        },
    },
    clap::Subcommand,
};

#[derive(Subcommand)]
pub enum ModsAction {
    /// Print a package's id, version, capabilities and consent hash (JSON).
    Inspect {
        /// A package folder or a `.tar.zst` release archive.
        path: PathBuf,
    },
    /// Check a release archive against its registry entry: size, SHA-256,
    /// publisher signature, then id, version and consent hash.
    VerifyRelease {
        /// The registry index (`index.toml`) listing the release.
        #[arg(long)]
        index: PathBuf,
        #[arg(long)]
        id: String,
        #[arg(long)]
        version: String,
        #[arg(long)]
        archive: PathBuf,
        /// Sigstore bundle (`<archive>.sigstore.json`).
        #[arg(long)]
        sigstore: Option<PathBuf>,
        /// Minisign signature (`<archive>.minisig`).
        #[arg(long)]
        minisig: Option<PathBuf>,
    },
    /// Check a registry index signature against the pinned publish workflow.
    VerifyIndex {
        #[arg(long)]
        index: PathBuf,
        #[arg(long)]
        sigstore: Option<PathBuf>,
        #[arg(long)]
        minisig: Option<PathBuf>,
    },
}

fn read_optional(path: Option<PathBuf>) -> anyhow::Result<Option<String>> {
    path.map(std::fs::read_to_string)
        .transpose()
        .map_err(Into::into)
}

pub fn handle_mods(action: ModsAction) -> anyhow::Result<()> {
    let report = match action {
        ModsAction::Inspect { path } => serde_json::to_value(inspect::inspect(&path)?)?,
        ModsAction::VerifyRelease {
            index,
            id,
            version,
            archive,
            sigstore,
            minisig,
        } => {
            let signatures = Signatures {
                sigstore: read_optional(sigstore)?,
                minisign: read_optional(minisig)?,
            };
            serde_json::to_value(inspect::verify_release_files(
                &std::fs::read_to_string(index)?,
                &ModId::parse(&id)?,
                &version,
                &std::fs::read(archive)?,
                &signatures,
            )?)?
        },
        ModsAction::VerifyIndex {
            index,
            sigstore,
            minisig,
        } => {
            let signatures = Signatures {
                sigstore: read_optional(sigstore)?,
                minisign: read_optional(minisig)?,
            };
            let (index, record) = verify::verify_index(
                &TrustPolicy::production()?,
                &std::fs::read_to_string(index)?,
                &signatures,
            )?;
            serde_json::json!({ "serial": index.serial, "signature": record })
        },
    };
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}
