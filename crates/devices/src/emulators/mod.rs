//! Android emulators and devices, iOS Simulators.

mod android;
mod hub;
mod ios;
mod types;

pub use {
    android::Adb,
    hub::{Availability, Emulators},
    ios::Simctl,
    types::{Device, DeviceId, DeviceState, Input, Key, MAX_TEXT_CHARS, Platform},
};
