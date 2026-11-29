//! Live view of a browser page over CDP: screencast frames out, mouse,
//! keyboard and navigation in. Used by the web UI's Browser pane.

use {
    chromiumoxide::{
        Page,
        cdp::browser_protocol::{
            input::{
                DispatchKeyEventParams, DispatchKeyEventType, DispatchMouseEventParams,
                DispatchMouseEventType, InsertTextParams, MouseButton,
            },
            page::{
                EventScreencastFrame, GetNavigationHistoryParams, NavigateToHistoryEntryParams,
                ScreencastFrameAckParams, StartScreencastFormat, StartScreencastParams,
                StopScreencastParams,
            },
        },
    },
    futures::{Stream, StreamExt},
    serde::{Deserialize, Serialize},
};

use crate::error::Error;

const JPEG_QUALITY: i64 = 60;

fn cdp(error: impl std::fmt::Display) -> Error {
    Error::Cdp(error.to_string())
}

/// One JPEG frame and the page geometry it shows.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    /// Base64 JPEG.
    pub data: String,
    /// Page width and height in CSS pixels, to map pointer positions back.
    pub device_width: f64,
    pub device_height: f64,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PointerKind {
    Down,
    Up,
    Move,
    Wheel,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PointerButton {
    None,
    Left,
    Middle,
    Right,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum KeyKind {
    Down,
    Up,
}

/// Input from the person watching the page. Coordinates are CSS pixels.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ViewInput {
    Pointer {
        kind: PointerKind,
        x: f64,
        y: f64,
        #[serde(default = "no_button")]
        button: PointerButton,
        #[serde(default)]
        click_count: i64,
        #[serde(default)]
        delta_x: f64,
        #[serde(default)]
        delta_y: f64,
        #[serde(default)]
        modifiers: i64,
    },
    Key {
        kind: KeyKind,
        key: String,
        #[serde(default)]
        code: String,
        #[serde(default)]
        modifiers: i64,
    },
    Text {
        text: String,
    },
}

fn no_button() -> PointerButton {
    PointerButton::None
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ViewNavigation {
    Goto { url: String },
    Back,
    Forward,
    Reload,
}

/// Start the screencast; frames arrive until the stream is dropped and
/// [`stop`] is called. Each frame is acknowledged so Chrome keeps sending.
pub async fn start(
    page: &Page,
    max_width: i64,
    max_height: i64,
) -> Result<impl Stream<Item = Frame> + Send + use<>, Error> {
    let events = page
        .event_listener::<EventScreencastFrame>()
        .await
        .map_err(cdp)?;
    let params = StartScreencastParams::builder()
        .format(StartScreencastFormat::Jpeg)
        .quality(JPEG_QUALITY)
        .max_width(max_width)
        .max_height(max_height)
        .every_nth_frame(1)
        .build();
    page.execute(params).await.map_err(cdp)?;
    let page = page.clone();
    Ok(events.then(move |event| {
        let page = page.clone();
        async move {
            let _ = page
                .execute(ScreencastFrameAckParams::new(event.session_id))
                .await;
            Frame {
                data: AsRef::<str>::as_ref(&event.data).to_string(),
                device_width: event.metadata.device_width,
                device_height: event.metadata.device_height,
            }
        }
    }))
}

pub async fn stop(page: &Page) {
    let _ = page.execute(StopScreencastParams::default()).await;
}

fn mouse_type(kind: PointerKind) -> DispatchMouseEventType {
    match kind {
        PointerKind::Down => DispatchMouseEventType::MousePressed,
        PointerKind::Up => DispatchMouseEventType::MouseReleased,
        PointerKind::Move => DispatchMouseEventType::MouseMoved,
        PointerKind::Wheel => DispatchMouseEventType::MouseWheel,
    }
}

fn mouse_button(button: PointerButton) -> MouseButton {
    match button {
        PointerButton::None => MouseButton::None,
        PointerButton::Left => MouseButton::Left,
        PointerButton::Middle => MouseButton::Middle,
        PointerButton::Right => MouseButton::Right,
    }
}

/// Windows virtual key codes Chrome needs to act on non-printing keys.
#[must_use]
pub fn virtual_key_code(key: &str) -> Option<i64> {
    Some(match key {
        "Backspace" => 8,
        "Tab" => 9,
        "Enter" => 13,
        "Shift" => 16,
        "Control" => 17,
        "Alt" => 18,
        "Escape" => 27,
        " " => 32,
        "PageUp" => 33,
        "PageDown" => 34,
        "End" => 35,
        "Home" => 36,
        "ArrowLeft" => 37,
        "ArrowUp" => 38,
        "ArrowRight" => 39,
        "ArrowDown" => 40,
        "Delete" => 46,
        "Meta" => 91,
        _ => return None,
    })
}

/// Printing keys are sent as text with their key down; others as raw keys.
fn key_text(key: &str, modifiers: i64) -> Option<String> {
    const CTRL_OR_META: i64 = 2 | 4;
    if modifiers & CTRL_OR_META != 0 {
        return None;
    }
    match key {
        "Enter" => Some("\r".into()),
        key if key.chars().count() == 1 => Some(key.to_string()),
        _ => None,
    }
}

pub async fn dispatch(page: &Page, input: ViewInput) -> Result<(), Error> {
    match input {
        ViewInput::Pointer {
            kind,
            x,
            y,
            button,
            click_count,
            delta_x,
            delta_y,
            modifiers,
        } => {
            let mut builder = DispatchMouseEventParams::builder()
                .r#type(mouse_type(kind))
                .x(x)
                .y(y)
                .modifiers(modifiers)
                .button(mouse_button(button));
            if matches!(kind, PointerKind::Down | PointerKind::Up) {
                builder = builder.click_count(click_count.max(1));
            }
            if kind == PointerKind::Wheel {
                builder = builder.delta_x(delta_x).delta_y(delta_y);
            }
            page.execute(builder.build().map_err(cdp)?)
                .await
                .map_err(cdp)?;
        },
        ViewInput::Key {
            kind,
            key,
            code,
            modifiers,
        } => {
            let text = (kind == KeyKind::Down)
                .then(|| key_text(&key, modifiers))
                .flatten();
            let event_type = match (kind, text.is_some()) {
                (KeyKind::Down, true) => DispatchKeyEventType::KeyDown,
                (KeyKind::Down, false) => DispatchKeyEventType::RawKeyDown,
                (KeyKind::Up, _) => DispatchKeyEventType::KeyUp,
            };
            let mut builder = DispatchKeyEventParams::builder()
                .r#type(event_type)
                .key(key.clone())
                .code(code)
                .modifiers(modifiers);
            if let Some(vk) = virtual_key_code(&key) {
                builder = builder
                    .windows_virtual_key_code(vk)
                    .native_virtual_key_code(vk);
            }
            if let Some(text) = text {
                builder = builder.text(text.clone()).unmodified_text(text);
            }
            page.execute(builder.build().map_err(cdp)?)
                .await
                .map_err(cdp)?;
        },
        ViewInput::Text { text } => {
            page.execute(InsertTextParams::new(text))
                .await
                .map_err(cdp)?;
        },
    }
    Ok(())
}

/// Only web pages may be opened from the pane's address bar.
pub fn checked_url(raw: &str) -> Result<url::Url, Error> {
    let trimmed = raw.trim();
    let candidate = if trimmed.contains("://") || trimmed.starts_with("about:") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let url = url::Url::parse(&candidate).map_err(|e| Error::InvalidAction(e.to_string()))?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        "about" if url.as_str() == "about:blank" => Ok(url),
        scheme => Err(Error::InvalidAction(format!(
            "the browser pane does not open {scheme}: addresses"
        ))),
    }
}

pub async fn navigate(page: &Page, navigation: ViewNavigation) -> Result<(), Error> {
    match navigation {
        ViewNavigation::Goto { url } => {
            let url = checked_url(&url)?;
            page.goto(url.as_str()).await.map_err(cdp)?;
        },
        ViewNavigation::Reload => {
            page.reload().await.map_err(cdp)?;
        },
        ViewNavigation::Back | ViewNavigation::Forward => {
            let history = page
                .execute(GetNavigationHistoryParams::default())
                .await
                .map_err(cdp)?;
            let step = if navigation == ViewNavigation::Back {
                -1
            } else {
                1
            };
            let target = usize::try_from(history.current_index + step).ok();
            if let Some(entry) = target.and_then(|index| history.entries.get(index)) {
                page.execute(NavigateToHistoryEntryParams::new(entry.id))
                    .await
                    .map_err(cdp)?;
            }
        },
    }
    Ok(())
}

/// The page's address and whether back and forward have somewhere to go.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub url: String,
    pub title: String,
    pub can_go_back: bool,
    pub can_go_forward: bool,
}

