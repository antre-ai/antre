//! Native notifications for the daemon's chat events.
//!
//! Pages served by the daemon get no Tauri IPC, so the web UI cannot post
//! notifications itself. The shell opens its own WebSocket to the daemon
//! instead, with a key scoped to reading and approvals, and notifies a
//! finished reply or an approval request while its window is not in front.
//! `antre-client` reconnects with backoff when the daemon restarts.

use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use {
    antre_client::{
        ClientIdentity, ClientUpdate, ConnectOptions, Endpoint, ManagedClient,
        api::Rpc,
        backoff::Backoff,
        protocol::client_api::{ApprovalDecision, events},
    },
    secrecy::SecretString,
    tauri::{AppHandle, Manager, WebviewWindow, async_runtime::JoinHandle},
    tauri_plugin_notification::{Action, ActionPerformed, ActionType, NotificationExt},
};

use crate::{
    chat_alerts::{self, Alert, Notice},
    connect::EventAccess,
    desktop::{self, MAIN_WINDOW},
    shell_key::{self, KeyFile},
    sidecar::IsolatedDirs,
};

const APPROVAL_ACTIONS: &str = "antre-approval";
const APPROVE: &str = "approve";
const TAP: &str = "tap";
/// Notifications whose click is still remembered; older ones only show the window.
const REMEMBERED: usize = 64;
const TITLE_LOOKUP_TIMEOUT: Duration = Duration::from_secs(3);

/// What a click on one notification does.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Target {
    session_key: Option<String>,
    approve: Option<String>,
}

/// The shell's event connection and its notifications, as Tauri state.
#[derive(Default)]
pub struct EventWatch {
    client: Mutex<Option<ManagedClient>>,
    targets: Mutex<Targets>,
    task: Mutex<Option<JoinHandle<()>>>,
}

impl EventWatch {
    /// Retry now instead of waiting out the backoff (the sidecar is back).
    pub fn reconnect_now(&self) {
        if let Some(client) = lock(&self.client).as_ref() {
            client.reconnect_now();
        }
    }

    fn set_client(&self, client: Option<ManagedClient>) {
        *lock(&self.client) = client;
    }

    fn client(&self) -> Option<ManagedClient> {
        lock(&self.client).clone()
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Notification ids and their targets, the oldest forgotten first.
#[derive(Debug, Default)]
struct Targets {
    last_id: i32,
    entries: VecDeque<(i32, Target)>,
}

impl Targets {
    /// A fresh id for `target`. Ids start at 1: 0 is every other
    /// notification of the shell (daemon crashes), which has no target.
    fn insert(&mut self, target: Target) -> i32 {
        self.last_id = self.last_id.checked_add(1).unwrap_or(1);
        if self.entries.len() == REMEMBERED {
            self.entries.pop_front();
        }
        self.entries.push_back((self.last_id, target));
        self.last_id
    }

    fn get(&self, id: i32) -> Option<Target> {
        self.entries
            .iter()
            .find(|(entry, _)| *entry == id)
            .map(|(_, target)| target.clone())
    }
}

/// What to do with the connection after an update.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Continue,
    /// The key was rejected: mint a new one and connect again.
    Remint,
    Stop,
}

/// Reconnection is `ManagedClient`'s job; this decides what a rejected key
/// means. A minted key is replaced once (the daemon's credentials were reset
/// or the key revoked); a second rejection in a row stops, so a broken setup
/// cannot fill the daemon with keys.
#[derive(Debug)]
struct KeyPolicy {
    can_remint: bool,
    reminted: bool,
}

impl KeyPolicy {
    fn new(can_remint: bool) -> Self {
        Self {
            can_remint,
            reminted: false,
        }
    }

