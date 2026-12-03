//! Devices the web UI previews and the agent drives on the gateway host:
//! Android emulators and devices (`adb`) and iOS Simulators (`simctl`,
//! `idb`).
//!
//! Security model: docs/src/previews.md.

pub mod emulators;
mod error;
pub mod frame;
pub mod runner;

pub use error::DeviceError;
