//! Devices the web UI previews and the agent drives on the gateway host:
//! Android emulators and devices (`adb`), iOS Simulators (`simctl`, `idb`)
//! and, with the `desktop` feature, windows of desktop applications.
//!
//! Security model: docs/src/previews.md.

pub mod desktop;
pub mod emulators;
mod error;
pub mod frame;
pub mod runner;

pub use error::DeviceError;
