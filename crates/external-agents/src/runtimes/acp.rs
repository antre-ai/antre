use std::{
    collections::HashMap,
    path::PathBuf,
    pin::Pin,
    process::Stdio,
    sync::{Arc, Mutex},
    thread::JoinHandle,
    time::Duration,
};

use {
    agent_client_protocol::{self as acp, Agent as _},
    async_trait::async_trait,
    futures::Stream,
    serde_json::Value,
    tokio::{
        io::{AsyncBufReadExt, BufReader},
        process::{Child, ChildStderr, Command},
        sync::{mpsc, oneshot},
    },
    tokio_stream::wrappers::UnboundedReceiverStream,
    tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt},
};

mod mapping;

use mapping::{ToolTrack, block_text, plan_entries, push_replayed_chunk};

use crate::{
    runtimes::env::inject_managed_files_dir,
    transport::{ExternalAgentSession, ExternalAgentTransport},
    types::{
        AcpPermissionHandler, AcpPermissionOption, AcpPermissionOptionKind, AcpPermissionRequest,
        AgentTransportKind, ContextSnapshot, ContextTurn, ExternalAgentEvent, ExternalAgentSpec,
        ExternalAgentStatus, ExternalSessionSummary,
    },
};

const MAX_ACP_FRAME_BYTES: usize = 16 * 1024 * 1024;
const MAX_INFLIGHT_ACP_MESSAGES: usize = 256;
/// Bounds how many pages of a session list are read; agents with years of
/// history would otherwise make the import dialog wait.
const MAX_SESSION_LIST_PAGES: usize = 5;

/// Transport for ACP (Agent Client Protocol) agents over JSON-RPC stdio.
pub struct AcpTransport {
    kind: AgentTransportKind,
    name: String,
    binary: String,
    default_args: Vec<String>,
    permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
}

impl AcpTransport {
    #[must_use]
    pub fn new(binary: String) -> Self {
        Self::for_kind(AgentTransportKind::Acp, "ACP", binary)
    }

    #[must_use]
    pub fn for_kind(kind: AgentTransportKind, name: impl Into<String>, binary: String) -> Self {
        Self {
            kind,
            name: name.into(),
            binary,
            default_args: Vec::new(),
            permission_handler: None,
        }
    }

    #[must_use]
    pub fn with_default_args(mut self, args: Vec<String>) -> Self {
        self.default_args = args;
        self
    }

    #[must_use]
    pub fn with_permission_handler(
        mut self,
        permission_handler: Arc<dyn AcpPermissionHandler>,
    ) -> Self {
        self.permission_handler = Some(permission_handler);
        self
    }

    fn spec_with_default_args(&self, spec: &ExternalAgentSpec) -> ExternalAgentSpec {
        let mut spec = spec.clone();
        if !spec.args_configured {
            spec.args.clone_from(&self.default_args);
        }
        spec
    }
}

#[async_trait]
impl ExternalAgentTransport for AcpTransport {
    fn name(&self) -> &str {
        &self.name
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip(self)))]
    async fn is_available(&self) -> bool {
        which::which(&self.binary).is_ok()
    }

    fn supported_kinds(&self) -> &[AgentTransportKind] {
        std::slice::from_ref(&self.kind)
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip(self, spec)))]
    async fn list_sessions(
        &self,
        spec: &ExternalAgentSpec,
    ) -> anyhow::Result<Vec<ExternalSessionSummary>> {
        let binary = spec.binary.clone().unwrap_or_else(|| self.binary.clone());
        let spec = self.spec_with_default_args(spec);
        run_on_local_thread(move || list_agent_sessions(binary, spec)).await
    }

    #[cfg_attr(feature = "tracing", tracing::instrument(skip(self, spec)))]
    async fn start_session(
        &self,
        spec: &ExternalAgentSpec,
    ) -> anyhow::Result<Box<dyn ExternalAgentSession>> {
        let binary = spec.binary.clone().unwrap_or_else(|| self.binary.clone());
        let spec = self.spec_with_default_args(spec);
        Ok(Box::new(
            AcpSession::start(binary, spec, self.permission_handler.clone()).await?,
        ))
    }
}

struct AcpSession {
    command_tx: mpsc::UnboundedSender<SessionCommand>,
    worker: Mutex<Option<JoinHandle<()>>>,
    session_id: String,
    status: Arc<Mutex<ExternalAgentStatus>>,
    replayed: Vec<ContextTurn>,
}

struct StartedSession {
    session_id: String,
    replayed: Vec<ContextTurn>,
}

enum SessionCommand {
    RunTurn {
        prompt: String,
        event_tx: mpsc::UnboundedSender<ExternalAgentEvent>,
    },
    Stop {
        response_tx: oneshot::Sender<anyhow::Result<()>>,
    },
}

#[derive(Default)]
struct AcpClientState {
    session_id: Option<String>,
    /// Receives events while a turn runs; `None` between turns.
    turn_tx: Option<mpsc::UnboundedSender<ExternalAgentEvent>>,
    /// Collects the history an agent replays while loading a session.
    replay: Option<Vec<ContextTurn>>,
    tools: HashMap<String, ToolTrack>,
    terminals: HashMap<String, AcpTerminalState>,
    next_terminal_id: u64,
}

#[derive(Default)]
struct AcpTerminalState {
    output: String,
    truncated: bool,
    exit_status: Option<acp::TerminalExitStatus>,
}

