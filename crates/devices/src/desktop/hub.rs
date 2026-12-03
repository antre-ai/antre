//! Desktop windows behind `tools.desktop`: every call re-reads the window
//! list and re-checks the app allowlist, so a client cannot reach another
//! app's window by guessing its id.

use std::sync::Arc;

use antre_config::schema::DesktopConfig;

use {
    super::types::{Backend, DesktopInput, Event, WindowInfo, WindowSnapshot},
    crate::{
        DeviceError,
        frame::{self, Frame},
    },
};

/// System overlays drawn above every window (menu bar, Dock, notification
/// banners). They do not take the clicks meant for the window below.
const OVERLAY_APPS: &[&str] = &[
    "Window Server",
    "Dock",
    "Control Center",
    "Notification Center",
    "SystemUIServer",
    "WindowManager",
    "TextInputMenuAgent",
];

pub struct Desktop {
    backend: Arc<dyn Backend>,
    config: DesktopConfig,
}

impl Desktop {
    /// The desktop preview when enabled and supported on this platform.
    #[must_use]
    pub fn detect(config: &DesktopConfig) -> Option<Self> {
        if !config.enabled {
            return None;
        }
        #[cfg(all(feature = "desktop", any(target_os = "macos", target_os = "windows")))]
        {
            #[cfg(feature = "tracing")]
            tracing::info!(apps = ?config.apps, input = config.allow_input, "desktop previews");
            Some(Self::new(
                Arc::new(super::system::SystemBackend),
                config.clone(),
            ))
        }
        #[cfg(not(all(feature = "desktop", any(target_os = "macos", target_os = "windows"))))]
        {
            #[cfg(feature = "tracing")]
            tracing::info!("desktop previews are not supported on this platform");
            None
        }
    }

    #[must_use]
    pub fn new(backend: Arc<dyn Backend>, config: DesktopConfig) -> Self {
        Self { backend, config }
    }

    #[must_use]
    pub fn allows_input(&self) -> bool {
        self.config.allow_input
    }

    fn allowed(&self, window: &WindowSnapshot) -> bool {
        !window.minimized
            && window.width > 0
            && window.height > 0
            && self.config.allows_app(&window.app, None)
    }

    async fn snapshot(&self) -> Result<Vec<WindowSnapshot>, DeviceError> {
        let backend = Arc::clone(&self.backend);
        tokio::task::spawn_blocking(move || backend.windows())
            .await
            .map_err(|error| DeviceError::Io(std::io::Error::other(error)))?
    }

    /// Windows of the allowed apps, front to back.
    pub async fn windows(&self) -> Result<Vec<WindowInfo>, DeviceError> {
        Ok(self
            .snapshot()
            .await?
            .iter()
            .filter(|window| self.allowed(window))
            .map(WindowInfo::from)
            .collect())
    }

    /// The window `id` with the windows in front of it, if it is allowed.
    async fn find(&self, id: u32) -> Result<(WindowSnapshot, Vec<WindowSnapshot>), DeviceError> {
        let windows = self.snapshot().await?;
        let index = windows
            .iter()
            .position(|window| window.id == id && self.allowed(window))
            .ok_or_else(|| DeviceError::UnknownDevice(format!("window {id}")))?;
        let mut front = windows;
        let target = front.remove(index);
        front.truncate(index);
        Ok((target, front))
    }

    pub async fn find_info(&self, id: u32) -> Result<WindowInfo, DeviceError> {
        Ok(WindowInfo::from(&self.find(id).await?.0))
    }

    pub async fn screenshot(&self, id: u32, max_edge: u32) -> Result<Frame, DeviceError> {
        let (window, _) = self.find(id).await?;
        let backend = Arc::clone(&self.backend);
        let image = tokio::task::spawn_blocking(move || backend.capture(window.id))
            .await
            .map_err(|error| DeviceError::Io(std::io::Error::other(error)))??;
        let result = frame::from_image(image, max_edge);
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            "antre_desktop_screenshots_total",
            "outcome" => if result.is_ok() { "ok" } else { "error" }
        )
        .increment(1);
        result
    }

    pub async fn input(&self, id: u32, input: &DesktopInput) -> Result<(), DeviceError> {
        if !self.config.allow_input {
            return Err(DeviceError::Unsupported(
                "input to desktop windows is off (tools.desktop.allow_input = false)",
            ));
        }
        input.validate()?;
        let (window, front) = self.find(id).await?;
        let events = plan(&window, &front, input)?;
        let backend = Arc::clone(&self.backend);
        tokio::task::spawn_blocking(move || backend.send(&events))
            .await
            .map_err(|error| DeviceError::Io(std::io::Error::other(error)))?
    }
}

