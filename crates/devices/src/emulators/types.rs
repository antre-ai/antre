//! Devices, their ids and the input the pane and the agent may send.

use serde::{Deserialize, Serialize};

use crate::DeviceError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Android,
    Ios,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceState {
    /// Running and reachable.
    Booted,
    Booting,
    /// Known but stopped: an AVD or a shut down Simulator.
    Shutdown,
    Offline,
    /// A physical Android device that has not accepted this computer.
    Unauthorized,
}

/// What a device id names. Its string form (`android:<serial>`,
/// `avd:<name>`, `ios:<udid>`) is what clients and the agent pass around.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum DeviceId {
    Android(String),
    Avd(String),
    Ios(String),
}

fn is_serial(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

fn is_avd_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub(crate) fn is_udid(value: &str) -> bool {
    value.len() == 36
        && value.chars().enumerate().all(|(index, c)| match index {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

impl std::str::FromStr for DeviceId {
    type Err = DeviceError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        let invalid = || DeviceError::invalid("device id", value);
        let (kind, rest) = value.split_once(':').ok_or_else(invalid)?;
        match kind {
            "android" if is_serial(rest) => Ok(Self::Android(rest.to_string())),
            "avd" if is_avd_name(rest) => Ok(Self::Avd(rest.to_string())),
            "ios" if is_udid(rest) => Ok(Self::Ios(rest.to_string())),
            _ => Err(invalid()),
        }
    }
}

impl std::fmt::Display for DeviceId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Android(serial) => write!(f, "android:{serial}"),
            Self::Avd(name) => write!(f, "avd:{name}"),
            Self::Ios(udid) => write!(f, "ios:{udid}"),
        }
    }
}

impl Serialize for DeviceId {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for DeviceId {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        value.parse().map_err(serde::de::Error::custom)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: DeviceId,
    pub platform: Platform,
    pub name: String,
    pub state: DeviceState,
    /// An emulator or Simulator, not a physical device.
    pub virtual_device: bool,
    /// Input can be forwarded (iOS needs `idb`).
    pub can_input: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Key {
    Back,
    Home,
    Enter,
    Delete,
    AppSwitch,
    Tab,
    VolumeUp,
    VolumeDown,
    Power,
}

/// Input in fractions of the screen (0.0 at the top left, 1.0 at the
/// bottom right), so it does not depend on the frame's scale.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Input {
    Tap {
        x: f64,
        y: f64,
    },
    Swipe {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        #[serde(default)]
        duration_ms: Option<u32>,
    },
    Text {
        text: String,
    },
    Key {
        key: Key,
    },
}

/// Longest text one input may type.
pub const MAX_TEXT_CHARS: usize = 2_000;
const DEFAULT_SWIPE_MS: u32 = 300;
const MAX_SWIPE_MS: u32 = 5_000;

fn fraction(value: f64) -> Result<f64, DeviceError> {
    if value.is_finite() && (0.0..=1.0).contains(&value) {
        Ok(value)
    } else {
        Err(DeviceError::invalid("coordinate", value.to_string()))
    }
}

impl Input {
    /// Reject coordinates off the screen, oversized text and odd durations.
    pub fn validate(&self) -> Result<(), DeviceError> {
        match self {
            Self::Tap { x, y } => fraction(*x).and(fraction(*y)).map(drop),
            Self::Swipe {
                x1,
                y1,
                x2,
                y2,
                duration_ms,
            } => {
                for value in [x1, y1, x2, y2] {
                    fraction(*value)?;
                }
                match duration_ms {
                    Some(ms) if *ms == 0 || *ms > MAX_SWIPE_MS => {
                        Err(DeviceError::invalid("swipe duration", ms.to_string()))
                    },
                    _ => Ok(()),
                }
            },
            Self::Text { text } if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS => Err(
                DeviceError::invalid("text length", text.chars().count().to_string()),
            ),
            Self::Text { .. } | Self::Key { .. } => Ok(()),
        }
    }

    pub(crate) fn swipe_ms(duration_ms: Option<u32>) -> u32 {
        duration_ms.unwrap_or(DEFAULT_SWIPE_MS)
    }
}

/// A point in screen pixels of a `width` × `height` screen.
pub(crate) fn to_pixels(x: f64, y: f64, width: u32, height: u32) -> (u32, u32) {
    let scale = |fraction: f64, size: u32| {
        let max = f64::from(size.saturating_sub(1));
        (fraction * max).round().clamp(0.0, max) as u32
    };
    (scale(x, width), scale(y, height))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn ids_round_trip_and_reject_odd_values() {
        for text in [
            "android:emulator-5554",
            "android:192.168.1.4:5555",
            "avd:Pixel_9_API_36",
            "ios:272CE1D7-67C8-46B9-BC5C-F8FE9B8D6321",
        ] {
            let id: DeviceId = text.parse().unwrap();
            assert_eq!(id.to_string(), text);
        }
        for bad in [
            "",
            "android:",
            "android:a b",
            "android:$(reboot)",
            "avd:../x",
            "avd:a;b",
            "ios:booted",
            "ios:272CE1D7-67C8-46B9-BC5C-F8FE9B8D632Z",
            "desktop:1",
        ] {
            assert!(bad.parse::<DeviceId>().is_err(), "{bad}");
        }
    }

    #[test]
    fn ids_serialize_as_strings() {
        let id = DeviceId::Avd("Pixel".into());
        assert_eq!(serde_json::to_value(&id).unwrap(), "avd:Pixel");
        let back: DeviceId = serde_json::from_value(serde_json::json!("avd:Pixel")).unwrap();
        assert_eq!(back, id);
        assert!(serde_json::from_value::<DeviceId>(serde_json::json!("avd:a b")).is_err());
    }

    #[test]
    fn input_parses_and_validates() {
        let tap: Input =
            serde_json::from_value(serde_json::json!({"type": "tap", "x": 0.5, "y": 1.0})).unwrap();
        assert!(tap.validate().is_ok());
        assert!(Input::Tap { x: 1.2, y: 0.0 }.validate().is_err());
        assert!(
            Input::Tap {
                x: f64::NAN,
                y: 0.0
            }
            .validate()
            .is_err()
        );
        let swipe = Input::Swipe {
            x1: 0.1,
            y1: 0.9,
            x2: 0.1,
            y2: 0.1,
            duration_ms: Some(0),
        };
        assert!(swipe.validate().is_err());
        assert!(
            Input::Text {
                text: String::new()
            }
            .validate()
            .is_err()
        );
        assert!(
            Input::Text {
                text: "x".repeat(MAX_TEXT_CHARS + 1)
            }
            .validate()
            .is_err()
        );
        let key: Input =
            serde_json::from_value(serde_json::json!({"type": "key", "key": "app_switch"}))
                .unwrap();
        assert_eq!(key, Input::Key {
            key: Key::AppSwitch
        });
        assert!(
            serde_json::from_value::<Input>(
                serde_json::json!({"type": "shell", "command": "reboot"})
            )
            .is_err()
        );
    }

    #[test]
    fn fractions_map_onto_pixels() {
        assert_eq!(to_pixels(0.0, 0.0, 1080, 2400), (0, 0));
        assert_eq!(to_pixels(1.0, 1.0, 1080, 2400), (1079, 2399));
        assert_eq!(to_pixels(0.5, 0.25, 1081, 2401), (540, 600));
    }
}
