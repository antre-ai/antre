//! `desktop`: the agent looks at and drives windows of the apps listed in
//! `tools.desktop.apps` on the gateway host.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use {
    antre_agents::tool_registry::AgentTool,
    antre_devices::{
        desktop::{Button, Desktop, DesktopInput, DesktopKey},
        frame::AGENT_MAX_EDGE,
    },
    anyhow::{Context, Result, bail},
    async_trait::async_trait,
    serde::Deserialize,
    serde_json::{Value, json},
};

use {
    super::grants::{self, DeviceGrants},
    crate::state::GatewayState,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    ListWindows,
    Screenshot,
    Click,
    Scroll,
    Type,
    Key,
}

#[derive(Debug, Deserialize)]
struct Params {
    action: Action,
    #[serde(default)]
    window: Option<u32>,
    #[serde(default)]
    x: Option<f64>,
    #[serde(default)]
    y: Option<f64>,
    #[serde(default)]
    button: Option<Button>,
    #[serde(default)]
    double: bool,
    #[serde(default)]
    lines: Option<i32>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    key: Option<DesktopKey>,
    #[serde(rename = "_session_key")]
    session_key: Option<String>,
}

pub struct DesktopTool {
    state: Arc<GatewayState>,
    desktop: Arc<Desktop>,
    grants: Arc<DeviceGrants>,
    allow_sandboxed: bool,
    /// Size of the last screenshot of each window, per session.
    shots: Mutex<HashMap<(String, u32), (u32, u32)>>,
}

fn required<T>(value: Option<T>, name: &str) -> Result<T> {
    value.with_context(|| format!("'{name}' is required for this action"))
}

/// Pixel `(x, y)` of a screenshot of `size` as fractions of the window.
fn fraction_of(size: Option<(u32, u32)>, window: u32, x: f64, y: f64) -> Result<(f64, f64)> {
    let Some((width, height)) = size else {
        bail!(
            "take a screenshot of window {window} first: coordinates are pixels of the last screenshot"
        );
    };
    if !(0.0..=f64::from(width)).contains(&x) || !(0.0..=f64::from(height)).contains(&y) {
        bail!("({x}, {y}) is outside the {width}×{height} screenshot");
    }
    Ok((x / f64::from(width.max(1)), y / f64::from(height.max(1))))
}

impl DesktopTool {
    #[must_use]
    pub fn new(
        state: Arc<GatewayState>,
        desktop: Arc<Desktop>,
        grants: Arc<DeviceGrants>,
        allow_sandboxed: bool,
    ) -> Self {
        Self {
            state,
            desktop,
            grants,
            allow_sandboxed,
            shots: Mutex::new(HashMap::new()),
        }
    }

    fn fraction(&self, session: &str, window: u32, x: f64, y: f64) -> Result<(f64, f64)> {
        let size = self
            .shots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&(session.to_string(), window))
            .copied();
        fraction_of(size, window, x, y)
    }

    fn input(&self, session: &str, window: u32, params: &Params) -> Result<DesktopInput> {
        Ok(match params.action {
            Action::Click => {
                let (x, y) = self.fraction(
                    session,
                    window,
                    required(params.x, "x")?,
                    required(params.y, "y")?,
                )?;
                DesktopInput::Click {
                    x,
                    y,
                    button: params.button.unwrap_or_default(),
                    double: params.double,
                }
            },
            Action::Scroll => {
                let (x, y) = self.fraction(
                    session,
                    window,
                    required(params.x, "x")?,
                    required(params.y, "y")?,
                )?;
                DesktopInput::Scroll {
                    x,
                    y,
                    dy: required(params.lines, "lines")?,
                }
            },
            Action::Type => DesktopInput::Text {
                text: required(params.text.clone(), "text")?,
            },
            Action::Key => DesktopInput::Key {
                key: required(params.key, "key")?,
            },
            Action::ListWindows | Action::Screenshot => bail!("not an input action"),
        })
    }
}

#[async_trait]
impl AgentTool for DesktopTool {
    fn name(&self) -> &str {
        "desktop"
    }

    fn description(&self) -> &str {
        "See and use windows of desktop apps the user allowed on their machine. Start with \
         {\"action\": \"list_windows\"}, then {\"action\": \"screenshot\", \"window\": <id>}. click \
         and scroll take x and y in pixels of your last screenshot of that window. Keys and text \
         go to the focused window only: click in it first. Input moves the user's real pointer, \
         so keep it short. The user approves each app once per chat."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": { "type": "string", "enum": ["list_windows", "screenshot", "click", "scroll", "type", "key"] },
                "window": { "type": "integer", "description": "Window id from list_windows" },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "button": { "type": "string", "enum": ["left", "right"] },
                "double": { "type": "boolean", "description": "click: double click" },
                "lines": { "type": "integer", "description": "scroll: lines, positive scrolls down" },
                "text": { "type": "string", "description": "type: text for the focused field" },
                "key": {
                    "type": "string",
                    "enum": ["enter", "delete", "forward_delete", "tab", "escape", "space", "up", "down", "left", "right", "home", "end", "page_up", "page_down"]
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        let params: Params = serde_json::from_value(params)?;
        let session = params
            .session_key
            .clone()
            .context("the desktop tool needs a chat session")?;
        if !self.allow_sandboxed && grants::is_contained(&self.state, &session).await {
            bail!(
                "this session runs in a sandbox, and desktop windows live on the host: set \
                 tools.desktop.allow_sandboxed_sessions = true to allow it"
            );
        }
        if params.action == Action::ListWindows {
            return Ok(json!({
                "windows": self.desktop.windows().await?,
                "input": self.desktop.allows_input(),
            }));
        }
        let id = required(params.window, "window")?;
        let window = self.desktop.find_info(id).await?;
        let description = format!(
            "Let the agent see and use the windows of \"{}\" on this computer in this chat{}",
            window.app,
            if self.desktop.allows_input() {
                ": screenshots, clicks and typing"
            } else {
                ": screenshots"
            }
        );
        self.grants
            .ensure(
                &session,
                &format!("desktop-app:{}", window.app),
                &description,
            )
            .await?;
        if params.action == Action::Screenshot {
            let frame = self.desktop.screenshot(id, AGENT_MAX_EDGE).await?;
            self.shots
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert((session, id), (frame.width, frame.height));
            return Ok(json!({
                "window": id,
                "app": window.app,
                "title": window.title,
                "width": frame.width,
                "height": frame.height,
                "screenshot": frame.data_uri(),
            }));
        }
        let input = self.input(&session, id, &params)?;
        self.desktop.input(id, &input).await?;
        Ok(json!({ "ok": true, "window": id, "note": "Take a screenshot to see the result." }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn coordinates_need_a_screenshot_and_stay_inside_it() {
        assert!(fraction_of(None, 3, 1.0, 1.0).is_err());
        let (x, y) = fraction_of(Some((800, 600)), 3, 400.0, 150.0).unwrap();
        assert!((x - 0.5).abs() < 1e-9 && (y - 0.25).abs() < 1e-9);
        assert!(fraction_of(Some((800, 600)), 3, 801.0, 1.0).is_err());
    }

    #[test]
    fn params_parse() {
        let params: Params = serde_json::from_value(json!({
            "action": "click", "window": 42, "x": 1, "y": 2, "button": "right", "double": true
        }))
        .unwrap();
        assert_eq!(params.action, Action::Click);
        assert_eq!(params.button, Some(Button::Right));
        assert!(params.double);
        assert!(serde_json::from_value::<Params>(json!({ "action": "run" })).is_err());
    }
}
