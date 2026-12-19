//! Terminals bound to a chat session (the Terminal pane). Each tab is a PTY
//! that outlives the WebSocket, so closing the pane or reloading the page
//! keeps the shell; its recent output lives in the gateway's terminal log,
//! where the agent's `terminal_read` tool reads it.

use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::{Arc, LazyLock, Mutex},
};

use {
    antre_gateway::side_panes::{terminal_log::TerminalLogs, workspace::TerminalTarget},
    portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system},
    serde::Serialize,
    tokio::sync::broadcast,
};

use super::{
    tmux::host_terminal_apply_env,
    types::{HOST_TERMINAL_DEFAULT_COLS, HOST_TERMINAL_DEFAULT_ROWS, host_terminal_working_dir},
};

/// Tabs one session may keep open.
pub(crate) const MAX_TABS_PER_SESSION: usize = 8;
const OUTPUT_CHANNEL_CAPACITY: usize = 256;

/// What a pane receives from a tab.
#[derive(Debug, Clone)]
pub(crate) enum TabEvent {
    Output(Vec<u8>),
    Exited,
}

struct PtyHandles {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

pub(crate) struct SessionTab {
    pub info: TabInfo,
    pty: Mutex<PtyHandles>,
    events: broadcast::Sender<TabEvent>,
}

impl SessionTab {
    pub fn subscribe(&self) -> broadcast::Receiver<TabEvent> {
        self.events.subscribe()
    }

    pub fn write(&self, data: &str) -> std::io::Result<()> {
        let mut pty = self.pty.lock().unwrap_or_else(|e| e.into_inner());
        pty.writer.write_all(data.as_bytes())?;
        pty.writer.flush()
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let pty = self.pty.lock().unwrap_or_else(|e| e.into_inner());
        let _ = pty.master.resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        });
    }

    fn kill(&self) {
        let mut pty = self.pty.lock().unwrap_or_else(|e| e.into_inner());
        let _ = pty.child.kill();
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct TabInfo {
    pub id: String,
    pub title: String,
    /// The folder the shell was started in, which stays when the session gets
    /// another project.
    pub cwd: Option<String>,
    /// Whether the shell runs in the session's container.
    pub sandbox: bool,
}

impl TabInfo {
    fn new(target: &TerminalTarget, index: usize) -> Self {
        let cwd = match target {
            TerminalTarget::Host { cwd } => cwd
                .clone()
                .or_else(host_terminal_working_dir)
                .map(|dir| dir.display().to_string()),
            TerminalTarget::Container { workdir, .. } => Some(workdir.clone()),
            TerminalTarget::Unavailable { .. } => None,
        };
        Self {
            id: uuid::Uuid::new_v4().simple().to_string()[..12].to_string(),
            title: default_title(target, index),
            cwd,
            sandbox: matches!(target, TerminalTarget::Container { .. }),
        }
    }
}

#[derive(Default)]
pub(crate) struct SessionTerminals {
    tabs: Mutex<HashMap<String, Vec<Arc<SessionTab>>>>,
}

pub(crate) static SESSION_TERMINALS: LazyLock<SessionTerminals> =
    LazyLock::new(SessionTerminals::default);

fn command_for(target: &TerminalTarget) -> Option<CommandBuilder> {
    match target {
        TerminalTarget::Host { cwd } => {
            let mut cmd = if cfg!(windows) {
                CommandBuilder::new(std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into()))
            } else {
                let shell = std::env::var("SHELL")
                    .ok()
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or_else(|| "/bin/sh".to_string());
                let mut cmd = CommandBuilder::new(shell);
                cmd.arg("-l");
                cmd
            };
            host_terminal_apply_env(&mut cmd);
            if let Some(dir) = cwd.clone().or_else(host_terminal_working_dir) {
                cmd.cwd(dir);
            }
            Some(cmd)
        },
        TerminalTarget::Container { cli, name, workdir } => {
            let mut cmd = CommandBuilder::new(*cli);
            cmd.args(["exec", "-it", "-w", workdir, name, "sh", "-lc"]);
            cmd.arg("command -v bash >/dev/null && exec bash -l || exec sh -l");
            host_terminal_apply_env(&mut cmd);
            Some(cmd)
        },
        TerminalTarget::Unavailable { .. } => None,
    }
}

