//! One entry point over both platforms, built from `[tools.emulators]`.

use std::{path::Path, sync::Arc};

use {antre_config::schema::EmulatorsConfig, serde::Serialize};

use {
    super::{
        android::Adb,
        ios::Simctl,
        types::{Device, DeviceId, Input},
    },
    crate::{
        DeviceError,
        frame::Frame,
        runner::{CommandRunner, SystemRunner},
    },
};

/// Longest URL `open_url` accepts.
const MAX_URL_CHARS: usize = 2_048;

pub struct Emulators {
    android: Option<Adb>,
    ios: Option<Simctl>,
}

/// What this host offers, for the web UI.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    pub android: bool,
    pub ios: bool,
    pub ios_input: bool,
}

fn check_url(url: &str) -> Result<(), DeviceError> {
    let has_scheme = url.split_once(':').is_some_and(|(scheme, _)| {
        !scheme.is_empty()
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    });
    if !has_scheme || url.chars().count() > MAX_URL_CHARS || url.chars().any(char::is_control) {
        return Err(DeviceError::invalid("URL", url));
    }
    Ok(())
}

fn not_running(id: &DeviceId) -> DeviceError {
    DeviceError::invalid("device (boot it first)", id.to_string())
}

impl Emulators {
    /// The SDKs found on this host, or `None` when the section is off or
    /// none is found. Never fails: a missing SDK only hides the feature.
    #[must_use]
    pub fn detect(config: &EmulatorsConfig) -> Option<Self> {
        if !config.enabled {
            return None;
        }
        let runner: Arc<dyn CommandRunner> = Arc::new(SystemRunner);
        let android = config
            .android
            .then(|| {
                Adb::locate(
                    Arc::clone(&runner),
                    config.adb_path.as_deref(),
                    config.emulator_path.as_deref(),
                )
            })
            .flatten();
        let ios = config
            .ios
            .then(|| Simctl::locate(Arc::clone(&runner), config.idb_path.as_deref()))
            .flatten();
        #[cfg(feature = "tracing")]
        tracing::info!(
            android = android.is_some(),
            ios = ios.is_some(),
            "emulator previews"
        );
        (android.is_some() || ios.is_some()).then(|| Self::new(android, ios))
    }

    #[must_use]
    pub fn new(android: Option<Adb>, ios: Option<Simctl>) -> Self {
        Self { android, ios }
    }

    #[must_use]
    pub fn availability(&self) -> Availability {
        Availability {
            android: self.android.is_some(),
            ios: self.ios.is_some(),
            ios_input: self.ios.as_ref().is_some_and(Simctl::can_input),
        }
    }

    fn adb(&self) -> Result<&Adb, DeviceError> {
        self.android
            .as_ref()
            .ok_or(DeviceError::Unavailable("adb (Android)"))
    }

    fn simctl(&self) -> Result<&Simctl, DeviceError> {
        self.ios
            .as_ref()
            .ok_or(DeviceError::Unavailable("xcrun simctl (iOS)"))
    }

    /// Devices of both platforms. A platform whose tool fails is left out.
    pub async fn devices(&self) -> Vec<Device> {
        let android = async {
            match &self.android {
                Some(adb) => adb.devices().await,
                None => Ok(Vec::new()),
            }
        };
        let ios = async {
            match &self.ios {
                Some(simctl) => simctl.devices().await,
                None => Ok(Vec::new()),
            }
        };
        let (android, ios) = tokio::join!(android, ios);
        [android, ios]
            .into_iter()
            .flat_map(|listed| {
                listed.unwrap_or_else(|_error| {
                    #[cfg(feature = "tracing")]
                    tracing::debug!(error = %_error, "listing devices failed");
                    Vec::new()
                })
            })
            .collect()
    }

    pub async fn find(&self, id: &DeviceId) -> Result<Device, DeviceError> {
        self.devices()
            .await
            .into_iter()
            .find(|device| &device.id == id)
            .ok_or_else(|| DeviceError::UnknownDevice(id.to_string()))
    }

