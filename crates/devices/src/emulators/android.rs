//! Android emulators and devices through `adb`, AVDs through `emulator`.
//!
//! `adb shell` joins its arguments into one command line for the device's
//! shell, so every value that reaches it is validated or single-quoted.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use {
    super::types::{Device, DeviceId, DeviceState, Input, Key, Platform, to_pixels},
    crate::{
        DeviceError,
        frame::{self, Frame},
        runner::{COMMAND_TIMEOUT, CommandRunner, INSTALL_TIMEOUT, find_program},
    },
};

pub struct Adb {
    runner: Arc<dyn CommandRunner>,
    adb: PathBuf,
    emulator: Option<PathBuf>,
    /// Screen size of each serial, from its last screenshot.
    sizes: Mutex<HashMap<String, (u32, u32)>>,
}

/// SDK directories to look in, most specific first.
fn sdk_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = ["ANDROID_HOME", "ANDROID_SDK_ROOT"]
        .iter()
        .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
        .collect();
    if let Some(home) = antre_config::home_dir() {
        dirs.push(home.join("Library/Android/sdk"));
        dirs.push(home.join("Android/Sdk"));
        dirs.push(home.join("AppData/Local/Android/Sdk"));
    }
    dirs
}

fn executable(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// Quote `value` for the device's `sh`.
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

fn is_package(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_'))
}

fn is_component(value: &str) -> bool {
    let Some((package, activity)) = value.split_once('/') else {
        return false;
    };
    is_package(package)
        && !activity.is_empty()
        && activity
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '$'))
}

fn keycode(key: Key) -> u32 {
    match key {
        Key::Home => 3,
        Key::Back => 4,
        Key::VolumeUp => 24,
        Key::VolumeDown => 25,
        Key::Power => 26,
        Key::Tab => 61,
        Key::Enter => 66,
        Key::Delete => 67,
        Key::AppSwitch => 187,
    }
}

/// Rows of `adb devices -l`: serial, state and model.
pub(crate) fn parse_devices(output: &str) -> Vec<(String, DeviceState, Option<String>)> {
    output
        .lines()
        .filter(|line| !line.starts_with("List of devices") && !line.starts_with('*'))
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let serial = fields.next()?;
            let state = match fields.next()? {
                "device" => DeviceState::Booted,
                "unauthorized" => DeviceState::Unauthorized,
                _ => DeviceState::Offline,
            };
            let model = fields
                .find_map(|field| field.strip_prefix("model:"))
                .map(|model| model.replace('_', " "));
            Some((serial.to_string(), state, model))
        })
        .collect()
}

/// `adb emu avd name` prints the AVD name, then `OK`.
fn parse_avd_name(output: &str) -> Option<String> {
    output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && *line != "OK")
        .map(str::to_string)
}

/// `wm size` prints `Physical size: 1080x2400`, maybe an override after it.
pub(crate) fn parse_wm_size(output: &str) -> Option<(u32, u32)> {
    let line = output
        .lines()
        .find(|line| line.starts_with("Override size:"))
        .or_else(|| {
            output
                .lines()
                .find(|line| line.starts_with("Physical size:"))
        })?;
    let (width, height) = line.split(':').nth(1)?.trim().split_once('x')?;
    Some((width.parse().ok()?, height.parse().ok()?))
}

impl Adb {
    /// `adb` from the config, the Android SDK or `PATH`; `None` when absent.
    #[must_use]
    pub fn locate(
        runner: Arc<dyn CommandRunner>,
        adb_path: Option<&str>,
        emulator_path: Option<&str>,
    ) -> Option<Self> {
        let sdks = sdk_dirs();
        let adb = match adb_path {
            Some(path) => Some(PathBuf::from(path)).filter(|path| path.is_file()),
            None => find_program(
                sdks.iter()
                    .map(|sdk| sdk.join("platform-tools").join(executable("adb"))),
                "adb",
            ),
        }?;
        let emulator = match emulator_path {
            Some(path) => Some(PathBuf::from(path)).filter(|path| path.is_file()),
            None => {
                let beside = adb
                    .parent()
                    .and_then(Path::parent)
                    .map(|sdk| sdk.join("emulator").join(executable("emulator")));
                find_program(
                    beside.into_iter().chain(
                        sdks.iter()
                            .map(|sdk| sdk.join("emulator").join(executable("emulator"))),
                    ),
                    "emulator",
                )
            },
        };
        Some(Self::new(runner, adb, emulator))
    }

    #[must_use]
    pub fn new(runner: Arc<dyn CommandRunner>, adb: PathBuf, emulator: Option<PathBuf>) -> Self {
        Self {
            runner,
            adb,
            emulator,
            sizes: Mutex::new(HashMap::new()),
        }
    }

