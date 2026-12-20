//! Antre shell: a Tauri 2 window around the Antre web UI.
//!
//! - Desktop: a window on a local daemon (attached, sidecar or embedded) or
//!   a remote one. See `plans/research/tauri-spike.md`.
//! - Mobile (iOS, Android): a thin client of a remote daemon, signed in by
//!   device pairing. See `docs/src/mobile-app.md`.

#[cfg(target_vendor = "apple")]
mod apple_cookies;
mod own_page;
mod page_script;
mod pairing;
mod remote_url;
mod servers;
mod session;

#[cfg(desktop)]
mod app;
#[cfg(desktop)]
mod bench;
#[cfg(desktop)]
mod chat_alerts;
#[cfg(desktop)]
mod cli;
#[cfg(desktop)]
mod connect;
#[cfg(desktop)]
mod desktop;
#[cfg(desktop)]
mod desktop_main;
#[cfg(all(desktop, feature = "embedded"))]
mod embedded;
#[cfg(desktop)]
mod event_watch;
#[cfg(desktop)]
mod external_links;
#[cfg(desktop)]
mod probe;
#[cfg(desktop)]
mod render_scheme;
#[cfg(desktop)]
mod server_switch;
#[cfg(desktop)]
mod shell_key;
#[cfg(desktop)]
mod sidecar;

#[cfg(any(mobile, test))]
mod mobile;

#[cfg(test)]
mod pages_tests;

#[cfg(desktop)]
pub use desktop_main::run as desktop_main;
#[cfg(mobile)]
pub use mobile::run;