#[derive(Clone)]
struct AcpClient {
    state: Arc<Mutex<AcpClientState>>,
    antre_session_key: Option<String>,
    permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
}

impl AcpClient {
    fn new(
        state: Arc<Mutex<AcpClientState>>,
        antre_session_key: Option<String>,
        permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
    ) -> Self {
        Self {
            state,
            antre_session_key,
            permission_handler,
        }
    }

    fn set_session_id(&self, session_id: String) {
        if let Ok(mut state) = self.state.lock() {
            state.session_id = Some(session_id);
        }
    }

    fn begin_turn(&self, event_tx: mpsc::UnboundedSender<ExternalAgentEvent>) {
        if let Ok(mut state) = self.state.lock() {
            state.turn_tx = Some(event_tx);
            state.tools.clear();
        }
    }

    fn end_turn(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.turn_tx = None;
            state.tools.clear();
        }
    }

    fn push_event(&self, event: ExternalAgentEvent) {
        if let Ok(state) = self.state.lock()
            && let Some(turn_tx) = &state.turn_tx
        {
            let _ = turn_tx.send(event);
        }
    }

    fn begin_replay(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.replay = Some(Vec::new());
        }
    }

    fn take_replay(&self) -> Vec<ContextTurn> {
        self.state
            .lock()
            .ok()
            .and_then(|mut state| state.replay.take())
            .unwrap_or_default()
    }

    /// Records a replayed chunk; false when no replay is in progress.
    fn record_replay(&self, update: &acp::SessionUpdate) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        let Some(turns) = state.replay.as_mut() else {
            return false;
        };
        match update {
            acp::SessionUpdate::UserMessageChunk(chunk) => {
                push_replayed_chunk(
                    turns,
                    "user",
                    &block_text(&chunk.content).unwrap_or_default(),
                );
            },
            acp::SessionUpdate::AgentMessageChunk(chunk) => {
                push_replayed_chunk(
                    turns,
                    "assistant",
                    &block_text(&chunk.content).unwrap_or_default(),
                );
            },
            _ => {},
        }
        true
    }

    fn terminal_text(&self, terminal_id: &str) -> Option<String> {
        self.state
            .lock()
            .ok()
            .and_then(|state| state.terminals.get(terminal_id).map(|t| t.output.clone()))
    }

    fn track_tool_call(&self, call: &acp::ToolCall) {
        let track = ToolTrack::from_call(call);
        let (name, arguments) = track.antre_call();
        let finished = matches!(
            call.status,
            acp::ToolCallStatus::Completed | acp::ToolCallStatus::Failed
        );
        if let Ok(mut state) = self.state.lock() {
            state
                .tools
                .insert(call.tool_call_id.to_string(), track.clone());
        }
        self.push_event(ExternalAgentEvent::ToolCallStart {
            id: call.tool_call_id.to_string(),
            name,
            arguments,
        });
        if finished {
            self.finish_tool_call(
                &call.tool_call_id.to_string(),
                track,
                call.status == acp::ToolCallStatus::Completed,
            );
        }
    }

    fn update_tool_call(&self, update: &acp::ToolCallUpdate) {
        let id = update.tool_call_id.to_string();
        let track = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            let track = state.tools.entry(id.clone()).or_default();
            track.apply(&update.fields);
            track.clone()
        };
        match update.fields.status {
            Some(acp::ToolCallStatus::Completed) => self.finish_tool_call(&id, track, true),
            Some(acp::ToolCallStatus::Failed) => self.finish_tool_call(&id, track, false),
            _ => {},
        }
    }

    fn finish_tool_call(&self, id: &str, track: ToolTrack, success: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.tools.remove(id);
        }
        let (name, arguments) = track.antre_call();
        let result = track.antre_result(&|terminal_id| self.terminal_text(terminal_id));
        self.push_event(ExternalAgentEvent::ToolCallEnd {
            id: id.to_string(),
            name,
            success,
            arguments: Some(arguments),
            result: Some(result),
        });
    }

    /// What the user approves: the tracked call with this request's fields.
    fn permission_description(&self, update: &acp::ToolCallUpdate) -> String {
        let mut track = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.tools.get(&update.tool_call_id.to_string()).cloned())
            .unwrap_or_default();
        track.apply(&update.fields);
        if track.title.is_empty() {
            track.title = format!("tool {}", update.tool_call_id);
        }
        track.approval_description()
    }

    fn validate_session_id(&self, session_id: &acp::SessionId) -> acp::Result<()> {
        let expected = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.session_id.clone());
        match expected {
            Some(expected) if expected == session_id.to_string() => Ok(()),
            Some(expected) => Err(acp::Error::invalid_params().data(format!(
                "unknown session_id {}, expected {expected}",
                session_id
            ))),
            None => Err(acp::Error::internal_error().data("ACP session not initialized")),
        }
    }

    fn next_terminal_id(&self) -> acp::Result<String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?;
        state.next_terminal_id = state.next_terminal_id.saturating_add(1);
        Ok(format!("terminal-{}", state.next_terminal_id))
    }
}

