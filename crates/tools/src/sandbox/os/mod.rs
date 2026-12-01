//! OS-level sandbox backends: Seatbelt (macOS), bubblewrap (Linux),
//! bubblewrap inside WSL 2 and AppContainer + Job Object (Windows).
//!
//! Lighter than containers: commands run on the host under a kernel-enforced
//! policy built from the same rules on both platforms (see `policy`).

pub mod appcontainer;
#[cfg(windows)]
mod appcontainer_win;
pub mod backend;
pub mod bwrap;
pub mod policy;
pub mod proxy_relay;
pub mod seatbelt;
pub mod wsl;

#[cfg(test)]
mod escape_tests;

pub use {
    backend::{OsSandbox, OsSandboxDirs, OsSandboxKind},
    policy::{OsNetworkAccess, OsSandboxPolicy},
};