    fn on_update(&mut self, update: &ClientUpdate) -> Step {
        match update {
            ClientUpdate::Connected { .. } => {
                self.reminted = false;
                Step::Continue
            },
            ClientUpdate::AuthFailed { .. } if self.can_remint && !self.reminted => {
                self.reminted = true;
                Step::Remint
            },
            ClientUpdate::AuthFailed { .. } => Step::Stop,
            _ => Step::Continue,
        }
    }
}

enum KeySource {
    Fixed(SecretString),
    Minted {
        binary: PathBuf,
        dirs: Option<IsolatedDirs>,
        file: KeyFile,
    },
}

impl KeySource {
    async fn mint(&self) -> anyhow::Result<SecretString> {
        let Self::Minted { binary, dirs, file } = self else {
            anyhow::bail!("the key from ANTRE_API_KEY was rejected");
        };
        let key = shell_key::mint(binary, dirs.as_ref()).await?;
        file.save(&key)?;
        tracing::info!("minted the shell's notification key");
        Ok(key)
    }

    async fn current(&self) -> anyhow::Result<SecretString> {
        match self {
            Self::Fixed(key) => Ok(key.clone()),
            Self::Minted { file, .. } => match file.load() {
                Some(key) => Ok(key),
                None => self.mint().await,
            },
        }
    }
}

/// Register the notification actions and the click handler. Call once at
/// setup, before any notification is shown: earlier ones report no clicks.
pub fn install(app: &AppHandle) {
    app.manage(EventWatch::default());
    let notifications = app.notification();
    let approval = ActionType::builder(APPROVAL_ACTIONS)
        .actions(vec![Action::builder(APPROVE, "Approve").build()])
        .build();
    if let Err(error) = notifications.register_action_types(vec![approval]) {
        tracing::warn!(%error, "could not register notification actions");
    }
    let handle = app.clone();
    if let Err(error) = notifications.on_action(move |performed| on_action(&handle, performed)) {
        tracing::warn!(%error, "notification clicks will not be handled");
    }
}

/// Listen to the daemon the window now shows instead of the last one, whose
/// notifications no longer lead anywhere.
pub fn switch_to(app: &AppHandle, access: EventAccess, app_data: &Path) {
    let Some(state) = app.try_state::<EventWatch>() else {
        return;
    };
    let mut task = lock(&state.task);
    if let Some(last) = task.take() {
        last.abort();
    }
    state.set_client(None);
    lock(&state.targets).entries.clear();
    *task = start(app.clone(), access, app_data);
}

fn start(app: AppHandle, access: EventAccess, app_data: &Path) -> Option<JoinHandle<()>> {
    let (endpoint, source) = match access {
        EventAccess::Local {
            endpoint,
            binary,
            dirs,
        } => {
            let file = KeyFile::new(app_data, dirs.is_some());
            (endpoint, KeySource::Minted { binary, dirs, file })
        },
        EventAccess::Remote { endpoint, api_key } => (endpoint, KeySource::Fixed(api_key)),
        EventAccess::Unavailable(reason) => {
            tracing::info!(reason, "no chat notifications");
            return None;
        },
    };
    Some(tauri::async_runtime::spawn(async move {
        if let Err(error) = watch(&app, endpoint, source).await {
            tracing::warn!(error = format!("{error:#}"), "chat notifications stopped");
        }
        if let Some(state) = app.try_state::<EventWatch>() {
            state.set_client(None);
        }
    }))
}

/// Closes the connection however its task ends, also when it is aborted.
struct OpenClient(ManagedClient);

impl Drop for OpenClient {
    fn drop(&mut self) {
        self.0.shutdown();
    }
}

async fn watch(app: &AppHandle, endpoint: Endpoint, source: KeySource) -> anyhow::Result<()> {
    let mut policy = KeyPolicy::new(matches!(source, KeySource::Minted { .. }));
    let mut key = source.current().await?;
    let identity = ClientIdentity {
        display_name: Some("Antre desktop".into()),
        ..ClientIdentity::new("antre-desktop-shell", env!("CARGO_PKG_VERSION"))
    };
    loop {
        let options =
            ConnectOptions::new(endpoint.clone(), identity.clone()).with_api_key(Some(key.clone()));
        let (client, mut updates) = ManagedClient::spawn_with_backoff(
            options,
            vec![
                events::CHAT.to_owned(),
                events::EXEC_APPROVAL_REQUESTED.to_owned(),
            ],
            // The daemon is usually on this machine: come back quickly.
            Backoff::new(Duration::from_millis(500), Duration::from_secs(10)),
        );
        let client = OpenClient(client);
        if let Some(state) = app.try_state::<EventWatch>() {
            state.set_client(Some(client.0.clone()));
        }
        let step = loop {
            let Some(update) = updates.recv().await else {
                break Step::Stop;
            };
            match policy.on_update(&update) {
                Step::Continue => {},
                step => break step,
            }
            match update {
                ClientUpdate::Event(frame) => {
                    if let Some(alert) = chat_alerts::classify(&frame) {
                        alert_user(app, &client.0, alert).await;
                    }
                },
                ClientUpdate::Disconnected {
                    reason, retry_in, ..
                } => tracing::debug!(%reason, ?retry_in, "event connection lost"),
                _ => {},
            }
        };
        drop(client);
        match step {
            Step::Remint => key = source.mint().await?,
            Step::Continue | Step::Stop => return Ok(()),
        }
    }
}

async fn alert_user(app: &AppHandle, client: &ManagedClient, alert: Alert) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let in_front = !chat_alerts::should_notify(
        window.is_visible().unwrap_or(false),
        window.is_minimized().unwrap_or(false),
        window.is_focused().unwrap_or(false),
    );
    if in_front {
        return;
    }
    let title = match &alert {
        Alert::ReplyFinished { session_key, .. } => session_title(client, session_key).await,
        Alert::ApprovalRequested { .. } => None,
    };
    show(app, chat_alerts::notice(alert, title.as_deref()));
}