#[async_trait(?Send)]
impl acp::Client for AcpClient {
    async fn request_permission(
        &self,
        args: acp::RequestPermissionRequest,
    ) -> acp::Result<acp::RequestPermissionResponse> {
        if let Some(handler) = &self.permission_handler {
            let request = AcpPermissionRequest {
                antre_session_key: self.antre_session_key.clone(),
                acp_session_id: args.session_id.to_string(),
                tool_call: self.permission_description(&args.tool_call),
                options: args
                    .options
                    .iter()
                    .map(|option| AcpPermissionOption {
                        id: option.option_id.to_string(),
                        name: option.name.clone(),
                        kind: permission_option_kind(option.kind),
                    })
                    .collect(),
            };
            let selected = handler.select_option(request).await.map_err(|error| {
                acp::Error::internal_error().data(format!("ACP permission bridge failed: {error}"))
            })?;
            return Ok(acp::RequestPermissionResponse::new(match selected {
                Some(option_id) => acp::RequestPermissionOutcome::Selected(
                    acp::SelectedPermissionOutcome::new(option_id),
                ),
                None => acp::RequestPermissionOutcome::Cancelled,
            }));
        }

        let selected = args
            .options
            .iter()
            .find(|option| matches!(option.kind, acp::PermissionOptionKind::AllowOnce))
            .or_else(|| args.options.first());
        let Some(option) = selected else {
            return Ok(acp::RequestPermissionResponse::new(
                acp::RequestPermissionOutcome::Cancelled,
            ));
        };
        Ok(acp::RequestPermissionResponse::new(
            acp::RequestPermissionOutcome::Selected(acp::SelectedPermissionOutcome::new(
                option.option_id.clone(),
            )),
        ))
    }

    async fn write_text_file(
        &self,
        args: acp::WriteTextFileRequest,
    ) -> acp::Result<acp::WriteTextFileResponse> {
        tokio::fs::write(&args.path, args.content)
            .await
            .map_err(acp_error_from_io)?;
        Ok(acp::WriteTextFileResponse::new())
    }

    async fn read_text_file(
        &self,
        args: acp::ReadTextFileRequest,
    ) -> acp::Result<acp::ReadTextFileResponse> {
        let content = tokio::fs::read_to_string(&args.path)
            .await
            .map_err(acp_error_from_io)?;
        Ok(acp::ReadTextFileResponse::new(slice_lines(
            &content, args.line, args.limit,
        )))
    }

    async fn create_terminal(
        &self,
        args: acp::CreateTerminalRequest,
    ) -> acp::Result<acp::CreateTerminalResponse> {
        self.validate_session_id(&args.session_id)?;
        let terminal_id = self.next_terminal_id()?;
        let output_byte_limit = args.output_byte_limit.unwrap_or(128 * 1024) as usize;
        let mut command = Command::new(&args.command);
        command.args(&args.args);
        if let Some(cwd) = &args.cwd {
            command.current_dir(cwd);
        }
        command.envs(args.env.iter().map(|env| (&env.name, &env.value)));
        inject_managed_files_dir(&mut command);
        command.stdin(Stdio::null());
        command.stdout(Stdio::piped());
        command.stderr(Stdio::piped());
        command.kill_on_drop(true);

        let result = tokio::time::timeout(Duration::from_secs(300), command.output()).await;
        let terminal_state = match result {
            Ok(Ok(output)) => {
                let mut text = String::from_utf8_lossy(&output.stdout).to_string();
                text.push_str(&String::from_utf8_lossy(&output.stderr));
                let truncated = text.len() > output_byte_limit;
                if truncated {
                    let keep_from = text.floor_char_boundary(text.len() - output_byte_limit);
                    text = text[keep_from..].to_string();
                }
                AcpTerminalState {
                    output: text,
                    truncated,
                    exit_status: Some(
                        acp::TerminalExitStatus::new().exit_code(
                            output
                                .status
                                .code()
                                .and_then(|code| u32::try_from(code).ok()),
                        ),
                    ),
                }
            },
            Ok(Err(error)) => AcpTerminalState {
                output: format!("failed to run terminal command: {error}"),
                truncated: false,
                exit_status: Some(acp::TerminalExitStatus::new().exit_code(1)),
            },
            Err(_) => AcpTerminalState {
                output: "terminal command timed out".to_string(),
                truncated: false,
                exit_status: Some(acp::TerminalExitStatus::new().exit_code(124)),
            },
        };
        self.state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?
            .terminals
            .insert(terminal_id.clone(), terminal_state);
        Ok(acp::CreateTerminalResponse::new(terminal_id))
    }

    async fn terminal_output(
        &self,
        args: acp::TerminalOutputRequest,
    ) -> acp::Result<acp::TerminalOutputResponse> {
        self.validate_session_id(&args.session_id)?;
        let state = self
            .state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?;
        let terminal = state
            .terminals
            .get(&args.terminal_id.to_string())
            .ok_or_else(|| acp::Error::invalid_params().data("unknown ACP terminal id"))?;
        Ok(
            acp::TerminalOutputResponse::new(terminal.output.clone(), terminal.truncated)
                .exit_status(terminal.exit_status.clone()),
        )
    }

    async fn release_terminal(
        &self,
        args: acp::ReleaseTerminalRequest,
    ) -> acp::Result<acp::ReleaseTerminalResponse> {
        self.validate_session_id(&args.session_id)?;
        self.state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?
            .terminals
            .remove(&args.terminal_id.to_string());
        Ok(acp::ReleaseTerminalResponse::new())
    }

    async fn wait_for_terminal_exit(
        &self,
        args: acp::WaitForTerminalExitRequest,
    ) -> acp::Result<acp::WaitForTerminalExitResponse> {
        self.validate_session_id(&args.session_id)?;
        let state = self
            .state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?;
        let terminal = state
            .terminals
            .get(&args.terminal_id.to_string())
            .ok_or_else(|| acp::Error::invalid_params().data("unknown ACP terminal id"))?;
        Ok(acp::WaitForTerminalExitResponse::new(
            terminal.exit_status.clone().unwrap_or_default(),
        ))
    }