    async fn adb(&self, args: Vec<String>) -> Result<crate::runner::Output, DeviceError> {
        self.runner
            .run(&self.adb, &args, COMMAND_TIMEOUT)
            .await?
            .checked(&self.adb)
    }

    async fn shell(&self, serial: &str, command: Vec<String>) -> Result<String, DeviceError> {
        let mut args = vec!["-s".into(), serial.into(), "shell".into()];
        args.extend(command);
        Ok(self.adb(args).await?.stdout_text())
    }

    async fn avd_names(&self) -> Vec<String> {
        let Some(emulator) = &self.emulator else {
            return Vec::new();
        };
        match self
            .runner
            .run(emulator, &["-list-avds".into()], COMMAND_TIMEOUT)
            .await
        {
            Ok(output) if output.success => output
                .stdout_text()
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty() && !line.starts_with("INFO"))
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        }
    }

    /// Connected devices and emulators, then AVDs that are not running.
    pub async fn devices(&self) -> Result<Vec<Device>, DeviceError> {
        let listed = self.adb(vec!["devices".into(), "-l".into()]).await?;
        let mut devices = Vec::new();
        let mut running_avds = Vec::new();
        for (serial, state, model) in parse_devices(&listed.stdout_text()) {
            let virtual_device = serial.starts_with("emulator-");
            let avd = if virtual_device && state == DeviceState::Booted {
                self.adb(vec![
                    "-s".into(),
                    serial.clone(),
                    "emu".into(),
                    "avd".into(),
                    "name".into(),
                ])
                .await
                .ok()
                .and_then(|output| parse_avd_name(&output.stdout_text()))
            } else {
                None
            };
            if let Some(name) = &avd {
                running_avds.push(name.clone());
            }
            devices.push(Device {
                id: DeviceId::Android(serial.clone()),
                platform: Platform::Android,
                name: avd
                    .or(model)
                    .unwrap_or_else(|| serial.clone())
                    .replace('_', " "),
                state,
                virtual_device,
                can_input: state == DeviceState::Booted,
            });
        }
        for name in self.avd_names().await {
            if running_avds.contains(&name) {
                continue;
            }
            let Ok(id) = format!("avd:{name}").parse::<DeviceId>() else {
                continue;
            };
            devices.push(Device {
                id,
                platform: Platform::Android,
                name: name.replace('_', " "),
                state: DeviceState::Shutdown,
                virtual_device: true,
                can_input: false,
            });
        }
        Ok(devices)
    }

    /// Start an AVD in its own window; it shows up in `devices` once booted.
    pub fn boot(&self, avd: &str) -> Result<(), DeviceError> {
        let emulator = self
            .emulator
            .as_ref()
            .ok_or(DeviceError::Unavailable("the Android emulator"))?;
        self.runner
            .spawn_detached(emulator, &["-avd".into(), avd.into()])
    }

    pub async fn shutdown(&self, serial: &str) -> Result<(), DeviceError> {
        self.adb(vec![
            "-s".into(),
            serial.into(),
            "emu".into(),
            "kill".into(),
        ])
        .await
        .map(drop)
    }

    pub async fn screenshot(&self, serial: &str, max_edge: u32) -> Result<Frame, DeviceError> {
        let output = self
            .adb(vec![
                "-s".into(),
                serial.into(),
                "exec-out".into(),
                "screencap".into(),
                "-p".into(),
            ])
            .await?;
        let frame = frame::from_encoded(&output.stdout, max_edge)?;
        self.sizes.lock().unwrap_or_else(|e| e.into_inner()).insert(
            serial.to_string(),
            (frame.source_width, frame.source_height),
        );
        Ok(frame)
    }

    async fn screen_size(&self, serial: &str) -> Result<(u32, u32), DeviceError> {
        let known = self
            .sizes
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(serial)
            .copied();
        if let Some(size) = known {
            return Ok(size);
        }
        let output = self.shell(serial, vec!["wm".into(), "size".into()]).await?;
        parse_wm_size(&output).ok_or_else(|| DeviceError::Command {
            program: "adb shell wm size".into(),
            message: output.trim().to_string(),
        })
    }

    pub async fn input(&self, serial: &str, input: &Input) -> Result<(), DeviceError> {
        input.validate()?;
        let command: Vec<String> = match input {
            Input::Tap { x, y } => {
                let (width, height) = self.screen_size(serial).await?;
                let (x, y) = to_pixels(*x, *y, width, height);
                vec!["input".into(), "tap".into(), x.to_string(), y.to_string()]
            },
            Input::Swipe {
                x1,
                y1,
                x2,
                y2,
                duration_ms,
            } => {
                let (width, height) = self.screen_size(serial).await?;
                let (x1, y1) = to_pixels(*x1, *y1, width, height);
                let (x2, y2) = to_pixels(*x2, *y2, width, height);
                [
                    "input".to_string(),
                    "swipe".into(),
                    x1.to_string(),
                    y1.to_string(),
                    x2.to_string(),
                    y2.to_string(),
                    Input::swipe_ms(*duration_ms).to_string(),
                ]
                .into()
            },
            // `input text` reads `%s` as a space and stops at a real one.
            Input::Text { text } => vec![
                "input".into(),
                "text".into(),
                shell_quote(&text.replace(' ', "%s")),
            ],
            Input::Key { key } => {
                vec!["input".into(), "keyevent".into(), keycode(*key).to_string()]
            },
        };
        self.shell(serial, command).await.map(drop)
    }

    pub async fn install(&self, serial: &str, apk: &Path) -> Result<(), DeviceError> {
        let args = vec![
            "-s".into(),
            serial.into(),
            "install".into(),
            "-r".into(),
            apk.display().to_string(),
        ];
        self.runner
            .run(&self.adb, &args, INSTALL_TIMEOUT)
            .await?
            .checked(&self.adb)
            .map(drop)
    }

    /// Start an app by package (its launcher activity) or `package/activity`.
    pub async fn launch(&self, serial: &str, app: &str) -> Result<(), DeviceError> {
        let component = if is_component(app) {
            app.to_string()
        } else if is_package(app) {
            let resolved = self
                .shell(serial, vec![
                    "cmd".into(),
                    "package".into(),
                    "resolve-activity".into(),
                    "--brief".into(),
                    "-c".into(),
                    "android.intent.category.LAUNCHER".into(),
                    app.into(),
                ])
                .await?;
            resolved
                .lines()
                .map(str::trim)
                .rfind(|line| is_component(line))
                .map(str::to_string)
                .ok_or_else(|| DeviceError::invalid("package without a launcher activity", app))?
        } else {
            return Err(DeviceError::invalid("package", app));
        };
        self.shell(serial, vec![
            "am".into(),
            "start".into(),
            "-n".into(),
            component,
        ])
        .await
        .map(drop)
    }

    pub async fn open_url(&self, serial: &str, url: &str) -> Result<(), DeviceError> {
        self.shell(serial, vec![
            "am".into(),
            "start".into(),
            "-a".into(),
            "android.intent.action.VIEW".into(),
            "-d".into(),
            shell_quote(url),
        ])
        .await
        .map(drop)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::runner::script::ScriptedRunner};

    const DEVICES: &str = "List of devices attached\n\
emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:1\n\
R58M123        unauthorized usb:1-1 transport_id:2\n\n";

    fn adb(runner: &Arc<ScriptedRunner>) -> Adb {
        Adb::new(
            Arc::clone(runner) as Arc<dyn CommandRunner>,
            "/sdk/platform-tools/adb".into(),
            Some("/sdk/emulator/emulator".into()),
        )
    }

    #[test]
    fn device_rows_parse() {
        let rows = parse_devices(DEVICES);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].0, "emulator-5554");
        assert_eq!(rows[0].1, DeviceState::Booted);
        assert_eq!(rows[0].2.as_deref(), Some("sdk gphone64 arm64"));
        assert_eq!(rows[1].1, DeviceState::Unauthorized);
        assert!(
            parse_devices("* daemon started successfully\nList of devices attached\n").is_empty()
        );
    }

    #[test]
    fn wm_size_prefers_the_override() {
        assert_eq!(
            parse_wm_size("Physical size: 1080x2400\n"),
            Some((1080, 2400))
        );
        assert_eq!(
            parse_wm_size("Physical size: 1080x2400\nOverride size: 720x1600\n"),
            Some((720, 1600))
        );
        assert_eq!(parse_wm_size("error"), None);
    }

    #[test]
    fn quoting_survives_the_device_shell() {
        assert_eq!(shell_quote("a b"), "'a b'");
        assert_eq!(shell_quote("it's; reboot"), r"'it'\''s; reboot'");
        assert!(is_component("com.example/.MainActivity"));
        assert!(is_component("com.example/com.example.Main$Inner"));
        assert!(!is_component("com.example/;reboot"));
        assert!(is_package("com.example.app"));
        assert!(!is_package("com.example app"));
    }

    #[tokio::test]
    async fn lists_devices_and_stopped_avds() {
        let runner = Arc::new(ScriptedRunner::new([
            ScriptedRunner::ok(DEVICES),
            ScriptedRunner::ok("Pixel_9_API_36\r\nOK\r\n"),
            ScriptedRunner::ok("Pixel_9_API_36\nSmall_Phone\n"),
        ]));
        let devices = adb(&runner).devices().await.unwrap();
        let ids: Vec<String> = devices.iter().map(|device| device.id.to_string()).collect();
        assert_eq!(ids, [
            "android:emulator-5554",
            "android:R58M123",
            "avd:Small_Phone"
        ]);
        assert_eq!(devices[0].name, "Pixel 9 API 36");
        assert!(devices[0].virtual_device && devices[0].can_input);
        assert!(!devices[1].can_input);
        assert_eq!(devices[2].state, DeviceState::Shutdown);
        assert_eq!(runner.calls()[1], [
            "adb",
            "-s",
            "emulator-5554",
            "emu",
            "avd",
            "name"
        ]);
    }

    #[tokio::test]
    async fn taps_use_the_last_screenshot_size() {
        let runner = Arc::new(ScriptedRunner::new([
            ScriptedRunner::ok(frame::tests::png(1080, 2400)),
            ScriptedRunner::ok(""),
        ]));
        let adb = adb(&runner);
        let frame = adb.screenshot("emulator-5554", 1280).await.unwrap();
        assert_eq!(frame.height, 1280);
        adb.input("emulator-5554", &Input::Tap { x: 0.5, y: 0.5 })
            .await
            .unwrap();
        assert_eq!(runner.calls()[1], [
            "adb",
            "-s",
            "emulator-5554",
            "shell",
            "input",
            "tap",
            "540",
            "1200"
        ]);
    }

    #[tokio::test]
    async fn taps_without_a_screenshot_ask_wm_size() {
        let runner = Arc::new(ScriptedRunner::new([
            ScriptedRunner::ok("Physical size: 100x200\n"),
            ScriptedRunner::ok(""),
        ]));
        adb(&runner)
            .input("emulator-5554", &Input::Swipe {
                x1: 0.0,
                y1: 1.0,
                x2: 0.0,
                y2: 0.0,
                duration_ms: None,
            })
            .await
            .unwrap();
        assert_eq!(runner.calls()[1][4..], [
            "input", "swipe", "0", "199", "0", "0", "300"
        ]);
    }

    #[tokio::test]
    async fn text_and_keys_are_quoted_and_mapped() {
        let runner = Arc::new(ScriptedRunner::default());
        let adb = adb(&runner);
        adb.input("s1", &Input::Text {
            text: "hi there'; reboot".into(),
        })
        .await
        .unwrap();
        adb.input("s1", &Input::Key { key: Key::Back })
            .await
            .unwrap();
        let calls = runner.calls();
        assert_eq!(calls[0][4..], [
            "input",
            "text",
            r"'hi%sthere'\'';%sreboot'"
        ]);
        assert_eq!(calls[1][4..], ["input", "keyevent", "4"]);
        assert!(
            adb.input("s1", &Input::Tap { x: 2.0, y: 0.0 })
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn launch_resolves_the_launcher_activity_without_monkey() {
        let runner = Arc::new(ScriptedRunner::new([
            ScriptedRunner::ok("priority=0 preferredOrder=0\ncom.example/.MainActivity\n"),
            ScriptedRunner::ok("Starting: Intent"),
        ]));
        let adb = adb(&runner);
        adb.launch("s1", "com.example").await.unwrap();
        let calls = runner.calls();
        assert_eq!(calls[1][4..], [
            "am",
            "start",
            "-n",
            "com.example/.MainActivity"
        ]);
        assert!(calls.iter().flatten().all(|arg| arg != "monkey"));
        assert!(adb.launch("s1", "com.example;reboot").await.is_err());
    }

    #[tokio::test]
    async fn boot_spawns_the_emulator_and_urls_are_quoted() {
        let runner = Arc::new(ScriptedRunner::default());
        let adb = adb(&runner);
        adb.boot("Pixel_9").unwrap();
        assert_eq!(runner.spawned.lock().unwrap()[0], [
            "emulator", "-avd", "Pixel_9"
        ]);
        adb.open_url("s1", "myapp://x?a=1&b=2").await.unwrap();
        assert_eq!(runner.calls()[0].last().unwrap(), "'myapp://x?a=1&b=2'");
    }

    #[tokio::test]
    async fn command_failures_surface() {
        let runner = Arc::new(ScriptedRunner::new([ScriptedRunner::failed(
            "error: device offline",
        )]));
        let error = adb(&runner).shutdown("s1").await.unwrap_err();
        assert_eq!(error.to_string(), "adb failed: error: device offline");
    }
}