/// The session's label or preview, when the daemon answers quickly.
async fn session_title(client: &ManagedClient, key: &str) -> Option<String> {
    let sessions = tokio::time::timeout(TITLE_LOOKUP_TIMEOUT, client.sessions_list())
        .await
        .ok()?
        .ok()?;
    sessions
        .into_iter()
        .find(|session| session.key == key)
        .map(|session| session.title().to_owned())
        .filter(|title| title != key)
}

fn show(app: &AppHandle, notice: Notice) {
    let Some(state) = app.try_state::<EventWatch>() else {
        return;
    };
    let id = lock(&state.targets).insert(Target {
        session_key: notice.session_key,
        approve: notice.approve.clone(),
    });
    let mut builder = app
        .notification()
        .builder()
        .id(id)
        .title(notice.title)
        .body(notice.body);
    if notice.approve.is_some() {
        builder = builder.action_type_id(APPROVAL_ACTIONS);
    }
    if let Err(error) = builder.show() {
        tracing::warn!(%error, "notification failed");
    }
}

/// Runs on the notification's own thread.
fn on_action(app: &AppHandle, performed: &ActionPerformed) {
    let target = performed.notification().and_then(|notification| {
        app.try_state::<EventWatch>()
            .and_then(|state| lock(&state.targets).get(notification.id()))
    });
    match performed.action_id() {
        APPROVE => {
            let request = target.and_then(|target| target.approve);
            let client = app
                .try_state::<EventWatch>()
                .and_then(|state| state.client());
            if let (Some(request), Some(client)) = (request, client) {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { approve(&app, &client, &request).await });
            }
        },
        TAP => {
            desktop::show_main_window(app);
            if let Some(key) = target.and_then(|target| target.session_key)
                && let Some(window) = app.get_webview_window(MAIN_WINDOW)
            {
                open_session(&window, &key);
            }
        },
        _ => {},
    }
}

/// Resolve through the same RPC as the web UI's approval card, so the
/// daemon applies the same checks.
async fn approve(app: &AppHandle, client: &ManagedClient, request: &str) {
    if let Err(error) = client
        .resolve_approval(request, ApprovalDecision::Approved)
        .await
    {
        tracing::warn!(%error, "approval from a notification failed");
        desktop::notify(
            app,
            "Not approved",
            "The command could not be approved from here. Open Antre to answer it.",
        );
    }
}

