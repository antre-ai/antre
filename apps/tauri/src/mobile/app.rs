//! The mobile app: the bundled server page, then the daemon's own pages.
//!
//! The bundled page (`mobile/index.html`, the only page with IPC) asks for
//! the server address once and checks that it answers. The app then opens
//! the daemon's pairing page; after pairing, the daemon's pages run with the
//! device session, which the app keeps (Keychain on iOS) and registers for
//! push from.

use std::{path::PathBuf, sync::Mutex};

use {
    tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, webview::PageLoadEvent},
    tauri_plugin_antre_push::AntrePushExt,
    url::Url,
};

use {
    super::{push, server, session},
    crate::pairing::{self, DeviceKind},
};

const WINDOW: &str = "main";

struct MobileState {
    config_dir: PathBuf,
    server: Mutex<Option<Url>>,
}

impl MobileState {
    fn server(&self) -> Option<Url> {
        self.server
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn set_server(&self, url: Option<Url>) {
        *self.server.lock().unwrap_or_else(|e| e.into_inner()) = url;
    }
}

#[tauri::mobile_entry_point]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("ANTRE_SHELL_LOG")
                .unwrap_or_else(|_| "info".into()),
        )
        .init();
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_antre_push::init())
        .invoke_handler(tauri::generate_handler![
            saved_server,
            connect_server,
            open_server,
            forget_server
        ])
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let saved = server::load(&config_dir);
            app.manage(MobileState {
                config_dir,
                server: Mutex::new(saved),
            });
            let window =
                WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                    .initialization_script(push::init_script(std::env::consts::OS)?)
                    .on_page_load(|window, payload| {
                        if payload.event() == PageLoadEvent::Finished {
                            on_page_loaded(window, payload.url().clone());
                        }
                    })
                    .build()?;
            let opener = window.clone();
            if let Err(error) = app.antre_push().on_notification_opened(move |opened| {
                let Some(server) = opener.state::<MobileState>().server() else {
                    return;
                };
                let target = server::notification_target(&server, opened.url.as_deref());
                open_in(opener.clone(), server, target);
            }) {
                tracing::debug!(%error, "no notification taps on this platform");
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(error) = result {
        tracing::error!(%error, "the app stopped");
    }
}

/// The saved server, for the bundled page to check and open.
#[tauri::command]
fn saved_server(state: tauri::State<'_, MobileState>) -> Option<String> {
    state.server().map(String::from)
}

/// Save the server the user typed (already found reachable by the page)
/// and open its pairing page.
#[tauri::command]
fn connect_server(
    address: String,
    window: WebviewWindow,
    state: tauri::State<'_, MobileState>,
) -> Result<(), String> {
    let url = server::normalize(&address).map_err(|error| format!("{error:#}"))?;
    server::save(&state.config_dir, &url).map_err(|error| format!("{error:#}"))?;
    state.set_server(Some(url.clone()));
    let target = pairing::pairing_url(
        &url,
        &pairing::device_name(std::env::consts::OS),
        DeviceKind::Mobile,
    )
    .map_err(|error| format!("{error:#}"))?;
    open_in(window, url, target);
    Ok(())
}

/// Open the saved server: the app if the device is still paired, otherwise
/// its pairing page.
#[tauri::command]
fn open_server(window: WebviewWindow, state: tauri::State<'_, MobileState>) -> Result<(), String> {
    let server = state.server().ok_or("no server is saved")?;
    open_in(window, server.clone(), server);
    Ok(())
}

/// Forget the server, its session and the push keys, back to the address
/// form. The daemon drops the device when APNS reports its token gone.
#[tauri::command]
fn forget_server(window: WebviewWindow, state: tauri::State<'_, MobileState>) {
    let previous = state.server();
    server::forget(&state.config_dir);
    state.set_server(None);
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(server) = previous {
            forget_session(&window, &server);
        }
        if let Err(error) = window.antre_push().forget() {
            tracing::debug!(%error, "no push keys to forget");
        }
    });
}

