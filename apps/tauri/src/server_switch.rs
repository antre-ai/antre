//! Which daemon the desktop window shows, and the commands of the app's own
//! page (`pages/servers.js`) to change it.

use std::{
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};

use {
    secrecy::SecretString,
    tauri::{AppHandle, Manager, State, WebviewWindow},
    url::Url,
};

use crate::{
    cli::Mode,
    connect::{self, Connection, EventAccess},
    desktop,
    event_watch::{self, EventWatch},
    own_page::{self, PageError},
    probe,
    servers::{self, CurrentServer, ServerBook, ServerList, ServersView},
    session,
    sidecar::SidecarEvent,
};

#[derive(Debug, Clone, PartialEq, Eq)]
enum Target {
    /// The daemon of this computer.
    Local,
    Server(Url),
}

/// The daemon of `--remote`, which need not be in the list.
struct GivenRemote {
    url: Url,
    api_key: Option<SecretString>,
}

/// A daemon ready to be shown.
struct Found {
    url: Url,
    kind: &'static str,
    events: EventAccess,
}

impl From<&Connection> for Found {
    fn from(connection: &Connection) -> Self {
        Self {
            url: connection.url.clone(),
            kind: connection.kind,
            events: connection.events.clone(),
        }
    }
}

/// Tauri state.
pub struct ServerSwitch {
    book: ServerBook,
    app_data: PathBuf,
    /// How the daemon of this computer is reached.
    local_mode: Mode,
    given: Option<GivenRemote>,
    target: Mutex<Target>,
    in_use: AtomicBool,
    attempt: AtomicU64,
    /// Kept while another server is shown: its sidecar keeps working, and is
    /// there when the user comes back. Locked while it starts, so that two
    /// clicks start one daemon.
    local: tokio::sync::Mutex<Option<Connection>>,
}

/// What the command line asks for wins over the saved choice.
fn first_target(mode: &Mode, given: Option<&GivenRemote>, list: &ServerList) -> Target {
    match (given, mode, list.current()) {
        (Some(given), ..) => Target::Server(given.url.clone()),
        (None, Mode::Auto, Some(server)) => Target::Server(server.url.clone()),
        _ => Target::Local,
    }
}

impl ServerSwitch {
    pub fn new(mode: Mode, config_dir: PathBuf, app_data: PathBuf) -> anyhow::Result<Self> {
        let book = ServerBook::open(config_dir);
        let (local_mode, given) = match mode {
            Mode::Remote { url, api_key } => {
                let url = servers::normalize(url.as_str())?;
                (Mode::Auto, Some(GivenRemote { url, api_key }))
            },
            mode => (mode, None),
        };
        let target = first_target(&local_mode, given.as_ref(), &book.list());
        Ok(Self {
            book,
            app_data,
            local_mode,
            given,
            target: Mutex::new(target),
            in_use: AtomicBool::new(false),
            attempt: AtomicU64::new(0),
            local: tokio::sync::Mutex::new(None),
        })
    }