    async fn kill_terminal(
        &self,
        args: acp::KillTerminalRequest,
    ) -> acp::Result<acp::KillTerminalResponse> {
        self.validate_session_id(&args.session_id)?;
        if let Some(terminal) = self
            .state
            .lock()
            .map_err(|_| acp::Error::internal_error().data("ACP client state lock poisoned"))?
            .terminals
            .get_mut(&args.terminal_id.to_string())
        {
            terminal.exit_status = Some(acp::TerminalExitStatus::new().exit_code(130));
        }
        Ok(acp::KillTerminalResponse::new())
    }

    async fn session_notification(&self, args: acp::SessionNotification) -> acp::Result<()> {
        if self.record_replay(&args.update) {
            return Ok(());
        }
        match &args.update {
            acp::SessionUpdate::AgentMessageChunk(chunk) => {
                self.push_event(ExternalAgentEvent::TextDelta(content_chunk_summary(chunk)));
            },
            acp::SessionUpdate::AgentThoughtChunk(chunk) => {
                self.push_event(ExternalAgentEvent::ThinkingDelta(content_chunk_summary(
                    chunk,
                )));
            },
            acp::SessionUpdate::ToolCall(tool_call) => self.track_tool_call(tool_call),
            acp::SessionUpdate::ToolCallUpdate(update) => self.update_tool_call(update),
            acp::SessionUpdate::Plan(plan) => {
                self.push_event(ExternalAgentEvent::Plan(plan_entries(plan)));
            },
            #[cfg_attr(not(feature = "tracing"), allow(unused_variables))]
            other => {
                #[cfg(feature = "tracing")]
                tracing::debug!(update = session_update_kind(other), "ignoring ACP update");
            },
        }
        Ok(())
    }

    async fn ext_method(&self, _args: acp::ExtRequest) -> acp::Result<acp::ExtResponse> {
        Err(acp::Error::method_not_found())
    }

    async fn ext_notification(&self, _args: acp::ExtNotification) -> acp::Result<()> {
        Ok(())
    }
}

impl AcpSession {
    async fn start(
        binary: String,
        spec: ExternalAgentSpec,
        permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
    ) -> anyhow::Result<Self> {
        let (command_tx, command_rx) = mpsc::unbounded_channel();
        let (startup_tx, startup_rx) = oneshot::channel();
        let status = Arc::new(Mutex::new(ExternalAgentStatus::Starting));
        let thread_status = Arc::clone(&status);
        let worker = std::thread::Builder::new()
            .name("antre-acp-session".to_string())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(runtime) => runtime,
                    Err(error) => {
                        let _ = startup_tx.send(Err(anyhow::anyhow!(error)));
                        return;
                    },
                };
                let local_set = tokio::task::LocalSet::new();
                runtime.block_on(local_set.run_until(run_acp_controller(
                    binary,
                    spec,
                    permission_handler,
                    command_rx,
                    startup_tx,
                    thread_status,
                )));
            })?;

        let started = startup_rx
            .await
            .map_err(|_| anyhow::anyhow!("ACP worker failed during startup"))??;
        Ok(Self {
            command_tx,
            worker: Mutex::new(Some(worker)),
            session_id: started.session_id,
            status,
            replayed: started.replayed,
        })
    }
}

#[async_trait]
impl ExternalAgentSession for AcpSession {
    fn external_session_id(&self) -> Option<&str> {
        Some(&self.session_id)
    }

    async fn send_prompt(
        &mut self,
        prompt: &str,
        _context: Option<&ContextSnapshot>,
    ) -> anyhow::Result<Pin<Box<dyn Stream<Item = ExternalAgentEvent> + Send>>> {
        set_status(&self.status, ExternalAgentStatus::Running);
        let (event_tx, event_rx) = mpsc::unbounded_channel();
        self.command_tx
            .send(SessionCommand::RunTurn {
                prompt: prompt.to_string(),
                event_tx,
            })
            .map_err(|_| anyhow::anyhow!("ACP session controller stopped"))?;
        Ok(Box::pin(UnboundedReceiverStream::new(event_rx)))
    }

    async fn is_alive(&self) -> bool {
        self.status() != ExternalAgentStatus::Stopped
    }

    async fn shutdown(&mut self) -> anyhow::Result<()> {
        set_status(&self.status, ExternalAgentStatus::Stopped);
        let (response_tx, response_rx) = oneshot::channel();
        let _ = self.command_tx.send(SessionCommand::Stop { response_tx });
        let stop_result = response_rx
            .await
            .unwrap_or_else(|_| Err(anyhow::anyhow!("ACP session controller stopped")));
        let worker = self.worker.lock().ok().and_then(|mut worker| worker.take());
        if let Some(worker) = worker {
            tokio::task::spawn_blocking(move || worker.join())
                .await
                .map_err(|error| anyhow::anyhow!(error.to_string()))?
                .map_err(|_| anyhow::anyhow!("ACP worker thread panicked"))?;
        }
        stop_result
    }

    fn status(&self) -> ExternalAgentStatus {
        self.status
            .lock()
            .map(|status| *status)
            .unwrap_or(ExternalAgentStatus::Error)
    }