/// Navigate to `target` on `server`, putting the session back first when
/// the web view lost it. Cookie calls go through the main thread, so this
/// runs off it.
fn open_in(window: WebviewWindow, server: Url, target: Url) {
    tauri::async_runtime::spawn_blocking(move || {
        restore_session(&window, &server);
        let target = if has_session(&window, &server) || target != server {
            target
        } else {
            pairing::pairing_url(
                &server,
                &pairing::device_name(std::env::consts::OS),
                DeviceKind::Mobile,
            )
            .unwrap_or(target)
        };
        if let Err(error) = window.navigate(target) {
            tracing::error!(%error, "navigation failed");
        }
    });
}

fn has_session(window: &WebviewWindow, server: &Url) -> bool {
    window
        .cookies_for_url(server.clone())
        .is_ok_and(|cookies| session::find(&cookies).is_some())
}

/// After each daemon page load: keep the session, or drop a stale copy on
/// the sign-in page, and register for push once signed in.
fn on_page_loaded(window: WebviewWindow, page: Url) {
    let Some(server) = window.state::<MobileState>().server() else {
        return;
    };
    if !server::serves(&server, &page) {
        return;
    }
    let signing_in = server::is_sign_in(&server, &page);
    tauri::async_runtime::spawn_blocking(move || {
        let current = window
            .cookies_for_url(server.clone())
            .ok()
            .and_then(|cookies| session::find(&cookies));
        match (&current, signing_in) {
            (Some(value), _) => keep_session(&server, value),
            (None, true) => forget_session(&window, &server),
            (None, false) => {},
        }
        if current.is_some() && !signing_in {
            register_push(&window, &server);
        }
    });
}

fn register_push(window: &WebviewWindow, server: &Url) {
    let native = match window.antre_push().registration() {
        Ok(native) => native,
        Err(error) => {
            tracing::debug!(%error, "push registration unavailable");
            return;
        },
    };
    let platform = if cfg!(target_os = "ios") {
        antre_push_protocol::DevicePlatform::Ios
    } else {
        antre_push_protocol::DevicePlatform::Android
    };
    let label = pairing::device_name(std::env::consts::OS);
    let registration = match push::device_registration(&native, &label, platform) {
        Ok(registration) => registration,
        Err(reason) => {
            tracing::info!(reason, "this device will not receive pushes");
            return;
        },
    };
    match push::register_script(server, &registration) {
        Ok(script) => {
            if let Err(error) = window.eval(script) {
                tracing::warn!(%error, "could not run the push registration");
            }
        },
        Err(error) => tracing::warn!(%error, "could not build the push registration"),
    }
}

#[cfg(target_os = "ios")]
fn keep_session(server: &Url, value: &str) {
    let account = session::account(server);
    if super::keychain::load(&account).as_deref() != Some(value) {
        super::keychain::save(&account, value);
    }
}

#[cfg(not(target_os = "ios"))]
fn keep_session(_server: &Url, _value: &str) {}

#[cfg(target_os = "ios")]
fn restore_session(window: &WebviewWindow, server: &Url) {
    if has_session(window, server) {
        return;
    }
    let Some(value) = super::keychain::load(&session::account(server)) else {
        return;
    };
    if let Some(cookie) = session::restore(server, &value)
        && let Err(error) = window.set_cookie(cookie)
    {
        tracing::warn!(%error, "could not restore the session");
    }
}

#[cfg(not(target_os = "ios"))]
fn restore_session(_window: &WebviewWindow, _server: &Url) {}

fn forget_session(window: &WebviewWindow, server: &Url) {
    #[cfg(target_os = "ios")]
    super::keychain::delete(&session::account(server));
    if let Ok(cookies) = window.cookies_for_url(server.clone()) {
        for cookie in cookies
            .into_iter()
            .filter(|cookie| cookie.name() == session::SESSION_COOKIE)
        {
            let _ = window.delete_cookie(cookie);
        }
    }
}