/// The tab title shown in the pane: the folder name, or the container.
fn default_title(target: &TerminalTarget, index: usize) -> String {
    let base = match target {
        TerminalTarget::Host { cwd: Some(dir) } => Path::new(dir)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "shell".into()),
        TerminalTarget::Container { .. } => "sandbox".into(),
        _ => "shell".into(),
    };
    if index == 0 {
        base
    } else {
        format!("{base} {}", index + 1)
    }
}

fn spawn_reader(
    mut reader: Box<dyn Read + Send>,
    session: String,
    tab: String,
    logs: Arc<TerminalLogs>,
    events: broadcast::Sender<TabEvent>,
) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name("antre-session-terminal".into())
        .spawn(move || {
            let mut buf = vec![0_u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        logs.append(&session, &tab, &buf[..n]);
                        let _ = events.send(TabEvent::Output(buf[..n].to_vec()));
                    },
                    Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {},
                    Err(_) => break,
                }
            }
            let _ = events.send(TabEvent::Exited);
            SESSION_TERMINALS.forget(&session, &tab);
        })
        .map(|_| ())
}

impl SessionTerminals {
    pub fn list(&self, session: &str) -> Vec<TabInfo> {
        let tabs = self.tabs.lock().unwrap_or_else(|e| e.into_inner());
        tabs.get(session)
            .map(|tabs| tabs.iter().map(|tab| tab.info.clone()).collect())
            .unwrap_or_default()
    }

    pub fn get(&self, session: &str, tab: &str) -> Option<Arc<SessionTab>> {
        let tabs = self.tabs.lock().unwrap_or_else(|e| e.into_inner());
        tabs.get(session)?
            .iter()
            .find(|entry| entry.info.id == tab)
            .cloned()
    }

    pub fn open(
        &self,
        session: &str,
        target: &TerminalTarget,
        logs: &Arc<TerminalLogs>,
    ) -> Result<TabInfo, String> {
        let open_count = self.list(session).len();
        if open_count >= MAX_TABS_PER_SESSION {
            return Err(format!(
                "at most {MAX_TABS_PER_SESSION} terminals per session"
            ));
        }
        let cmd = command_for(target).ok_or_else(|| match target {
            TerminalTarget::Unavailable { reason } => reason.clone(),
            _ => "no shell for this session".to_string(),
        })?;
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: HOST_TERMINAL_DEFAULT_ROWS,
                cols: HOST_TERMINAL_DEFAULT_COLS,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("failed to allocate a terminal: {error}"))?;
        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|error| format!("failed to start the shell: {error}"))?;
        drop(pair.slave);
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| format!("failed to open the terminal: {error}"))?;
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| format!("failed to open the terminal: {error}"))?;

        let info = TabInfo::new(target, open_count);
        let (events, _) = broadcast::channel(OUTPUT_CHANNEL_CAPACITY);
        logs.open(session, &info.id, &info.title);
        let tab = Arc::new(SessionTab {
            info: info.clone(),
            pty: Mutex::new(PtyHandles {
                master: pair.master,
                writer,
                child,
            }),
            events: events.clone(),
        });
        self.tabs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(session.to_string())
            .or_default()
            .push(Arc::clone(&tab));
        if let Err(error) = spawn_reader(
            reader,
            session.into(),
            info.id.clone(),
            Arc::clone(logs),
            events,
        ) {
            self.close(session, &info.id, logs);
            return Err(format!("failed to read the terminal: {error}"));
        }
        Ok(info)
    }

    /// Kill a tab's shell and drop its output.
    pub fn close(&self, session: &str, tab: &str, logs: &TerminalLogs) -> bool {
        let removed = self.take(session, tab);
        if let Some(tab) = &removed {
            tab.kill();
        }
        logs.close(session, tab);
        removed.is_some()
    }

    /// Forget a tab whose shell exited; its output stays readable.
    fn forget(&self, session: &str, tab: &str) {
        self.take(session, tab);
    }

    fn take(&self, session: &str, tab: &str) -> Option<Arc<SessionTab>> {
        let mut tabs = self.tabs.lock().unwrap_or_else(|e| e.into_inner());
        let list = tabs.get_mut(session)?;
        let index = list.iter().position(|entry| entry.info.id == tab)?;
        let removed = list.remove(index);
        if list.is_empty() {
            tabs.remove(session);
        }
        Some(removed)
    }
}

