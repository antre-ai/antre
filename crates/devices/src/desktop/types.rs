//! Windows, the input clients may send to one, and the low-level events a
//! backend turns into system input.

use {
    image::DynamicImage,
    serde::{Deserialize, Serialize},
};

use crate::DeviceError;

/// A window as the system reports it, in screen points.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowSnapshot {
    pub id: u32,
    pub app: String,
    pub title: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub minimized: bool,
    pub focused: bool,
}

impl WindowSnapshot {
    #[must_use]
    pub fn contains(&self, x: i32, y: i32) -> bool {
        let right = i64::from(self.x) + i64::from(self.width);
        let bottom = i64::from(self.y) + i64::from(self.height);
        i64::from(x) >= i64::from(self.x)
            && i64::from(x) < right
            && i64::from(y) >= i64::from(self.y)
            && i64::from(y) < bottom
    }
}

/// What clients see of a window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: u32,
    pub app: String,
    pub title: String,
    pub width: u32,
    pub height: u32,
    pub focused: bool,
}

impl From<&WindowSnapshot> for WindowInfo {
    fn from(window: &WindowSnapshot) -> Self {
        Self {
            id: window.id,
            app: window.app.clone(),
            title: window.title.clone(),
            width: window.width,
            height: window.height,
            focused: window.focused,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Button {
    #[default]
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DesktopKey {
    Enter,
    Delete,
    ForwardDelete,
    Tab,
    Escape,
    Space,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
}

/// Input in fractions of the window (0.0 top left, 1.0 bottom right).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DesktopInput {
    Click {
        x: f64,
        y: f64,
        #[serde(default)]
        button: Button,
        #[serde(default)]
        double: bool,
    },
    Drag {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
    },
    Scroll {
        x: f64,
        y: f64,
        /// Lines, positive scrolls down.
        dy: i32,
    },
    Text {
        text: String,
    },
    Key {
        key: DesktopKey,
    },
}

/// Longest text one input may type.
pub const MAX_TEXT_CHARS: usize = 2_000;
const MAX_SCROLL_LINES: i32 = 50;

fn fraction(value: f64) -> Result<f64, DeviceError> {
    if value.is_finite() && (0.0..=1.0).contains(&value) {
        Ok(value)
    } else {
        Err(DeviceError::invalid("coordinate", value.to_string()))
    }
}

impl DesktopInput {
    pub fn validate(&self) -> Result<(), DeviceError> {
        match self {
            Self::Click { x, y, .. } => fraction(*x).and(fraction(*y)).map(drop),
            Self::Drag { x1, y1, x2, y2 } => {
                for value in [x1, y1, x2, y2] {
                    fraction(*value)?;
                }
                Ok(())
            },
            Self::Scroll { x, y, dy } => {
                fraction(*x)?;
                fraction(*y)?;
                if *dy == 0 || dy.abs() > MAX_SCROLL_LINES {
                    return Err(DeviceError::invalid("scroll amount", dy.to_string()));
                }
                Ok(())
            },
            Self::Text { text } if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS => Err(
                DeviceError::invalid("text length", text.chars().count().to_string()),
            ),
            Self::Text { .. } | Self::Key { .. } => Ok(()),
        }
    }

    /// Keyboard input goes to the focused window, wherever the pointer is.
    #[must_use]
    pub fn is_keyboard(&self) -> bool {
        matches!(self, Self::Text { .. } | Self::Key { .. })
    }
}

/// One system input event, in absolute screen points.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    MoveTo { x: i32, y: i32 },
    Press(Button),
    Release(Button),
    Click { button: Button, count: u8 },
    Scroll(i32),
    Text(String),
    Key(DesktopKey),
}

/// The system side: list, capture and send input. Implemented with the OS
/// capture and input APIs; tests use a scripted one.
pub trait Backend: Send + Sync {
    /// Windows on screen, front to back.
    fn windows(&self) -> Result<Vec<WindowSnapshot>, DeviceError>;
    fn capture(&self, id: u32) -> Result<DynamicImage, DeviceError>;
    fn send(&self, events: &[Event]) -> Result<(), DeviceError>;
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn inputs_parse_and_validate() {
        let click: DesktopInput =
            serde_json::from_value(serde_json::json!({ "type": "click", "x": 0.5, "y": 0.5 }))
                .unwrap();
        assert_eq!(click, DesktopInput::Click {
            x: 0.5,
            y: 0.5,
            button: Button::Left,
            double: false
        });
        assert!(click.validate().is_ok() && !click.is_keyboard());
        assert!(
            DesktopInput::Scroll {
                x: 0.1,
                y: 0.1,
                dy: 0
            }
            .validate()
            .is_err()
        );
        assert!(
            DesktopInput::Drag {
                x1: 0.0,
                y1: 0.0,
                x2: 1.1,
                y2: 0.0
            }
            .validate()
            .is_err()
        );
        assert!(DesktopInput::Text { text: "a".into() }.is_keyboard());
        assert!(
            serde_json::from_value::<DesktopInput>(
                serde_json::json!({ "type": "run", "command": "x" })
            )
            .is_err()
        );
        let key: DesktopInput =
            serde_json::from_value(serde_json::json!({ "type": "key", "key": "page_down" }))
                .unwrap();
        assert_eq!(key, DesktopInput::Key {
            key: DesktopKey::PageDown
        });
    }

    #[test]
    fn bounds_contain_their_own_points_only() {
        let window = WindowSnapshot {
            id: 1,
            app: "A".into(),
            title: String::new(),
            x: 100,
            y: 50,
            width: 200,
            height: 100,
            minimized: false,
            focused: false,
        };
        assert!(window.contains(100, 50));
        assert!(window.contains(299, 149));
        assert!(!window.contains(300, 149));
        assert!(!window.contains(99, 60));
    }
}
