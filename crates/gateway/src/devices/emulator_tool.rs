//! `emulator`: the agent checks the app it builds on an Android emulator or
//! an iOS Simulator of the gateway host.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use {
    antre_agents::tool_registry::AgentTool,
    antre_devices::{
        emulators::{Device, DeviceId, Emulators, Input, Key, Platform},
        frame::AGENT_MAX_EDGE,
    },
    antre_tools::fs::shared::FsPathPolicy,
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
    List,
    Screenshot,
    Boot,
    Shutdown,
    Install,
    Launch,
    OpenUrl,
    Tap,
    Swipe,
    Type,
    Key,
}

impl Action {
    /// Actions that change a device, asked once per session and device.
    fn controls(self) -> bool {
        !matches!(self, Self::List | Self::Screenshot)
    }
}

#[derive(Debug, Deserialize)]
struct Params {
    action: Action,
    #[serde(default)]
    device: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    app: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    x: Option<f64>,
    #[serde(default)]
    y: Option<f64>,
    #[serde(default)]
    x2: Option<f64>,
    #[serde(default)]
    y2: Option<f64>,
    #[serde(default)]
    duration_ms: Option<u32>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    key: Option<Key>,
    #[serde(rename = "_session_key")]
    session_key: Option<String>,
}

pub struct EmulatorTool {
    state: Arc<GatewayState>,
    emulators: Arc<Emulators>,
    grants: Arc<DeviceGrants>,
    allow_sandboxed: bool,
    /// Size of the last screenshot the agent got, per session and device:
    /// its pixel coordinates are converted with it.
    shots: Mutex<HashMap<(String, DeviceId), (u32, u32)>>,
}

fn platform_label(platform: Platform) -> &'static str {
    match platform {
        Platform::Android => "Android emulator",
        Platform::Ios => "iOS Simulator",
    }
}

fn required<T>(value: Option<T>, name: &str) -> Result<T> {
    value.with_context(|| format!("'{name}' is required for this action"))
}

/// Pixel `(x, y)` of a screenshot of `size` as fractions of the screen.
fn fraction_of(size: Option<(u32, u32)>, device: &DeviceId, x: f64, y: f64) -> Result<(f64, f64)> {
    let Some((width, height)) = size else {
        bail!("take a screenshot of {device} first: coordinates are pixels of the last screenshot");
    };
    if !(0.0..=f64::from(width)).contains(&x) || !(0.0..=f64::from(height)).contains(&y) {
        bail!("({x}, {y}) is outside the {width}×{height} screenshot");
    }
    Ok((x / f64::from(width.max(1)), y / f64::from(height.max(1))))
}

impl EmulatorTool {
    #[must_use]
    pub fn new(
        state: Arc<GatewayState>,
        emulators: Arc<Emulators>,
        grants: Arc<DeviceGrants>,
        allow_sandboxed: bool,
    ) -> Self {
        Self {
            state,
            emulators,
            grants,
            allow_sandboxed,
            shots: Mutex::new(HashMap::new()),
        }
    }

    fn fraction(&self, session: &str, device: &DeviceId, x: f64, y: f64) -> Result<(f64, f64)> {
        let size = self
            .shots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&(session.to_string(), device.clone()))
            .copied();
        fraction_of(size, device, x, y)
    }

    async fn screenshot(&self, session: &str, device: &DeviceId) -> Result<Value> {
        let frame = self.emulators.screenshot(device, AGENT_MAX_EDGE).await?;
        self.shots.lock().unwrap_or_else(|e| e.into_inner()).insert(
            (session.to_string(), device.clone()),
            (frame.width, frame.height),
        );
        Ok(json!({
            "device": device,
            "width": frame.width,
            "height": frame.height,
            "screenshot": frame.data_uri(),
        }))
    }

    fn input(&self, session: &str, device: &DeviceId, params: &Params) -> Result<Input> {
        Ok(match params.action {
            Action::Tap => {
                let (x, y) = self.fraction(
                    session,
                    device,
                    required(params.x, "x")?,
                    required(params.y, "y")?,
                )?;
                Input::Tap { x, y }
            },
            Action::Swipe => {
                let (x1, y1) = self.fraction(
                    session,
                    device,
                    required(params.x, "x")?,
                    required(params.y, "y")?,
                )?;
                let (x2, y2) = self.fraction(
                    session,
                    device,
                    required(params.x2, "x2")?,
                    required(params.y2, "y2")?,
                )?;
                Input::Swipe {
                    x1,
                    y1,
                    x2,
                    y2,
                    duration_ms: params.duration_ms,
                }
            },
            Action::Type => Input::Text {
                text: required(params.text.clone(), "text")?,
            },
            Action::Key => Input::Key {
                key: required(params.key, "key")?,
            },
            _ => bail!("not an input action"),
        })
    }

    async fn install(&self, session: &str, device: &DeviceId, path: &str) -> Result<()> {
        let root = grants::workspace_root(&self.state, session).await?;
        let config = self.state.config();
        let policy = FsPathPolicy::new(&config.tools.fs.allow_paths, &config.tools.fs.deny_paths)
            .map_err(anyhow::Error::msg)?;
        let file = grants::workspace_file(&root, &policy, path)?;
        Ok(self.emulators.install(device, &file).await?)
    }

    async fn control(&self, session: &str, device: &Device, params: &Params) -> Result<Value> {
        let description = format!(
            "Let the agent control the {} \"{}\" ({}) in this chat: boot it, install and launch apps, tap and type",
            platform_label(device.platform),
            device.name,
            device.id
        );
        self.grants
            .ensure(session, &device.id.to_string(), &description)
            .await?;
        let id = &device.id;
        match params.action {
            Action::Boot => self.emulators.boot(id).await?,
            Action::Shutdown => self.emulators.shutdown(id).await?,
            Action::Install => {
                self.install(session, id, &required(params.path.clone(), "path")?)
                    .await?
            },
            Action::Launch => {
                self.emulators
                    .launch(id, &required(params.app.clone(), "app")?)
                    .await?
            },
            Action::OpenUrl => {
                self.emulators
                    .open_url(id, &required(params.url.clone(), "url")?)
                    .await?
            },
            Action::Tap | Action::Swipe | Action::Type | Action::Key => {
                let input = self.input(session, id, params)?;
                self.emulators.input(id, &input).await?;
            },
            Action::List | Action::Screenshot => bail!("not a control action"),
        }
        let hint = match params.action {
            Action::Boot => {
                "Booting can take a minute; list the devices until it shows as booted, then take a screenshot."
            },
            _ => "Take a screenshot to see the result.",
        };
        Ok(json!({ "ok": true, "device": id, "note": hint }))
    }
}

