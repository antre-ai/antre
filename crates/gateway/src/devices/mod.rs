//! Agent tools that drive emulators and desktop windows on the gateway
//! host, and what they share with the panes' streams.
//! Security model: docs/src/previews.md.

#[cfg(feature = "desktop-preview")]
pub mod desktop_tool;
#[cfg(feature = "emulators")]
pub mod emulator_tool;
pub mod grants;
mod register;

pub use register::register_tools;
