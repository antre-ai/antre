//! Push notification contract shared by the Antre daemon, its clients and the
//! push relay (`antre-courier`).
//!
//! - [`device`]: how a client registers a device and its transports.
//! - [`relay`]: the HTTP API between a daemon and a push relay.
//!
//! See `docs/src/push-notifications.md` for the architecture and the
//! encryption scheme.

pub mod device;
pub mod relay;

mod validate;

pub use {
    device::{
        ApnsEnvironment, DeviceKeys, DevicePlatform, DeviceRegistration, DeviceValidationError,
        PushTransport, TransportKind, UnifiedPushRoute,
    },
    relay::{
        RegisterRequest, RegisterResponse, RelayErrorBody, RelayErrorCode, RelayPushRequest,
        RelayPushResponse, RelayTarget, RelayValidationError, Urgency,
    },
};