    fn take_replayed_history(&mut self) -> Vec<ContextTurn> {
        std::mem::take(&mut self.replayed)
    }
}

/// A spawned agent process with an initialized ACP connection.
struct AcpConnection {
    child: Child,
    conn: acp::ClientSideConnection,
    client: Arc<AcpClient>,
    capabilities: acp::AgentCapabilities,
}

async fn connect(
    binary: String,
    spec: &ExternalAgentSpec,
    permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
) -> anyhow::Result<AcpConnection> {
    let mut command = Command::new(binary);
    command.args(&spec.args);
    if let Some(working_dir) = &spec.working_dir {
        command.current_dir(working_dir);
    }
    command.envs(&spec.env);
    inject_managed_files_dir(&mut command);
    command.stdin(Stdio::piped());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    command.kill_on_drop(true);

    let mut child = command.spawn()?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| anyhow::anyhow!("ACP child missing stdin"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("ACP child missing stdout"))?;
    let client_state = Arc::new(Mutex::new(AcpClientState::default()));
    let client = Arc::new(AcpClient::new(
        client_state,
        spec.session_key.clone(),
        permission_handler,
    ));
    if let Some(stderr) = child.stderr.take() {
        tokio::task::spawn_local(forward_stderr(stderr));
    }

    let (conn, io_task) = acp::ClientSideConnection::new_with_limits(
        Arc::clone(&client),
        stdin.compat_write(),
        stdout.compat(),
        acp::ConnectionLimits::bounded(
            MAX_ACP_FRAME_BYTES,
            MAX_ACP_FRAME_BYTES,
            MAX_INFLIGHT_ACP_MESSAGES,
        ),
        |future| {
            tokio::task::spawn_local(future);
        },
    );
    tokio::task::spawn_local(async move {
        let _ = io_task.await;
    });

    let initialize = acp::InitializeRequest::new(acp::ProtocolVersion::V1)
        .client_capabilities(
            acp::ClientCapabilities::new()
                .fs(acp::FileSystemCapabilities::new()
                    .read_text_file(true)
                    .write_text_file(true))
                .terminal(true),
        )
        .client_info(acp::Implementation::new("antre", env!("CARGO_PKG_VERSION")).title("Antre"));
    let initialized = conn
        .initialize(initialize)
        .await
        .map_err(acp_error_to_anyhow)?;
    Ok(AcpConnection {
        child,
        conn,
        client,
        capabilities: initialized.agent_capabilities,
    })
}