/// A fraction of the window as an absolute screen point.
fn point(window: &WindowSnapshot, x: f64, y: f64) -> (i32, i32) {
    let offset = |fraction: f64, size: u32| {
        let max = f64::from(size.saturating_sub(1));
        (fraction * max).round().clamp(0.0, max) as i32
    };
    (
        window.x.saturating_add(offset(x, window.width)),
        window.y.saturating_add(offset(y, window.height)),
    )
}

/// Refuse a point another app's window covers: the click would land there.
fn ensure_uncovered(
    window: &WindowSnapshot,
    front: &[WindowSnapshot],
    (x, y): (i32, i32),
) -> Result<(), DeviceError> {
    let covered = front.iter().any(|other| {
        other.app != window.app
            && !OVERLAY_APPS.contains(&other.app.as_str())
            && other.contains(x, y)
    });
    if covered {
        return Err(DeviceError::Unsupported(
            "another window covers this point; bring the window to the front first",
        ));
    }
    Ok(())
}

/// The system events for `input` on `window`, after the safety checks.
fn plan(
    window: &WindowSnapshot,
    front: &[WindowSnapshot],
    input: &DesktopInput,
) -> Result<Vec<Event>, DeviceError> {
    if input.is_keyboard() && !window.focused {
        return Err(DeviceError::Unsupported(
            "keys go to the focused window: click in this window first",
        ));
    }
    Ok(match input {
        DesktopInput::Click {
            x,
            y,
            button,
            double,
        } => {
            let at = point(window, *x, *y);
            ensure_uncovered(window, front, at)?;
            vec![Event::MoveTo { x: at.0, y: at.1 }, Event::Click {
                button: *button,
                count: if *double {
                    2
                } else {
                    1
                },
            }]
        },
        DesktopInput::Drag { x1, y1, x2, y2 } => {
            let from = point(window, *x1, *y1);
            let to = point(window, *x2, *y2);
            ensure_uncovered(window, front, from)?;
            ensure_uncovered(window, front, to)?;
            vec![
                Event::MoveTo {
                    x: from.0,
                    y: from.1,
                },
                Event::Press(super::Button::Left),
                Event::MoveTo { x: to.0, y: to.1 },
                Event::Release(super::Button::Left),
            ]
        },
        DesktopInput::Scroll { x, y, dy } => {
            let at = point(window, *x, *y);
            ensure_uncovered(window, front, at)?;
            vec![Event::MoveTo { x: at.0, y: at.1 }, Event::Scroll(*dy)]
        },
        DesktopInput::Text { text } => vec![Event::Text(text.clone())],
        DesktopInput::Key { key } => vec![Event::Key(*key)],
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::desktop::types::Button, image::RgbaImage, std::sync::Mutex};

    fn window(id: u32, app: &str, x: i32, y: i32, focused: bool) -> WindowSnapshot {
        WindowSnapshot {
            id,
            app: app.into(),
            title: format!("{app} window"),
            x,
            y,
            width: 400,
            height: 300,
            minimized: false,
            focused,
        }
    }

    #[derive(Default)]
    struct Scripted {
        windows: Vec<WindowSnapshot>,
        sent: Mutex<Vec<Vec<Event>>>,
    }

    impl Backend for Scripted {
        fn windows(&self) -> Result<Vec<WindowSnapshot>, DeviceError> {
            Ok(self.windows.clone())
        }

        fn capture(&self, _id: u32) -> Result<image::DynamicImage, DeviceError> {
            Ok(image::DynamicImage::ImageRgba8(RgbaImage::new(800, 600)))
        }

        fn send(&self, events: &[Event]) -> Result<(), DeviceError> {
            self.sent.lock().unwrap().push(events.to_vec());
            Ok(())
        }
    }

    fn desktop(windows: Vec<WindowSnapshot>, allow_input: bool) -> (Desktop, Arc<Scripted>) {
        let backend = Arc::new(Scripted {
            windows,
            ..Default::default()
        });
        let config = DesktopConfig {
            enabled: true,
            apps: vec!["Simulator".into(), "My App".into()],
            allow_input,
            ..Default::default()
        };
        (
            Desktop::new(Arc::clone(&backend) as Arc<dyn Backend>, config),
            backend,
        )
    }

    #[test]
    fn disabled_config_detects_nothing() {
        assert!(Desktop::detect(&DesktopConfig::default()).is_none());
    }

    #[tokio::test]
    async fn only_allowed_visible_windows_are_listed_or_captured() {
        let mut minimized = window(4, "My App", 0, 0, false);
        minimized.minimized = true;
        let (desktop, _) = desktop(
            vec![
                window(1, "Terminal", 0, 0, true),
                window(2, "Simulator", 10, 10, false),
                minimized,
            ],
            false,
        );
        let listed: Vec<u32> = desktop
            .windows()
            .await
            .unwrap()
            .iter()
            .map(|w| w.id)
            .collect();
        assert_eq!(listed, [2]);
        assert!(
            desktop.screenshot(1, 1280).await.is_err(),
            "Terminal is not allowed"
        );
        assert!(desktop.screenshot(4, 1280).await.is_err(), "minimized");
        let frame = desktop.screenshot(2, 400).await.unwrap();
        assert_eq!((frame.width, frame.height), (400, 300));
    }

    #[tokio::test]
    async fn input_needs_allow_input() {
        let (desktop, backend) = desktop(vec![window(2, "Simulator", 0, 0, true)], false);
        let click = DesktopInput::Click {
            x: 0.5,
            y: 0.5,
            button: Button::Left,
            double: false,
        };
        assert!(desktop.input(2, &click).await.is_err());
        assert!(backend.sent.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn clicks_land_inside_the_window_and_not_through_others() {
        let (desktop, backend) = desktop(
            vec![
                window(9, "Dock", 0, 0, false),
                window(1, "Terminal", 300, 200, true),
                window(2, "Simulator", 100, 100, false),
            ],
            true,
        );
        desktop
            .input(2, &DesktopInput::Click {
                x: 0.0,
                y: 0.0,
                button: Button::Right,
                double: true,
            })
            .await
            .unwrap();
        assert_eq!(backend.sent.lock().unwrap()[0], [
            Event::MoveTo { x: 100, y: 100 },
            Event::Click {
                button: Button::Right,
                count: 2
            }
        ]);
        let covered = DesktopInput::Click {
            x: 1.0,
            y: 1.0,
            button: Button::Left,
            double: false,
        };
        let error = desktop.input(2, &covered).await.unwrap_err();
        assert!(error.to_string().contains("covers"));
        assert_eq!(backend.sent.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn keys_only_go_to_a_focused_allowed_window() {
        let (desktop, backend) = desktop(
            vec![
                window(1, "Terminal", 0, 0, true),
                window(2, "Simulator", 500, 0, false),
            ],
            true,
        );
        let text = DesktopInput::Text {
            text: "hello".into(),
        };
        assert!(
            desktop
                .input(2, &text)
                .await
                .unwrap_err()
                .to_string()
                .contains("focused")
        );
        assert!(
            desktop.input(1, &text).await.is_err(),
            "Terminal is not allowed"
        );
        let (desktop, backend_focused) = desktop_focused();
        desktop.input(2, &text).await.unwrap();
        assert_eq!(backend_focused.sent.lock().unwrap()[0], [Event::Text(
            "hello".into()
        )]);
        assert!(backend.sent.lock().unwrap().is_empty());
    }

    fn desktop_focused() -> (Desktop, Arc<Scripted>) {
        desktop(vec![window(2, "Simulator", 0, 0, true)], true)
    }

    #[test]
    fn drags_and_scrolls_become_pointer_events() {
        let target = window(2, "Simulator", 10, 20, true);
        let drag = plan(&target, &[], &DesktopInput::Drag {
            x1: 0.0,
            y1: 0.0,
            x2: 1.0,
            y2: 1.0,
        })
        .unwrap();
        assert_eq!(drag, [
            Event::MoveTo { x: 10, y: 20 },
            Event::Press(Button::Left),
            Event::MoveTo { x: 409, y: 319 },
            Event::Release(Button::Left),
        ]);
        let scroll = plan(&target, &[], &DesktopInput::Scroll {
            x: 0.5,
            y: 0.5,
            dy: -3,
        })
        .unwrap();
        assert_eq!(scroll[1], Event::Scroll(-3));
    }
}