#[cfg(all(test, unix))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn titles_name_the_folder_or_the_sandbox() {
        let host = TerminalTarget::Host {
            cwd: Some("/work/my-app".into()),
        };
        assert_eq!(default_title(&host, 0), "my-app");
        assert_eq!(default_title(&host, 1), "my-app 2");
        let container = TerminalTarget::Container {
            cli: "docker",
            name: "c".into(),
            workdir: "/w".into(),
        };
        assert_eq!(default_title(&container, 0), "sandbox");
    }

    #[test]
    fn a_tab_says_where_its_shell_was_started() {
        let host = TabInfo::new(
            &TerminalTarget::Host {
                cwd: Some("/work/sandbox".into()),
            },
            0,
        );
        assert_eq!(
            (host.title.as_str(), host.cwd.as_deref(), host.sandbox),
            ("sandbox", Some("/work/sandbox"), false)
        );
        let container = TabInfo::new(
            &TerminalTarget::Container {
                cli: "docker",
                name: "c".into(),
                workdir: "/w".into(),
            },
            1,
        );
        assert_eq!(
            (
                container.title.as_str(),
                container.cwd.as_deref(),
                container.sandbox
            ),
            ("sandbox 2", Some("/w"), true)
        );
    }

    #[test]
    fn unavailable_sandboxes_get_no_shell() {
        let target = TerminalTarget::Unavailable {
            reason: "no shell".into(),
        };
        assert!(command_for(&target).is_none());
        let terminals = SessionTerminals::default();
        let logs = Arc::new(TerminalLogs::default());
        assert_eq!(terminals.open("s", &target, &logs).unwrap_err(), "no shell");
    }

    #[tokio::test]
    async fn a_tab_runs_in_the_workspace_and_logs_its_output() {
        let dir = tempfile::tempdir().unwrap();
        let terminals = SessionTerminals::default();
        let logs = Arc::new(TerminalLogs::default());
        let target = TerminalTarget::Host {
            cwd: Some(dir.path().to_path_buf()),
        };
        let tab = terminals.open("s", &target, &logs).unwrap();
        let handle = terminals.get("s", &tab.id).unwrap();
        let mut events = handle.subscribe();
        handle.write("pwd; echo marker-$((40+2))\n").unwrap();

        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut seen = String::new();
        while !seen.contains("marker-42") {
            let event = tokio::time::timeout_at(deadline, events.recv())
                .await
                .expect("terminal output")
                .unwrap();
            if let TabEvent::Output(bytes) = event {
                seen.push_str(&String::from_utf8_lossy(&bytes));
            }
        }
        let canonical = dir.path().canonicalize().unwrap();
        let tail = logs.tail("s", None, 50);
        let text = &tail[0].text;
        assert!(
            text.contains(canonical.to_str().unwrap())
                || text.contains(dir.path().to_str().unwrap()),
            "{text}"
        );
        assert!(terminals.close("s", &tab.id, &logs));
        assert!(terminals.list("s").is_empty());
        assert!(logs.tail("s", None, 10).is_empty());
    }
}
