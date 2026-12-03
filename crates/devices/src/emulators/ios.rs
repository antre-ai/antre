//! iOS Simulators through `xcrun simctl`; input through `idb`, since
//! `simctl` cannot tap or type.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use serde::Deserialize;

use {
    super::types::{Device, DeviceId, DeviceState, Input, Key, Platform},
    crate::{
        DeviceError,
        frame::{self, Frame},
        runner::{COMMAND_TIMEOUT, CommandRunner, INSTALL_TIMEOUT, Output, find_program},
    },
};

const XCRUN: &str = "/usr/bin/xcrun";

pub struct Simctl {
    runner: Arc<dyn CommandRunner>,
    xcrun: PathBuf,
    idb: Option<PathBuf>,
    /// Screen size in points of each Simulator, from `idb describe`.
    points: Mutex<HashMap<String, (f64, f64)>>,
}

#[derive(Debug, Deserialize)]
struct SimList {
    devices: HashMap<String, Vec<SimDevice>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimDevice {
    udid: String,
    name: String,
    state: String,
    #[serde(default)]
    is_available: bool,
}

#[derive(Debug, Deserialize)]
struct Describe {
    screen_dimensions: ScreenDimensions,
}

#[derive(Debug, Deserialize)]
struct ScreenDimensions {
    width_points: f64,
    height_points: f64,
}

/// `com.apple.CoreSimulator.SimRuntime.iOS-27-2` → `iOS 27.2`; device
/// specific runtimes (`iOS-27-2-iPhone19-4`) keep only the version.
fn runtime_label(runtime: &str) -> String {
    let short = runtime.rsplit('.').next().unwrap_or(runtime);
    let mut parts = short.split('-');
    let os = parts.next().unwrap_or(short);
    let version: Vec<&str> = parts
        .take_while(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
        .collect();
    if version.is_empty() {
        os.to_string()
    } else {
        format!("{os} {}", version.join("."))
    }
}

pub(crate) fn parse_devices(json: &str, can_input: bool) -> Result<Vec<Device>, DeviceError> {
    let list: SimList = serde_json::from_str(json).map_err(|error| DeviceError::Command {
        program: "simctl list".into(),
        message: error.to_string(),
    })?;
    let mut runtimes: Vec<_> = list.devices.into_iter().collect();
    runtimes.sort_by(|left, right| right.0.cmp(&left.0));
    let mut devices: Vec<Device> = runtimes
        .into_iter()
        .flat_map(|(runtime, devices)| {
            let label = runtime_label(&runtime);
            devices.into_iter().filter_map(move |device| {
                if !device.is_available || !super::types::is_udid(&device.udid) {
                    return None;
                }
                let state = match device.state.as_str() {
                    "Booted" => DeviceState::Booted,
                    "Booting" => DeviceState::Booting,
                    _ => DeviceState::Shutdown,
                };
                Some(Device {
                    id: DeviceId::Ios(device.udid),
                    platform: Platform::Ios,
                    name: format!("{} ({label})", device.name),
                    state,
                    virtual_device: true,
                    can_input: can_input && state == DeviceState::Booted,
                })
            })
        })
        .collect();
    devices.sort_by_key(|device| device.state != DeviceState::Booted);
    Ok(devices)
}

fn is_bundle_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

fn round(value: f64) -> String {
    format!("{value:.1}")
}

impl Simctl {
    /// `xcrun simctl` on macOS, `None` elsewhere or without Xcode tools.
    #[must_use]
    pub fn locate(runner: Arc<dyn CommandRunner>, idb_path: Option<&str>) -> Option<Self> {
        if !cfg!(target_os = "macos") || !Path::new(XCRUN).is_file() {
            return None;
        }
        let idb = match idb_path {
            Some(path) => Some(PathBuf::from(path)).filter(|path| path.is_file()),
            None => find_program(
                ["/opt/homebrew/bin/idb".into(), "/usr/local/bin/idb".into()],
                "idb",
            ),
        };
        Some(Self::new(runner, XCRUN.into(), idb))
    }

    #[must_use]
    pub fn new(runner: Arc<dyn CommandRunner>, xcrun: PathBuf, idb: Option<PathBuf>) -> Self {
        Self {
            runner,
            xcrun,
            idb,
            points: Mutex::new(HashMap::new()),
        }
    }

    #[must_use]
    pub fn can_input(&self) -> bool {
        self.idb.is_some()
    }

    async fn simctl(
        &self,
        args: &[&str],
        timeout: std::time::Duration,
    ) -> Result<Output, DeviceError> {
        let args: Vec<String> = std::iter::once("simctl")
            .chain(args.iter().copied())
            .map(str::to_string)
            .collect();
        self.runner
            .run(&self.xcrun, &args, timeout)
            .await?
            .checked(&self.xcrun)
    }

    pub async fn devices(&self) -> Result<Vec<Device>, DeviceError> {
        let output = self
            .simctl(&["list", "-j", "devices"], COMMAND_TIMEOUT)
            .await?;
        parse_devices(&output.stdout_text(), self.can_input())
    }

    pub async fn boot(&self, udid: &str) -> Result<(), DeviceError> {
        match self.simctl(&["boot", udid], COMMAND_TIMEOUT).await {
            Err(DeviceError::Command { message, .. })
                if message.contains("current state: Booted") =>
            {
                Ok(())
            },
            other => other.map(drop),
        }
    }

    pub async fn shutdown(&self, udid: &str) -> Result<(), DeviceError> {
        self.simctl(&["shutdown", udid], COMMAND_TIMEOUT)
            .await
            .map(drop)
    }

    pub async fn screenshot(&self, udid: &str, max_edge: u32) -> Result<Frame, DeviceError> {
        let file = tempfile::Builder::new()
            .prefix("antre-sim-")
            .suffix(".png")
            .tempfile()?;
        let path = file.path().display().to_string();
        self.simctl(
            &["io", udid, "screenshot", "--type=png", &path],
            COMMAND_TIMEOUT,
        )
        .await?;
        let bytes = tokio::fs::read(file.path()).await?;
        frame::from_encoded(&bytes, max_edge)
    }

    pub async fn install(&self, udid: &str, app: &Path) -> Result<(), DeviceError> {
        let path = app.display().to_string();
        self.simctl(&["install", udid, &path], INSTALL_TIMEOUT)
            .await
            .map(drop)
    }

    pub async fn launch(&self, udid: &str, bundle_id: &str) -> Result<(), DeviceError> {
        if !is_bundle_id(bundle_id) {
            return Err(DeviceError::invalid("bundle id", bundle_id));
        }
        self.simctl(&["launch", udid, bundle_id], COMMAND_TIMEOUT)
            .await
            .map(drop)
    }

    pub async fn open_url(&self, udid: &str, url: &str) -> Result<(), DeviceError> {
        self.simctl(&["openurl", udid, url], COMMAND_TIMEOUT)
            .await
            .map(drop)
    }

    async fn idb(&self, args: Vec<String>) -> Result<Output, DeviceError> {
        let idb = self
            .idb
            .as_ref()
            .ok_or(DeviceError::Unavailable("idb (iOS Simulator input)"))?;
        self.runner
            .run(idb, &args, COMMAND_TIMEOUT)
            .await?
            .checked(idb)
    }

    async fn screen_points(&self, udid: &str) -> Result<(f64, f64), DeviceError> {
        let known = self
            .points
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(udid)
            .copied();
        if let Some(points) = known {
            return Ok(points);
        }
        let output = self
            .idb(vec![
                "describe".into(),
                "--udid".into(),
                udid.into(),
                "--json".into(),
            ])
            .await?;
        let describe: Describe =
            serde_json::from_slice(&output.stdout).map_err(|error| DeviceError::Command {
                program: "idb describe".into(),
                message: error.to_string(),
            })?;
        let points = (
            describe.screen_dimensions.width_points,
            describe.screen_dimensions.height_points,
        );
        self.points
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(udid.to_string(), points);
        Ok(points)
    }

    pub async fn input(&self, udid: &str, input: &Input) -> Result<(), DeviceError> {
        input.validate()?;
        let ui = |action: &str| {
            vec![
                "ui".to_string(),
                action.to_string(),
                "--udid".into(),
                udid.to_string(),
            ]
        };
        let args = match input {
            Input::Tap { x, y } => {
                let (width, height) = self.screen_points(udid).await?;
                let mut args = ui("tap");
                args.extend([round(x * width), round(y * height)]);
                args
            },
            Input::Swipe {
                x1,
                y1,
                x2,
                y2,
                duration_ms,
            } => {
                let (width, height) = self.screen_points(udid).await?;
                let mut args = ui("swipe");
                args.extend([
                    round(x1 * width),
                    round(y1 * height),
                    round(x2 * width),
                    round(y2 * height),
                    "--duration".into(),
                    format!("{:.2}", f64::from(Input::swipe_ms(*duration_ms)) / 1000.0),
                ]);
                args
            },
            Input::Text { text } => {
                let mut args = ui("text");
                args.push(text.clone());
                args
            },
            Input::Key { key } => {
                let (action, value) = match key {
                    Key::Home => ("button", "HOME"),
                    Key::Power => ("button", "LOCK"),
                    Key::Enter => ("key", "40"),
                    Key::Delete => ("key", "42"),
                    Key::Tab => ("key", "43"),
                    Key::Back | Key::AppSwitch | Key::VolumeUp | Key::VolumeDown => {
                        return Err(DeviceError::Unsupported(
                            "this key does not exist on an iOS Simulator",
                        ));
                    },
                };
                let mut args = ui(action);
                args.push(value.into());
                args
            },
        };
        self.idb(args).await.map(drop)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::runner::script::ScriptedRunner};

    const UDID: &str = "272CE1D7-67C8-46B9-BC5C-F8FE9B8D6321";

    fn list() -> String {
        serde_json::json!({
            "devices": {
                "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
                    { "udid": "BC076786-6AEC-4A12-921B-E539F91B6B61", "name": "iPhone 18 Pro Max", "state": "Shutdown", "isAvailable": true },
                    { "udid": UDID, "name": "iPhone 18 Pro", "state": "Booted", "isAvailable": true },
                    { "udid": "00000000-0000-0000-0000-000000000000", "name": "Broken", "state": "Shutdown", "isAvailable": false }
                ],
                "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": []
            }
        })
        .to_string()
    }

    fn simctl(runner: &Arc<ScriptedRunner>, idb: bool) -> Simctl {
        Simctl::new(
            Arc::clone(runner) as Arc<dyn CommandRunner>,
            "/usr/bin/xcrun".into(),
            idb.then(|| "/opt/homebrew/bin/idb".into()),
        )
    }

    #[test]
    fn runtimes_get_readable_labels() {
        assert_eq!(
            runtime_label("com.apple.CoreSimulator.SimRuntime.iOS-27-2"),
            "iOS 27.2"
        );
        assert_eq!(runtime_label("tvOS"), "tvOS");
        assert_eq!(
            runtime_label("com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4"),
            "iOS 27.2"
        );
    }

    #[test]
    fn available_simulators_are_listed_booted_first() {
        let devices = parse_devices(&list(), true).unwrap();
        assert_eq!(devices.len(), 2);
        assert_eq!(devices[0].id, DeviceId::Ios(UDID.into()));
        assert_eq!(devices[0].name, "iPhone 18 Pro (iOS 27.2)");
        assert!(devices[0].can_input);
        assert!(!devices[1].can_input);
        assert!(!parse_devices(&list(), false).unwrap()[0].can_input);
        assert!(parse_devices("nope", true).is_err());
    }

    #[tokio::test]
    async fn screenshots_go_through_a_temporary_file() {
        let runner = Arc::new(ScriptedRunner::default());
        let error = simctl(&runner, false)
            .screenshot(UDID, 1280)
            .await
            .unwrap_err();
        // The scripted run writes nothing, so decoding the empty file fails.
        assert!(matches!(error, DeviceError::Image(_)));
        let call = &runner.calls()[0];
        assert_eq!(call[..5], ["xcrun", "simctl", "io", UDID, "screenshot"]);
        assert!(call[6].ends_with(".png"));
    }

    #[tokio::test]
    async fn booting_a_booted_simulator_is_fine() {
        let runner = Arc::new(ScriptedRunner::new([ScriptedRunner::failed(
            "Unable to boot device in current state: Booted",
        )]));
        simctl(&runner, false).boot(UDID).await.unwrap();
    }

    #[tokio::test]
    async fn input_needs_idb_and_uses_points() {
        let runner = Arc::new(ScriptedRunner::default());
        let error = simctl(&runner, false)
            .input(UDID, &Input::Tap { x: 0.5, y: 0.5 })
            .await
            .unwrap_err();
        assert!(matches!(error, DeviceError::Unavailable(_)));

        let describe = serde_json::json!({
            "screen_dimensions": { "width": 1206, "height": 2622, "density": 3.0, "width_points": 402, "height_points": 874 }
        });
        let runner = Arc::new(ScriptedRunner::new([ScriptedRunner::ok(
            describe.to_string(),
        )]));
        let sim = simctl(&runner, true);
        sim.input(UDID, &Input::Tap { x: 0.5, y: 0.25 })
            .await
            .unwrap();
        sim.input(UDID, &Input::Text {
            text: "a'b c".into(),
        })
        .await
        .unwrap();
        sim.input(UDID, &Input::Key { key: Key::Home })
            .await
            .unwrap();
        let calls = runner.calls();
        assert_eq!(calls[1], [
            "idb", "ui", "tap", "--udid", UDID, "201.0", "218.5"
        ]);
        assert_eq!(calls[2], ["idb", "ui", "text", "--udid", UDID, "a'b c"]);
        assert_eq!(calls[3], ["idb", "ui", "button", "--udid", UDID, "HOME"]);
        assert!(
            sim.input(UDID, &Input::Key { key: Key::Back })
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn launch_checks_the_bundle_id() {
        let runner = Arc::new(ScriptedRunner::default());
        let sim = simctl(&runner, false);
        sim.launch(UDID, "com.example.app").await.unwrap();
        assert!(sim.launch(UDID, "com.example app").await.is_err());
        assert_eq!(runner.calls()[0], [
            "xcrun",
            "simctl",
            "launch",
            UDID,
            "com.example.app"
        ]);
    }
}
