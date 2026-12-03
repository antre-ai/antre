//! Signed distribution: the registry index, release archives and their
//! Sigstore or minisign signatures. Design: plans/2026-11-28-plan-mods-sdk.md
//! §10 and docs/src/mods.md § Registry.

pub mod archive;
pub mod index;
pub mod inspect;
pub mod minisign;
pub mod sigstore;
pub mod trust_root;
pub mod verify;