    fn target(&self) -> Target {
        self.target
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn set_target(&self, target: Target, in_use: bool) {
        *self.target.lock().unwrap_or_else(|e| e.into_inner()) = target;
        self.in_use.store(in_use, Ordering::SeqCst);
    }

    fn view(&self) -> ServersView {
        let list = self.book.list();
        let current = match self.target() {
            Target::Local => CurrentServer {
                name: None,
                url: None,
            },
            Target::Server(url) => match list.get(&url) {
                Some(server) => server.into(),
                None => CurrentServer {
                    name: Some(servers::default_name(&url)),
                    url: Some(url),
                },
            },
        };
        ServersView::new(list, Some(current), self.in_use.load(Ordering::SeqCst))
    }

    /// The page only opens what the user saved or gave on the command line.
    fn resolve(&self, url: Option<Url>) -> Option<Target> {
        let Some(url) = url else {
            return Some(Target::Local);
        };
        let known = self.book.list().get(&url).is_some()
            || self.given.as_ref().is_some_and(|given| given.url == url);
        known.then_some(Target::Server(url))
    }

    fn begin(&self) -> u64 {
        self.attempt.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn is_last(&self, attempt: u64) -> bool {
        self.attempt.load(Ordering::SeqCst) == attempt
    }

    async fn connect(&self, app: &AppHandle, target: &Target) -> anyhow::Result<Found> {
        match target {
            Target::Local => self.connect_local(app).await,
            Target::Server(url) => {
                let api_key = self
                    .given
                    .as_ref()
                    .filter(|given| given.url == *url)
                    .and_then(|given| given.api_key.clone());
                let mode = Mode::Remote {
                    url: url.clone(),
                    api_key,
                };
                let connection = connect::connect(mode, self.app_data.clone(), |_| {}).await?;
                Ok(Found::from(&connection))
            },
        }
    }

    async fn connect_local(&self, app: &AppHandle) -> anyhow::Result<Found> {
        let mut slot = self.local.lock().await;
        if let Some(running) = slot.as_ref()
            && probe::health(&running.url).await.is_ok()
        {
            return Ok(running.into());
        }
        if let Some(sidecar) = slot.take().and_then(|stopped| stopped.sidecar) {
            sidecar.shutdown().await;
        }
        let handle = app.clone();
        let connection = connect::connect(
            self.local_mode.clone(),
            self.app_data.clone(),
            move |event| on_sidecar_event(&handle, event),
        )
        .await?;
        let found = Found::from(&connection);
        *slot = Some(connection);
        Ok(found)
    }

    /// Stop the sidecar, at the end of the app.
    pub fn shutdown(&self) {
        // Locked while the daemon starts: nothing to stop cleanly yet.
        let sidecar = self
            .local
            .try_lock()
            .ok()
            .and_then(|mut slot| slot.take())
            .and_then(|connection| connection.sidecar);
        if let Some(sidecar) = sidecar {
            // The run loop is not inside the async runtime, so blocking here
            // is allowed; the child must be gone before the process exits.
            tauri::async_runtime::block_on(sidecar.shutdown());
        }
    }
}

fn on_sidecar_event(app: &AppHandle, event: SidecarEvent) {
    let switch = app.state::<ServerSwitch>();
    let on_screen = switch.in_use.load(Ordering::SeqCst) && switch.target() == Target::Local;
    if event == SidecarEvent::Restarted && on_screen {
        if let Some(window) = app.get_webview_window(desktop::MAIN_WINDOW)
            && let Ok(url) = window.url()
            && matches!(url.scheme(), "http" | "https")
        {
            let _ = window.navigate(url);
        }
        if let Some(watch) = app.try_state::<EventWatch>() {
            watch.reconnect_now();
        }
    }
    let (title, body) = desktop::sidecar_notice(event);
    desktop::notify(app, title, body);
}

/// The list of servers, from the tray.
pub fn show_list(app: &AppHandle) {
    desktop::show_main_window(app);
    if let Some(window) = app.get_webview_window(desktop::MAIN_WINDOW)
        && let Ok(list) = Url::parse(own_page::SERVERS_URL)
        && let Err(error) = window.navigate(list)
    {
        tracing::error!(%error, "could not show the servers");
    }
}

#[tauri::command]
pub fn servers_state(
    window: WebviewWindow,
    switch: State<'_, ServerSwitch>,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    // The page was opened again: what it was waiting for no longer counts.
    switch.begin();
    let view = switch.view();
    tracing::debug!(?view, "the app's page opened");
    Ok(view)
}

#[tauri::command]
pub fn check_address(window: WebviewWindow, address: String) -> Result<Url, PageError> {
    own_page::check_caller(&window)?;
    Ok(servers::normalize(&address)?)
}

/// Save a server that answers.
#[tauri::command]
pub async fn add_server(
    window: WebviewWindow,
    switch: State<'_, ServerSwitch>,
    url: String,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    let url = servers::normalize(&url)?;
    probe::health(&url)
        .await
        .map_err(|error| PageError::Unreachable(format!("{error:#}")))?;
    switch.book.add(url)?;
    Ok(switch.view())
}

/// Connect to a server, `None` for this computer, and show it. `chosen` by
/// the user: the next launch opens it too.
#[tauri::command]
pub async fn open_server(
    window: WebviewWindow,
    switch: State<'_, ServerSwitch>,
    url: Option<Url>,
    chosen: bool,
) -> Result<(), PageError> {
    own_page::check_caller(&window)?;
    let target = switch
        .resolve(url)
        .ok_or_else(|| PageError::Other("unknown server".to_owned()))?;
    let attempt = switch.begin();
    let app = window.app_handle();
    let Found { url, kind, events } = switch
        .connect(app, &target)
        .await
        .map_err(|error| PageError::Unreachable(format!("{error:#}")))?;
    if !switch.is_last(attempt) {
        return Ok(());
    }
    if chosen {
        let current = match &target {
            Target::Local => None,
            Target::Server(url) => Some(url.clone()),
        };
        if let Err(error) = switch.book.set_current(current) {
            tracing::warn!(
                error = format!("{error:#}"),
                "the choice will not be remembered"
            );
        }
    }
    // The URL may carry a one-time session ticket: log the origin only.
    tracing::info!(origin = %url.origin().ascii_serialization(), kind, "showing daemon");
    window
        .navigate(url)
        .map_err(|error| PageError::Other(error.to_string()))?;
    switch.set_target(target, true);
    event_watch::switch_to(app, events, &switch.app_data);
    Ok(())
}

/// The user went back to the list: an answer that comes late is ignored.
#[tauri::command]
pub fn cancel_open(
    window: WebviewWindow,
    switch: State<'_, ServerSwitch>,
) -> Result<(), PageError> {
    own_page::check_caller(&window)?;
    switch.begin();
    Ok(())
}

/// Forget a server and its session on this computer.
#[tauri::command]
pub async fn forget_server(
    window: WebviewWindow,
    switch: State<'_, ServerSwitch>,
    url: Url,
) -> Result<ServersView, PageError> {
    own_page::check_caller(&window)?;
    switch.book.remove(&url)?;
    if switch.target() == Target::Server(url.clone()) {
        switch.begin();
        switch.set_target(Target::Local, false);
        event_watch::switch_to(
            window.app_handle(),
            EventAccess::Unavailable("the server was forgotten"),
            &switch.app_data,
        );
    }
    let cleared = tauri::async_runtime::spawn_blocking(move || session::clear(&window, &url)).await;
    if let Err(error) = cleared {
        tracing::warn!(%error, "could not remove the session");
    }
    Ok(switch.view())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, crate::cli::SidecarOptions};

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    fn switch(mode: Mode, saved: &[&str], current: Option<&str>) -> ServerSwitch {
        let dir = tempfile::tempdir().unwrap();
        let book = ServerBook::open(dir.path().to_owned());
        for server in saved {
            book.add(url(server)).unwrap();
        }
        book.set_current(current.map(url)).unwrap();
        ServerSwitch::new(mode, dir.path().to_owned(), dir.path().to_owned()).unwrap()
    }

    fn remote(address: &str) -> Mode {
        Mode::Remote {
            url: url(address),
            api_key: None,
        }
    }

    const BOX: &str = "https://box.example/";

    #[test]
    fn the_first_launch_opens_this_computer() {
        assert_eq!(switch(Mode::Auto, &[], None).target(), Target::Local);
        assert_eq!(switch(Mode::Auto, &[BOX], None).target(), Target::Local);
    }

    #[test]
    fn the_saved_choice_is_opened_again() {
        assert_eq!(
            switch(Mode::Auto, &[BOX], Some(BOX)).target(),
            Target::Server(url(BOX))
        );
    }

    #[test]
    fn the_command_line_wins_over_the_saved_choice() {
        let sidecar = Mode::Sidecar(SidecarOptions::default());
        assert_eq!(switch(sidecar, &[BOX], Some(BOX)).target(), Target::Local);
        assert_eq!(
            switch(remote("https://other.example/antre"), &[BOX], Some(BOX)).target(),
            Target::Server(url("https://other.example/antre/"))
        );
    }

    #[test]
    fn only_known_servers_are_opened() {
        let switch = switch(remote("https://given.example/"), &[BOX], None);
        assert_eq!(switch.resolve(None), Some(Target::Local));
        assert!(switch.resolve(Some(url(BOX))).is_some());
        assert!(
            switch
                .resolve(Some(url("https://given.example/")))
                .is_some()
        );
        assert_eq!(switch.resolve(Some(url("https://evil.example/"))), None);
    }

    #[test]
    fn a_remote_of_the_command_line_has_a_name_without_being_saved() {
        let view = serde_json::to_value(switch(remote(BOX), &[], None).view()).unwrap();
        assert_eq!(view["current"]["name"], "box");
        assert_eq!(view["servers"], serde_json::json!([]));
    }

    #[test]
    fn a_later_attempt_replaces_the_first() {
        let switch = switch(Mode::Auto, &[], None);
        let first = switch.begin();
        assert!(switch.is_last(first));
        switch.begin();
        assert!(!switch.is_last(first));
    }
}