#[async_trait]
impl AgentTool for EmulatorTool {
    fn name(&self) -> &str {
        "emulator"
    }

    fn description(&self) -> &str {
        "Use Android emulators and iOS Simulators running on the user's machine to check an app \
         you build. Start with {\"action\": \"list\"}, then {\"action\": \"screenshot\", \"device\": \
         <id>} to see the screen. tap/swipe take x and y in pixels of your last screenshot of that \
         device; take a new screenshot after each step to see what changed. install takes a .apk \
         (Android) or .app bundle (iOS) inside the workspace; launch takes an Android package \
         (or package/activity) or an iOS bundle id. The user approves control of each device \
         once per chat."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["list", "screenshot", "boot", "shutdown", "install", "launch", "open_url", "tap", "swipe", "type", "key"]
                },
                "device": { "type": "string", "description": "Device id from list, e.g. android:emulator-5554, avd:Pixel_9, ios:<udid>" },
                "path": { "type": "string", "description": "install: .apk or .app path in the workspace" },
                "app": { "type": "string", "description": "launch: Android package or iOS bundle id" },
                "url": { "type": "string", "description": "open_url: URL or deep link" },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "x2": { "type": "number", "description": "swipe: end x" },
                "y2": { "type": "number", "description": "swipe: end y" },
                "duration_ms": { "type": "integer", "description": "swipe duration, default 300" },
                "text": { "type": "string", "description": "type: text to enter in the focused field" },
                "key": { "type": "string", "enum": ["back", "home", "enter", "delete", "app_switch", "tab", "volume_up", "volume_down", "power"] }
            }
        })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        let params: Params = serde_json::from_value(params)?;
        let session = params
            .session_key
            .clone()
            .context("the emulator tool needs a chat session")?;
        if !self.allow_sandboxed && grants::is_contained(&self.state, &session).await {
            bail!(
                "this session runs in a sandbox, and emulators live on the host: set \
                 tools.emulators.allow_sandboxed_sessions = true to allow it"
            );
        }
        if params.action == Action::List {
            let devices = self.emulators.devices().await;
            return Ok(json!({
                "available": self.emulators.availability(),
                "devices": devices,
            }));
        }
        let id: DeviceId = required(params.device.clone(), "device")?.parse()?;
        if !params.action.controls() {
            return self.screenshot(&session, &id).await;
        }
        let device = self.emulators.find(&id).await?;
        self.control(&session, &device, &params).await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn only_list_and_screenshot_skip_the_grant() {
        for action in [Action::List, Action::Screenshot] {
            assert!(!action.controls());
        }
        for action in [
            Action::Boot,
            Action::Shutdown,
            Action::Install,
            Action::Launch,
            Action::OpenUrl,
            Action::Tap,
            Action::Swipe,
            Action::Type,
            Action::Key,
        ] {
            assert!(action.controls(), "{action:?}");
        }
    }

    #[test]
    fn pixels_of_the_last_screenshot_become_fractions() {
        let device = DeviceId::Android("emulator-5554".into());
        assert!(fraction_of(None, &device, 1.0, 1.0).is_err());
        let (x, y) = fraction_of(Some((576, 1280)), &device, 288.0, 320.0).unwrap();
        assert!((x - 0.5).abs() < 1e-9 && (y - 0.25).abs() < 1e-9);
        assert!(fraction_of(Some((576, 1280)), &device, 600.0, 10.0).is_err());
        assert!(fraction_of(Some((576, 1280)), &device, -1.0, 10.0).is_err());
    }

    #[test]
    fn params_parse_and_reject_unknown_actions() {
        let params: Params = serde_json::from_value(json!({
            "action": "tap", "device": "android:emulator-5554", "x": 10, "y": 20, "_session_key": "s"
        }))
        .unwrap();
        assert_eq!(params.action, Action::Tap);
        assert_eq!(params.session_key.as_deref(), Some("s"));
        assert!(serde_json::from_value::<Params>(json!({ "action": "shell" })).is_err());
        let key: Params =
            serde_json::from_value(json!({ "action": "key", "key": "back" })).unwrap();
        assert_eq!(key.key, Some(Key::Back));
    }
}
