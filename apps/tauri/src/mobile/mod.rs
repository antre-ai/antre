//! The mobile app: a thin client of a remote daemon.

mod push;

#[cfg(mobile)]
mod app;
#[cfg(target_os = "ios")]
mod keychain;

#[cfg(mobile)]
pub use app::run;
