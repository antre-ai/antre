//! `[push]`: push notifications to mobile devices.

use {
    super::{deserialize_option_secret, serialize_option_secret},
    secrecy::Secret,
    serde::{Deserialize, Serialize},
};

/// Push notification settings.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PushConfig {
    /// Relay used for APNS, FCM and relayed UnifiedPush devices
    /// (`[push.relay]`). Browsers and desktop shells use Web Push directly
    /// and never go through it.
    pub relay: PushRelayConfig,
}

/// The push relay (`antre-courier`) this daemon registers with.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PushRelayConfig {
    /// Relay base URL. Unset disables relayed transports: devices fall back
    /// to their direct transports (Web Push, direct UnifiedPush).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Key from the relay operator, for relays that do not accept open
    /// registration.
    #[serde(
        skip_serializing_if = "Option::is_none",
        serialize_with = "serialize_option_secret",
        deserialize_with = "deserialize_option_secret"
    )]
    pub registration_key: Option<Secret<String>>,
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, secrecy::ExposeSecret};

    #[test]
    fn relay_settings_round_trip_through_toml() {
        let parsed: PushConfig = toml::from_str(
            "[relay]\nurl = \"https://push.example.org\"\nregistration_key = \"invite\"\n",
        )
        .unwrap();
        assert_eq!(
            parsed.relay.url.as_deref(),
            Some("https://push.example.org")
        );
        assert_eq!(
            parsed
                .relay
                .registration_key
                .as_ref()
                .map(|key| key.expose_secret().as_str()),
            Some("invite")
        );
        assert!(!format!("{parsed:?}").contains("invite"));
    }

    #[test]
    fn relay_is_disabled_by_default() {
        let parsed: PushConfig = toml::from_str("").unwrap();
        assert!(parsed.relay.url.is_none());
        assert!(parsed.relay.registration_key.is_none());
    }
}
