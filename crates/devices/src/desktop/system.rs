//! The system backend: window capture with `xcap` (CoreGraphics on macOS,
//! Windows Graphics Capture / GDI on Windows) and input with `enigo`.
//! On macOS the gateway process needs Screen Recording to see other apps'
//! windows and Accessibility to send input.

use {
    enigo::{Axis, Coordinate, Direction, Enigo, Keyboard, Mouse, Settings},
    image::DynamicImage,
};

use {
    super::types::{Backend, Button, DesktopKey, Event, WindowSnapshot},
    crate::DeviceError,
};

pub struct SystemBackend;

fn capture_error(error: xcap::XCapError) -> DeviceError {
    DeviceError::Command {
        program: "window capture".into(),
        message: format!("{error} (on macOS, grant Screen Recording to the app running Antre)"),
    }
}

fn input_error(error: impl std::fmt::Display) -> DeviceError {
    DeviceError::Command {
        program: "desktop input".into(),
        message: format!("{error} (on macOS, grant Accessibility to the app running Antre)"),
    }
}

fn snapshot(window: &xcap::Window) -> Option<WindowSnapshot> {
    Some(WindowSnapshot {
        id: window.id().ok()?,
        app: window.app_name().unwrap_or_default(),
        title: window.title().unwrap_or_default(),
        x: window.x().ok()?,
        y: window.y().ok()?,
        width: window.width().ok()?,
        height: window.height().ok()?,
        minimized: window.is_minimized().unwrap_or(false),
        focused: window.is_focused().unwrap_or(false),
    })
}

fn button(button: Button) -> enigo::Button {
    match button {
        Button::Left => enigo::Button::Left,
        Button::Right => enigo::Button::Right,
    }
}

fn key(key: DesktopKey) -> enigo::Key {
    match key {
        DesktopKey::Enter => enigo::Key::Return,
        DesktopKey::Delete => enigo::Key::Backspace,
        DesktopKey::ForwardDelete => enigo::Key::Delete,
        DesktopKey::Tab => enigo::Key::Tab,
        DesktopKey::Escape => enigo::Key::Escape,
        DesktopKey::Space => enigo::Key::Space,
        DesktopKey::Up => enigo::Key::UpArrow,
        DesktopKey::Down => enigo::Key::DownArrow,
        DesktopKey::Left => enigo::Key::LeftArrow,
        DesktopKey::Right => enigo::Key::RightArrow,
        DesktopKey::Home => enigo::Key::Home,
        DesktopKey::End => enigo::Key::End,
        DesktopKey::PageUp => enigo::Key::PageUp,
        DesktopKey::PageDown => enigo::Key::PageDown,
    }
}

impl Backend for SystemBackend {
    fn windows(&self) -> Result<Vec<WindowSnapshot>, DeviceError> {
        Ok(xcap::Window::all()
            .map_err(capture_error)?
            .iter()
            .filter_map(snapshot)
            .collect())
    }

    fn capture(&self, id: u32) -> Result<DynamicImage, DeviceError> {
        let window = xcap::Window::all()
            .map_err(capture_error)?
            .into_iter()
            .find(|window| window.id().ok() == Some(id))
            .ok_or_else(|| DeviceError::UnknownDevice(format!("window {id}")))?;
        let image = window.capture_image().map_err(capture_error)?;
        Ok(DynamicImage::ImageRgba8(image))
    }

    fn send(&self, events: &[Event]) -> Result<(), DeviceError> {
        let settings = Settings {
            open_prompt_to_get_permissions: false,
            ..Settings::default()
        };
        let mut enigo = Enigo::new(&settings).map_err(input_error)?;
        for event in events {
            match event {
                Event::MoveTo { x, y } => enigo.move_mouse(*x, *y, Coordinate::Abs),
                Event::Press(which) => enigo.button(button(*which), Direction::Press),
                Event::Release(which) => enigo.button(button(*which), Direction::Release),
                Event::Click {
                    button: which,
                    count,
                } => (0..*count).try_for_each(|_| enigo.button(button(*which), Direction::Click)),
                Event::Scroll(lines) => enigo.scroll(*lines, Axis::Vertical),
                Event::Text(text) => enigo.text(text),
                Event::Key(which) => enigo.key(key(*which), Direction::Click),
            }
            .map_err(input_error)?;
        }
        Ok(())
    }
}
