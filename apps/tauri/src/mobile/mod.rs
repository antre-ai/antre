//! The mobile app: a thin client of one remote daemon.

mod push;
mod server;
mod session;

#[cfg(mobile)]
mod app;
#[cfg(target_os = "ios")]
mod keychain;

#[cfg(mobile)]
pub use app::run;
