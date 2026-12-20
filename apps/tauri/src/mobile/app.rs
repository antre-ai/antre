//! The mobile app: its own page, then the daemon's pages.
//!
//! The app's own page (`pages/`, the only page with IPC) keeps the servers
//! and checks that one answers. The app then opens the daemon's pairing
//! page; after pairing, the daemon's pages run with the device session, which
//! the app keeps (Keychain on iOS) and registers for push from.

use std::sync::atomic::{AtomicBool, Ordering};

use {
    tauri::{
        Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, webview::PageLoadEvent,
    },
    tauri_plugin_antre_push::AntrePushExt,
    url::Url,
};

use {
    super::push,
    crate::{
        own_page::{self, PageError},
        page_script,
        pairing::{self, DeviceKind},
        servers::{self, ServerBook, ServersView},
        session,
    },
};

const WINDOW: &str = "main";

struct MobileState {
    book: ServerBook,
    in_use: AtomicBool,
}

impl MobileState {
    fn current(&self) -> Option<Url> {
        self.book.list().current().map(|server| server.url.clone())
    }

    fn view(&self) -> ServersView {
        let list = self.book.list();
        let current = list.current().map(Into::into);
        ServersView::new(list, current, self.in_use.load(Ordering::SeqCst))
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
            servers_state,
            check_address,
            add_server,
            open_server,
            forget_server
        ])
        .setup(|app| {
            app.manage(MobileState {
                book: ServerBook::open(app.path().app_config_dir()?),
                in_use: AtomicBool::new(false),
            });
            let script =
                page_script::init_script(std::env::consts::OS, &push::presence_members()?)?;
            let window =
                WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                    .initialization_script(script)
                    .on_page_load(|window, payload| {
                        if payload.event() == PageLoadEvent::Finished {
                            on_page_loaded(window, payload.url().clone());
                        }
                    })
                    .build()?;
            let opener = window.clone();
            if let Err(error) = app.antre_push().on_notification_opened(move |opened| {
                let state = opener.state::<MobileState>();
                let Some(server) = state.current() else {
                    return;
                };
                state.in_use.store(true, Ordering::SeqCst);
                let target = servers::notification_target(&server, opened.url.as_deref());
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

#[tauri::command]
fn servers_state(
    window: WebviewWindow,
    state: State<'_, MobileState>,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    Ok(state.view())
}

#[tauri::command]
fn check_address(window: WebviewWindow, address: String) -> Result<Url, PageError> {
    own_page::check_caller(&window)?;
    Ok(servers::normalize(&address)?)
}

/// Save a server, already found reachable by the page.
#[tauri::command]
fn add_server(
    window: WebviewWindow,
    state: State<'_, MobileState>,
    url: String,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    state.book.add(servers::normalize(&url)?)?;
    Ok(state.view())
}

/// Open a saved server: the web UI if the device is still paired, otherwise
/// its pairing page. The next launch opens it too.
#[tauri::command]
fn open_server(
    window: WebviewWindow,
    state: State<'_, MobileState>,
    url: Url,
) -> Result<(), PageError> {
    own_page::check_caller(&window)?;
    if state.book.list().get(&url).is_none() {
        return Err(PageError::Other("unknown server".to_owned()));
    }
    state.book.set_current(Some(url.clone()))?;
    state.in_use.store(true, Ordering::SeqCst);
    open_in(window, url.clone(), url);
    Ok(())
}

/// Forget a server, its session, and the push keys so that it can no longer
/// notify this device: the other servers get the new keys when they are
/// opened. The daemon drops the device when the push service reports its
/// token gone.
#[tauri::command]
async fn forget_server(
    window: WebviewWindow,
    state: State<'_, MobileState>,
    url: Url,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    if state.current().as_ref() == Some(&url) {
        state.in_use.store(false, Ordering::SeqCst);
    }
    state.book.remove(&url)?;
    let forgotten = tauri::async_runtime::spawn_blocking(move || {
        forget_session(&window, &url);
        if let Err(error) = window.antre_push().forget() {
            tracing::debug!(%error, "no push keys to forget");
        }
    })
    .await;
    if let Err(error) = forgotten {
        tracing::warn!(%error, "the session may still be there");
    }
    Ok(state.view())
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
    let Some(server) = window.state::<MobileState>().current() else {
        return;
    };
    if !servers::serves(&server, &page) {
        return;
    }
    let signing_in = servers::is_sign_in(&server, &page);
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
    session::clear(window, server);
}