fn spec_cwd(spec: &ExternalAgentSpec) -> PathBuf {
    spec.working_dir
        .clone()
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Resumes `spec.external_session_id` when the agent can load sessions,
/// collecting the turns it replays; otherwise starts a new session.
async fn open_session(
    connection: &AcpConnection,
    spec: &ExternalAgentSpec,
) -> anyhow::Result<StartedSession> {
    let cwd = spec_cwd(spec);
    if let Some(previous) = spec.external_session_id.as_deref()
        && connection.capabilities.load_session
    {
        connection.client.set_session_id(previous.to_string());
        connection.client.begin_replay();
        let loaded = connection
            .conn
            .load_session(acp::LoadSessionRequest::new(
                previous.to_string(),
                cwd.clone(),
            ))
            .await;
        let replayed = connection.client.take_replay();
        match loaded {
            Ok(_) => {
                return Ok(StartedSession {
                    session_id: previous.to_string(),
                    replayed,
                });
            },
            #[cfg_attr(not(feature = "tracing"), allow(unused_variables))]
            Err(error) => {
                #[cfg(feature = "tracing")]
                tracing::warn!(%error, session_id = previous, "ACP agent could not load the session, starting a new one");
            },
        }
    }
    let session = connection
        .conn
        .new_session(acp::NewSessionRequest::new(cwd))
        .await
        .map_err(acp_error_to_anyhow)?;
    let session_id = session.session_id.to_string();
    connection.client.set_session_id(session_id.clone());
    Ok(StartedSession {
        session_id,
        replayed: Vec::new(),
    })
}

async fn list_agent_sessions(
    binary: String,
    spec: ExternalAgentSpec,
) -> anyhow::Result<Vec<ExternalSessionSummary>> {
    let mut connection = connect(binary, &spec, None).await?;
    let result = async {
        if connection.capabilities.session_capabilities.list.is_none() {
            anyhow::bail!("this agent does not list its sessions");
        }
        let mut sessions = Vec::new();
        let mut cursor = None;
        for _ in 0..MAX_SESSION_LIST_PAGES {
            let page = connection
                .conn
                .list_sessions(acp::ListSessionsRequest::new().cursor(cursor.take()))
                .await
                .map_err(acp_error_to_anyhow)?;
            sessions.extend(
                page.sessions
                    .into_iter()
                    .map(|info| ExternalSessionSummary {
                        session_id: info.session_id.to_string(),
                        title: info.title,
                        cwd: Some(info.cwd),
                        updated_at: info.updated_at,
                    }),
            );
            match page.next_cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        Ok(sessions)
    }
    .await;
    let _ = connection.child.kill().await;
    let _ = connection.child.wait().await;
    result
}

/// ACP futures are `!Send`, so they run on a current-thread runtime of
/// their own.
async fn run_on_local_thread<T, F, Fut>(make: F) -> anyhow::Result<T>
where
    T: Send + 'static,
    F: FnOnce() -> Fut + Send + 'static,
    Fut: Future<Output = anyhow::Result<T>> + 'static,
{
    let (result_tx, result_rx) = oneshot::channel();
    std::thread::Builder::new()
        .name("antre-acp-call".to_string())
        .spawn(move || {
            let result = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(anyhow::Error::from)
                .and_then(|runtime| {
                    let local_set = tokio::task::LocalSet::new();
                    runtime.block_on(local_set.run_until(make()))
                });
            let _ = result_tx.send(result);
        })?;
    result_rx
        .await
        .map_err(|_| anyhow::anyhow!("ACP worker stopped"))?
}

async fn run_acp_controller(
    binary: String,
    spec: ExternalAgentSpec,
    permission_handler: Option<Arc<dyn AcpPermissionHandler>>,
    mut command_rx: mpsc::UnboundedReceiver<SessionCommand>,
    startup_tx: oneshot::Sender<anyhow::Result<StartedSession>>,
    status: Arc<Mutex<ExternalAgentStatus>>,
) {
    let startup_result = async {
        let connection = connect(binary, &spec, permission_handler).await?;
        let started = open_session(&connection, &spec).await?;
        set_status(&status, ExternalAgentStatus::Idle);
        Ok::<_, anyhow::Error>((connection, started))
    }
    .await;

    let (mut connection, session_id) = match startup_result {
        Ok((connection, started)) => {
            let session_id = started.session_id.clone();
            let _ = startup_tx.send(Ok(started));
            (connection, session_id)
        },
        Err(error) => {
            set_status(&status, ExternalAgentStatus::Error);
            let _ = startup_tx.send(Err(error));
            return;
        },
    };

    while let Some(command) = command_rx.recv().await {
        match command {
            SessionCommand::RunTurn { prompt, event_tx } => {
                connection.client.begin_turn(event_tx);
                let response = connection
                    .conn
                    .prompt(acp::PromptRequest::new(session_id.clone(), vec![
                        acp::ContentBlock::from(prompt),
                    ]))
                    .await;
                let last = match response {
                    Ok(response) => stop_reason_event(response.stop_reason),
                    Err(error) => ExternalAgentEvent::Error(acp_error_to_anyhow(error).to_string()),
                };
                connection.client.push_event(last);
                connection.client.end_turn();
                set_status(&status, ExternalAgentStatus::Idle);
            },
            SessionCommand::Stop { response_tx } => {
                let cancel_result = connection
                    .conn
                    .cancel(acp::CancelNotification::new(session_id.clone()))
                    .await
                    .map_err(acp_error_to_anyhow);
                let _ = connection.child.kill().await;
                let _ = connection.child.wait().await;
                set_status(&status, ExternalAgentStatus::Stopped);
                let _ = response_tx.send(cancel_result);
                return;
            },
        }
    }

    let _ = connection.child.kill().await;
    let _ = connection.child.wait().await;
    set_status(&status, ExternalAgentStatus::Stopped);
}

/// Agents log to stderr; it goes to the debug log, not into the chat.
async fn forward_stderr(stderr: ChildStderr) {
    let mut lines = BufReader::new(stderr).lines();
    #[cfg_attr(not(feature = "tracing"), allow(unused_variables))]
    while let Ok(Some(line)) = lines.next_line().await {
        #[cfg(feature = "tracing")]
        tracing::debug!(target: "antre_external_agents::acp_stderr", "{line}");
    }
}

fn stop_reason_event(stop_reason: acp::StopReason) -> ExternalAgentEvent {
    match stop_reason {
        acp::StopReason::EndTurn => ExternalAgentEvent::Done { usage: None },
        acp::StopReason::Cancelled => ExternalAgentEvent::Error("ACP turn cancelled".to_string()),
        reason => ExternalAgentEvent::Error(format!("ACP turn ended with {reason:?}")),
    }
}

fn content_chunk_summary(chunk: &acp::ContentChunk) -> String {
    content_block_summary(&chunk.content)
}

fn content_block_summary(block: &acp::ContentBlock) -> String {
    match block {
        acp::ContentBlock::Text(content) => content.text.clone(),
        acp::ContentBlock::Image(_) => "<image>".into(),
        acp::ContentBlock::Audio(_) => "<audio>".into(),
        acp::ContentBlock::ResourceLink(resource) => resource.uri.to_string(),
        acp::ContentBlock::Resource(_) => "<resource>".into(),
        _ => "<content>".into(),
    }
}

fn permission_option_kind(kind: acp::PermissionOptionKind) -> AcpPermissionOptionKind {
    match kind {
        acp::PermissionOptionKind::AllowOnce => AcpPermissionOptionKind::AllowOnce,
        acp::PermissionOptionKind::AllowAlways => AcpPermissionOptionKind::AllowAlways,
        acp::PermissionOptionKind::RejectOnce => AcpPermissionOptionKind::RejectOnce,
        acp::PermissionOptionKind::RejectAlways => AcpPermissionOptionKind::RejectAlways,
        _ => AcpPermissionOptionKind::RejectOnce,
    }
}

#[cfg(feature = "tracing")]
fn session_update_kind(update: &acp::SessionUpdate) -> &'static str {
    match update {
        acp::SessionUpdate::UserMessageChunk(_) => "user_message_chunk",
        acp::SessionUpdate::AgentMessageChunk(_) => "agent_message_chunk",
        acp::SessionUpdate::AgentThoughtChunk(_) => "agent_thought_chunk",
        acp::SessionUpdate::ToolCall(_) => "tool_call",
        acp::SessionUpdate::ToolCallUpdate(_) => "tool_call_update",
        acp::SessionUpdate::Plan(_) => "plan",
        acp::SessionUpdate::AvailableCommandsUpdate(_) => "available_commands_update",
        acp::SessionUpdate::CurrentModeUpdate(_) => "current_mode_update",
        acp::SessionUpdate::ConfigOptionUpdate(_) => "config_option_update",
        acp::SessionUpdate::SessionInfoUpdate(_) => "session_info_update",
        _ => "unknown",
    }
}

fn slice_lines(content: &str, line: Option<u32>, limit: Option<u32>) -> String {
    let start = line.unwrap_or(1).saturating_sub(1) as usize;
    let limit = limit.unwrap_or(u32::MAX) as usize;
    content
        .lines()
        .skip(start)
        .take(limit)
        .collect::<Vec<_>>()
        .join("\n")
}

fn acp_error_to_anyhow(error: acp::Error) -> anyhow::Error {
    anyhow::anyhow!(error.to_string())
}

fn acp_error_from_io(error: std::io::Error) -> acp::Error {
    acp::Error::internal_error().data(Value::String(error.to_string()))
}

fn set_status(status: &Mutex<ExternalAgentStatus>, next: ExternalAgentStatus) {
    if let Ok(mut status) = status.lock() {
        *status = next;
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        crate::types::{AcpPermissionHandler, AcpPermissionRequest},
        agent_client_protocol::Client as _,
    };

    struct AllowFirstPermissionHandler;

    #[async_trait]
    impl AcpPermissionHandler for AllowFirstPermissionHandler {
        async fn select_option(
            &self,
            request: AcpPermissionRequest,
        ) -> anyhow::Result<Option<String>> {
            Ok(request.options.first().map(|option| option.id.clone()))
        }
    }

    fn test_client() -> (AcpClient, Arc<Mutex<AcpClientState>>) {
        let state = Arc::new(Mutex::new(AcpClientState::default()));
        let client = AcpClient::new(Arc::clone(&state), Some("main".to_string()), None);
        client.set_session_id("session-1".to_string());
        (client, state)
    }

    #[test]
    fn transport_can_target_named_acp_kind() {
        let transport = AcpTransport::for_kind(
            AgentTransportKind::AcpCopilot,
            "ACP: Copilot",
            "copilot".to_string(),
        );

        assert_eq!(transport.name(), "ACP: Copilot");
        assert_eq!(transport.supported_kinds(), &[
            AgentTransportKind::AcpCopilot
        ]);
    }

    #[test]
    fn transport_can_store_default_args() {
        let transport = AcpTransport::for_kind(
            AgentTransportKind::AcpOpencode,
            "ACP: opencode",
            "opencode".to_string(),
        )
        .with_default_args(vec!["acp".to_string()]);

        assert_eq!(transport.default_args, ["acp"]);
    }

    #[test]
    fn transport_default_args_respect_explicit_empty_config() {
        let transport = AcpTransport::for_kind(
            AgentTransportKind::AcpOpencode,
            "ACP: opencode",
            "opencode".to_string(),
        )
        .with_default_args(vec!["acp".to_string()]);

        let absent_args = ExternalAgentSpec::new(AgentTransportKind::AcpOpencode);
        assert_eq!(transport.spec_with_default_args(&absent_args).args, ["acp"]);

        let mut explicit_empty_args = ExternalAgentSpec::new(AgentTransportKind::AcpOpencode);
        explicit_empty_args.args_configured = true;
        assert!(
            transport
                .spec_with_default_args(&explicit_empty_args)
                .args
                .is_empty()
        );
    }

    async fn notify(client: &AcpClient, update: acp::SessionUpdate) {
        client
            .session_notification(acp::SessionNotification::new("session-1", update))
            .await
            .expect("notification");
    }

    fn drain(rx: &mut mpsc::UnboundedReceiver<ExternalAgentEvent>) -> Vec<ExternalAgentEvent> {
        std::iter::from_fn(|| rx.try_recv().ok()).collect()
    }

    #[tokio::test]
    async fn session_notifications_stream_while_the_turn_runs() {
        let (client, _state) = test_client();
        let (tx, mut rx) = mpsc::unbounded_channel();
        client.begin_turn(tx);
        notify(
            &client,
            acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "hello",
            ))),
        )
        .await;
        assert!(matches!(
            drain(&mut rx).as_slice(),
            [ExternalAgentEvent::TextDelta(text)] if text == "hello"
        ));
        notify(
            &client,
            acp::SessionUpdate::AgentThoughtChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "thinking",
            ))),
        )
        .await;
        assert!(matches!(
            drain(&mut rx).as_slice(),
            [ExternalAgentEvent::ThinkingDelta(text)] if text == "thinking"
        ));
        client.end_turn();
        notify(
            &client,
            acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "late",
            ))),
        )
        .await;
        assert!(rx.recv().await.is_none(), "the stream ends with the turn");
    }

    #[tokio::test]
    async fn tool_calls_end_with_their_final_diff() {
        let (client, _state) = test_client();
        let (tx, mut rx) = mpsc::unbounded_channel();
        client.begin_turn(tx);
        notify(
            &client,
            acp::SessionUpdate::ToolCall(
                acp::ToolCall::new("tool-1", "Edit a.rs").kind(acp::ToolKind::Edit),
            ),
        )
        .await;
        notify(
            &client,
            acp::SessionUpdate::ToolCallUpdate(acp::ToolCallUpdate::new(
                "tool-1",
                acp::ToolCallUpdateFields::new()
                    .status(acp::ToolCallStatus::Completed)
                    .content(vec![acp::ToolCallContent::Diff(
                        acp::Diff::new("a.rs", "new\n").old_text("old\n"),
                    )]),
            )),
        )
        .await;
        let events = drain(&mut rx);
        assert!(matches!(
            &events[0],
            ExternalAgentEvent::ToolCallStart { id, name, .. } if id == "tool-1" && name == "Edit"
        ));
        let ExternalAgentEvent::ToolCallEnd {
            name,
            success,
            arguments,
            ..
        } = &events[1]
        else {
            panic!("expected a tool end, got {events:?}");
        };
        assert_eq!(name, "Edit");
        assert!(success);
        assert_eq!(
            arguments.as_ref().expect("arguments")["new_string"],
            "new\n"
        );
    }

    #[tokio::test]
    async fn plans_reach_the_turn() {
        let (client, _state) = test_client();
        let (tx, mut rx) = mpsc::unbounded_channel();
        client.begin_turn(tx);
        notify(
            &client,
            acp::SessionUpdate::Plan(acp::Plan::new(vec![acp::PlanEntry::new(
                "Write tests",
                acp::PlanEntryPriority::Medium,
                acp::PlanEntryStatus::Pending,
            )])),
        )
        .await;
        assert!(matches!(
            drain(&mut rx).as_slice(),
            [ExternalAgentEvent::Plan(entries)] if entries[0].content == "Write tests"
        ));
    }

    #[tokio::test]
    async fn a_replayed_session_becomes_history_not_live_events() {
        let (client, _state) = test_client();
        let (tx, mut rx) = mpsc::unbounded_channel();
        client.begin_turn(tx);
        client.begin_replay();
        notify(
            &client,
            acp::SessionUpdate::UserMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "fix the bug",
            ))),
        )
        .await;
        notify(
            &client,
            acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
                "done",
            ))),
        )
        .await;
        let turns = client.take_replay();
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0].role, "user");
        assert_eq!(turns[1].content, "done");
        assert!(drain(&mut rx).is_empty());
    }

    #[test]
    fn stop_reasons_end_the_turn() {
        assert!(matches!(
            stop_reason_event(acp::StopReason::EndTurn),
            ExternalAgentEvent::Done { usage: None }
        ));
        assert!(matches!(
            stop_reason_event(acp::StopReason::Cancelled),
            ExternalAgentEvent::Error(message) if message == "ACP turn cancelled"
        ));
    }

    #[test]
    fn slice_lines_honors_one_based_line_and_limit() {
        assert_eq!(
            slice_lines("one\ntwo\nthree\nfour", Some(2), Some(2)),
            "two\nthree"
        );
        assert_eq!(slice_lines("one\ntwo", None, Some(1)), "one");
        assert_eq!(slice_lines("one\ntwo", Some(10), Some(2)), "");
    }

    #[tokio::test]
    async fn permission_handler_selects_acp_option() {
        let state = Arc::new(Mutex::new(AcpClientState::default()));
        let client = AcpClient::new(
            Arc::clone(&state),
            Some("main".to_string()),
            Some(Arc::new(AllowFirstPermissionHandler)),
        );
        let response = client
            .request_permission(acp::RequestPermissionRequest::new(
                "session-1",
                acp::ToolCallUpdate::new(
                    "tool-1",
                    acp::ToolCallUpdateFields::new().title("run tool".to_string()),
                ),
                vec![acp::PermissionOption::new(
                    "allow-once",
                    "Allow once",
                    acp::PermissionOptionKind::AllowOnce,
                )],
            ))
            .await
            .expect("permission response");

        assert!(matches!(
            response.outcome,
            acp::RequestPermissionOutcome::Selected(outcome) if outcome.option_id.to_string() == "allow-once"
        ));
    }

    #[test]
    fn permission_requests_describe_the_tracked_call() {
        let (client, _state) = test_client();
        let (tx, _rx) = mpsc::unbounded_channel();
        client.begin_turn(tx);
        client.track_tool_call(
            &acp::ToolCall::new("tool-9", "Run build")
                .kind(acp::ToolKind::Execute)
                .raw_input(serde_json::json!({ "command": "make" })),
        );
        let description = client.permission_description(&acp::ToolCallUpdate::new(
            "tool-9",
            acp::ToolCallUpdateFields::new(),
        ));
        assert_eq!(description, "Run build: make");
    }

    #[tokio::test]
    async fn terminal_methods_capture_command_output() {
        let (client, _state) = test_client();
        let response = client
            .create_terminal(
                acp::CreateTerminalRequest::new("session-1", "/bin/sh")
                    .args(vec!["-c".to_string(), "printf hello".to_string()]),
            )
            .await
            .expect("create terminal");
        let output = client
            .terminal_output(acp::TerminalOutputRequest::new(
                "session-1",
                response.terminal_id.clone(),
            ))
            .await
            .expect("terminal output");

        assert_eq!(output.output, "hello");
        assert_eq!(
            output.exit_status.and_then(|status| status.exit_code),
            Some(0)
        );

        client
            .release_terminal(acp::ReleaseTerminalRequest::new(
                "session-1",
                response.terminal_id,
            ))
            .await
            .expect("release terminal");
    }
}