pub async fn location(page: &Page) -> Result<Location, Error> {
    let history = page
        .execute(GetNavigationHistoryParams::default())
        .await
        .map_err(cdp)?;
    let index = usize::try_from(history.current_index).unwrap_or(0);
    let entry = history.entries.get(index);
    Ok(Location {
        url: entry.map(|entry| entry.url.clone()).unwrap_or_default(),
        title: entry.map(|entry| entry.title.clone()).unwrap_or_default(),
        can_go_back: index > 0,
        can_go_forward: index + 1 < history.entries.len(),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn address_bar_input_becomes_a_web_url() {
        assert_eq!(
            checked_url("example.com").unwrap().as_str(),
            "https://example.com/"
        );
        assert_eq!(
            checked_url(" http://a.test/x ").unwrap().as_str(),
            "http://a.test/x"
        );
        assert!(checked_url("about:blank").is_ok());
        assert!(checked_url("file:///etc/passwd").is_err());
        assert!(checked_url("javascript:alert(1)").is_err());
        assert!(checked_url("chrome://settings").is_err());
        assert!(checked_url("about:config").is_err());
    }

    #[test]
    fn printing_keys_carry_text_and_shortcuts_do_not() {
        assert_eq!(key_text("a", 0).as_deref(), Some("a"));
        assert_eq!(key_text("Enter", 0).as_deref(), Some("\r"));
        assert_eq!(key_text("ArrowLeft", 0), None);
        assert_eq!(key_text("a", 4), None);
        assert_eq!(virtual_key_code("Backspace"), Some(8));
        assert_eq!(virtual_key_code("a"), None);
    }

    #[test]
    fn input_messages_parse_from_the_pane() {
        let click: ViewInput = serde_json::from_value(serde_json::json!({
            "type": "pointer", "kind": "down", "x": 10.5, "y": 20.0, "button": "left", "click_count": 1
        }))
        .unwrap();
        assert!(matches!(click, ViewInput::Pointer {
            kind: PointerKind::Down,
            button: PointerButton::Left,
            ..
        }));
        let nav: ViewNavigation =
            serde_json::from_value(serde_json::json!({ "action": "goto", "url": "a.test" }))
                .unwrap();
        assert_eq!(nav, ViewNavigation::Goto {
            url: "a.test".into()
        });
        assert!(
            serde_json::from_value::<ViewInput>(serde_json::json!({ "type": "eval" })).is_err()
        );
    }
}
