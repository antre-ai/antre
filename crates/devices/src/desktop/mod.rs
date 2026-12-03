//! Windows of desktop applications on the gateway host: listing, capture
//! and input, limited to the apps of `tools.desktop.apps`.

mod hub;
#[cfg(all(feature = "desktop", any(target_os = "macos", target_os = "windows")))]
mod system;
mod types;

pub use {
    hub::Desktop,
    types::{Backend, Button, DesktopInput, DesktopKey, Event, WindowInfo, WindowSnapshot},
};