/// Switch the web UI to a session without reloading the page: its router
/// mounts `location.pathname` on `popstate`.
fn open_session(window: &WebviewWindow, key: &str) {
    let on_daemon = window
        .url()
        .is_ok_and(|url| matches!(url.scheme(), "http" | "https"));
    let Some(path) = chat_alerts::session_path(key).filter(|_| on_daemon) else {
        return;
    };
    let Ok(path) = serde_json::to_string(&path) else {
        return;
    };
    let script = format!(
        "history.pushState(null, '', {path}); dispatchEvent(new PopStateEvent('popstate'));"
    );
    if let Err(error) = window.eval(script) {
        tracing::warn!(%error, "could not open the session");
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use antre_client::FailureKind;

    use super::*;

    fn auth_failed() -> ClientUpdate {
        ClientUpdate::AuthFailed {
            reason: "invalid API key".into(),
        }
    }

    fn connected() -> ClientUpdate {
        use antre_client::protocol::{Extensions, Features, HelloOk, Policy, ServerInfo};
        ClientUpdate::Connected {
            hello: Box::new(HelloOk {
                r#type: "hello-ok".into(),
                protocol: 4,
                server: ServerInfo {
                    version: "test".into(),
                    commit: None,
                    host: None,
                    conn_id: "conn-1".into(),
                },
                features: Features {
                    methods: Vec::new(),
                    events: Vec::new(),
                },
                snapshot: serde_json::json!({}),
                canvas_host_url: None,
                auth: None,
                policy: Policy::default(),
                extensions: Extensions::new(),
            }),
        }
    }

    #[test]
    fn a_minted_key_is_replaced_once_then_gives_up() {
        let mut policy = KeyPolicy::new(true);
        assert_eq!(policy.on_update(&auth_failed()), Step::Remint);
        assert_eq!(policy.on_update(&auth_failed()), Step::Stop);
    }

    #[test]
    fn a_working_key_earns_another_remint() {
        let mut policy = KeyPolicy::new(true);
        assert_eq!(policy.on_update(&auth_failed()), Step::Remint);
        assert_eq!(policy.on_update(&connected()), Step::Continue);
        assert_eq!(policy.on_update(&auth_failed()), Step::Remint);
    }

    #[test]
    fn a_fixed_key_is_never_reminted() {
        let mut policy = KeyPolicy::new(false);
        assert_eq!(policy.on_update(&auth_failed()), Step::Stop);
    }

    #[test]
    fn disconnects_leave_reconnecting_to_the_client() {
        let mut policy = KeyPolicy::new(true);
        let dropped = ClientUpdate::Disconnected {
            reason: "connection reset".into(),
            kind: FailureKind::Closed,
            retry_in: Duration::from_millis(500),
        };
        assert_eq!(policy.on_update(&dropped), Step::Continue);
        assert_eq!(
            policy.on_update(&ClientUpdate::Connecting { attempt: 3 }),
            Step::Continue
        );
        assert_eq!(policy.on_update(&ClientUpdate::Lagged(4)), Step::Continue);
    }

    #[test]
    fn targets_are_remembered_up_to_a_limit() {
        let mut targets = Targets::default();
        let target = |n: usize| Target {
            session_key: Some(format!("session:{n}")),
            approve: None,
        };
        let first = targets.insert(target(0));
        assert_eq!(first, 1);
        assert_eq!(targets.get(first), Some(target(0)));
        assert_eq!(targets.get(0), None);
        for n in 1..=REMEMBERED {
            targets.insert(target(n));
        }
        assert_eq!(targets.get(first), None);
        assert_eq!(targets.entries.len(), REMEMBERED);
    }

    #[test]
    fn ids_wrap_without_reaching_zero() {
        let mut targets = Targets {
            last_id: i32::MAX,
            ..Targets::default()
        };
        assert_eq!(
            targets.insert(Target {
                session_key: None,
                approve: None
            }),
            1
        );
    }
}
