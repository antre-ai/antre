use serde::{Deserialize, Serialize};

/// Whether the user lets the app show notifications.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotificationPermission {
    Granted,
    Denied,
}

/// What the native side knows about this device's push setup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRegistration {
    /// Stable random device id, kept with the keys.
    pub id: String,
    /// Uncompressed P-256 public key, unpadded base64url.
    pub p256dh: String,
    /// 16-byte auth secret, unpadded base64url.
    pub auth: String,
    pub permission: NotificationPermission,
    /// Hex APNS device token, absent when permission is denied or APNS
    /// registration failed.
    #[serde(default)]
    pub apns_token: Option<String>,
    /// Debug builds get sandbox tokens.
    #[serde(default)]
    pub apns_sandbox: bool,
    /// FCM registration token (Android), absent when permission is denied,
    /// the build has no Firebase configuration or FCM did not answer.
    #[serde(default)]
    pub fcm_token: Option<String>,
    /// Why there is no token.
    #[serde(default)]
    pub error: Option<String>,
}

/// A notification the user tapped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedNotification {
    /// Daemon path to open, from the decrypted payload.
    #[serde(default)]
    pub url: Option<String>,
}
