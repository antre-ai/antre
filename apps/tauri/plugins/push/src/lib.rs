//! Native push registration for the Antre mobile app.
//!
//! The Swift side owns the device's Web Push keys (Keychain, shared with the
//! Notification Service Extension that decrypts pushes) and the APNS token.
//! The app reads them with [`AntrePush::registration`] and registers the
//! device with its daemon itself.

mod error;
mod models;
mod plugin;

pub use {
    error::{Error, Result},
    models::{NativeRegistration, NotificationPermission, OpenedNotification},
    plugin::{AntrePush, AntrePushExt, init},
};