    pub async fn screenshot(&self, id: &DeviceId, max_edge: u32) -> Result<Frame, DeviceError> {
        let result = match id {
            DeviceId::Android(serial) => self.adb()?.screenshot(serial, max_edge).await,
            DeviceId::Ios(udid) => self.simctl()?.screenshot(udid, max_edge).await,
            DeviceId::Avd(_) => Err(not_running(id)),
        };
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            "antre_emulator_screenshots_total",
            "outcome" => if result.is_ok() { "ok" } else { "error" }
        )
        .increment(1);
        result
    }

    pub async fn input(&self, id: &DeviceId, input: &Input) -> Result<(), DeviceError> {
        match id {
            DeviceId::Android(serial) => self.adb()?.input(serial, input).await,
            DeviceId::Ios(udid) => self.simctl()?.input(udid, input).await,
            DeviceId::Avd(_) => Err(not_running(id)),
        }
    }

    pub async fn boot(&self, id: &DeviceId) -> Result<(), DeviceError> {
        match id {
            DeviceId::Avd(name) => self.adb()?.boot(name),
            DeviceId::Ios(udid) => self.simctl()?.boot(udid).await,
            DeviceId::Android(_) => Ok(()),
        }
    }

    pub async fn shutdown(&self, id: &DeviceId) -> Result<(), DeviceError> {
        match id {
            DeviceId::Android(serial) if serial.starts_with("emulator-") => {
                self.adb()?.shutdown(serial).await
            },
            DeviceId::Android(_) => Err(DeviceError::Unsupported(
                "a physical device cannot be shut down from here",
            )),
            DeviceId::Ios(udid) => self.simctl()?.shutdown(udid).await,
            DeviceId::Avd(_) => Ok(()),
        }
    }

    /// Install an `.apk` (Android) or `.app` bundle (iOS Simulator).
    pub async fn install(&self, id: &DeviceId, package: &Path) -> Result<(), DeviceError> {
        let extension = package
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase);
        match (id, extension.as_deref()) {
            (DeviceId::Android(serial), Some("apk")) => self.adb()?.install(serial, package).await,
            (DeviceId::Ios(udid), Some("app")) => self.simctl()?.install(udid, package).await,
            (DeviceId::Avd(_), _) => Err(not_running(id)),
            _ => Err(DeviceError::invalid(
                "package (.apk for Android, .app for iOS)",
                package.display().to_string(),
            )),
        }
    }

    pub async fn launch(&self, id: &DeviceId, app: &str) -> Result<(), DeviceError> {
        match id {
            DeviceId::Android(serial) => self.adb()?.launch(serial, app).await,
            DeviceId::Ios(udid) => self.simctl()?.launch(udid, app).await,
            DeviceId::Avd(_) => Err(not_running(id)),
        }
    }

    pub async fn open_url(&self, id: &DeviceId, url: &str) -> Result<(), DeviceError> {
        check_url(url)?;
        match id {
            DeviceId::Android(serial) => self.adb()?.open_url(serial, url).await,
            DeviceId::Ios(udid) => self.simctl()?.open_url(udid, url).await,
            DeviceId::Avd(_) => Err(not_running(id)),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::runner::script::ScriptedRunner};

    fn hub(runner: &Arc<ScriptedRunner>) -> Emulators {
        let runner = Arc::clone(runner) as Arc<dyn CommandRunner>;
        Emulators::new(
            Some(Adb::new(Arc::clone(&runner), "/sdk/adb".into(), None)),
            Some(Simctl::new(runner, "/usr/bin/xcrun".into(), None)),
        )
    }

    #[test]
    fn disabled_config_detects_nothing() {
        assert!(Emulators::detect(&EmulatorsConfig::default()).is_none());
        let none = EmulatorsConfig {
            enabled: true,
            android: true,
            ios: false,
            adb_path: Some("/definitely/not/adb".into()),
            ..Default::default()
        };
        assert!(Emulators::detect(&none).is_none());
    }

    #[test]
    fn urls_need_a_scheme_and_no_control_characters() {
        assert!(check_url("https://example.com/a?b=1").is_ok());
        assert!(check_url("myapp://open/item/3").is_ok());
        assert!(check_url("no-scheme").is_err());
        assert!(check_url("https://x/\nreboot").is_err());
        assert!(check_url(&format!("https://x/{}", "a".repeat(MAX_URL_CHARS))).is_err());
    }

    #[tokio::test]
    async fn a_failing_platform_is_left_out() {
        let runner = Arc::new(ScriptedRunner::new([
            ScriptedRunner::failed("adb: cannot connect to daemon"),
            ScriptedRunner::ok(r#"{"devices":{}}"#),
        ]));
        assert!(hub(&runner).devices().await.is_empty());
        assert_eq!(
            hub(&Arc::new(ScriptedRunner::default())).availability(),
            Availability {
                android: true,
                ios: true,
                ios_input: false
            }
        );
    }

    #[tokio::test]
    async fn stopped_avds_must_boot_first_and_packages_match_platforms() {
        let runner = Arc::new(ScriptedRunner::default());
        let hub = hub(&runner);
        let avd = DeviceId::Avd("Pixel".into());
        assert!(hub.screenshot(&avd, 100).await.is_err());
        assert!(
            hub.input(&avd, &Input::Tap { x: 0.1, y: 0.1 })
                .await
                .is_err()
        );
        let phone = DeviceId::Android("emulator-5554".into());
        assert!(hub.install(&phone, Path::new("/w/app.app")).await.is_err());
        hub.install(&phone, Path::new("/w/app-debug.APK"))
            .await
            .unwrap();
        assert_eq!(runner.calls()[0][3..], [
            "install",
            "-r",
            "/w/app-debug.APK"
        ]);
        assert!(
            hub.shutdown(&DeviceId::Android("R58M".into()))
                .await
                .is_err()
        );
        assert!(
            hub.boot(&avd).await.is_err(),
            "no emulator binary configured"
        );
    }
}
