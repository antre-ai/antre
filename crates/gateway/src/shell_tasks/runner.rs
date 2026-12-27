//! Running `exec` calls made with `background: true`, and telling the
//! session when they end.

use std::{
    sync::{Arc, LazyLock, OnceLock},
    time::Duration,
};

use {
    antre_agents::tool_registry::ToolRegistry,
    antre_protocol::{BackgroundTaskNotice, MessageOrigin},
    antre_tools::exec::{
        AttachedRun, BACKGROUND_RUN_PARAM, BackgroundExec, MAX_BACKGROUND_TIMEOUT_SECS, OUTPUT_TAP,
        OutputTap, RUN_STARTED, requested_timeout_secs,
    },
    serde_json::{Value, json},
    tokio::sync::{Notify, RwLock, oneshot},
    tracing::{debug, info, warn},
};

use {
    super::store::{Ending, ShellTasks, TaskStatus, TaskView},
    crate::{
        broadcast::{BroadcastOpts, broadcast},
        state::GatewayState,
    },
};

/// Event the web UI listens to for task changes.
pub(crate) const UPDATED_EVENT: &str = "shell_tasks.updated";
/// Timeout of a background command that names none (one hour).
const DEFAULT_TIMEOUT_SECS: u64 = 60 * 60;
/// Output quoted in the message that tells the agent a command ended.
const ENDING_TAIL_BYTES: usize = 3_000;
/// Output quoted when a command the agent waited for moves to the background.
const MOVED_TAIL_BYTES: usize = 2_000;
/// How long the ending message waits for the session to be free.
const IDLE_WAIT: Duration = Duration::from_secs(30 * 60);
const IDLE_POLL: Duration = Duration::from_secs(1);

static TASKS: LazyLock<Arc<ShellTasks>> = LazyLock::new(Arc::default);
static TOOLS: OnceLock<Arc<RwLock<ToolRegistry>>> = OnceLock::new();
static STATE: OnceLock<Arc<GatewayState>> = OnceLock::new();

pub(crate) fn tasks() -> &'static Arc<ShellTasks> {
    &TASKS
}

/// Wire the runner to the shared tool registry and the gateway.
pub(crate) fn attach(registry: Arc<RwLock<ToolRegistry>>, state: &Arc<GatewayState>) {
    let _ = TOOLS.set(registry);
    if STATE.set(Arc::clone(state)).is_err() {
        return;
    }
    let state = Arc::clone(state);
    tasks().set_on_change(Arc::new(move |view: &TaskView| {
        let state = Arc::clone(&state);
        let payload = json!({ "task": view });
        tokio::spawn(async move {
            broadcast(&state, UPDATED_EVENT, payload, BroadcastOpts::default()).await;
        });
    }));
}

/// The [`BackgroundExec`] handed to the exec tool.
pub(crate) fn background_exec() -> Arc<dyn BackgroundExec> {
    Arc::new(Runner)
}

struct Runner;

/// The parameters of the run itself: no longer a background request.
fn run_params(params: &Value) -> Value {
    let mut run = params.clone();
    if let Some(object) = run.as_object_mut() {
        object.remove("background");
        object.insert(BACKGROUND_RUN_PARAM.into(), Value::Bool(true));
        object.insert(
            "timeout".into(),
            Value::from(requested_timeout_secs(
                params,
                DEFAULT_TIMEOUT_SECS,
                MAX_BACKGROUND_TIMEOUT_SECS,
            )),
        );
    }
    run
}

/// Read an exec result into how the task ended, and the output to keep when
/// none was followed live (a command in a container sandbox).
fn ending_of(result: anyhow::Result<Value>) -> (Ending, String) {
    match result {
        Ok(value) => {
            let text = |key: &str| {
                value
                    .get(key)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string()
            };
            let (stdout, stderr) = (text("stdout"), text("stderr"));
            let output = match (stdout.is_empty(), stderr.is_empty()) {
                (false, false) => format!("{stdout}\n{stderr}"),
                (false, true) => stdout,
                _ => stderr,
            };
            let code = value
                .get("exit_code")
                .and_then(Value::as_i64)
                .map(|code| i32::try_from(code).unwrap_or(i32::MIN));
            match code {
                Some(code) => (Ending::Exited(code), output),
                None => (
                    Ending::Failed("the command reported no exit code".into()),
                    output,
                ),
            }
        },
        Err(error) => (Ending::Failed(error.to_string()), String::new()),
    }
}

impl BackgroundExec for Runner {
    fn run_attached(&self, params: &Value, wait: Duration) -> Option<AttachedRun> {
        self.attach_run(params, wait)
    }

    fn start(&self, params: Value) -> anyhow::Result<Value> {
        let command = params
            .get("command")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("missing 'command' parameter"))?
            .to_string();
        let session_key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("background commands need a session"))?
            .to_string();
        let Some(registry) = TOOLS.get().map(Arc::clone) else {
            anyhow::bail!("background commands are not available yet");
        };
        let view = tasks()
            .register(&session_key, &command)
            .map_err(anyhow::Error::msg)?;
        let id = view.id.clone();
        let run = run_params(&params);

        let task_id = id.clone();
        let handle = tokio::spawn(async move {
            let result = run_exec(&registry, &task_id, run, None).await;
            settle(&task_id, result);
        });
        tasks().set_abort(&id, handle.abort_handle());
        info!(task_id = %id, session = %session_key, "background command started");
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(antre_metrics::tools::SHELL_TASKS_STARTED_TOTAL).increment(1);

        Ok(json!({
            "task_id": id,
            "status": "running",
            "message": format!(
                "Started in the background as {id}. You will get a message when it exits. \
                 Read or wait on its output with shell_output, end it with shell_stop."
            ),
        }))
    }
}

impl Runner {
    fn attach_run(&self, params: &Value, wait: Duration) -> Option<AttachedRun> {
        let command = params.get("command")?.as_str()?.to_string();
        let session_key = params.get("_session_key")?.as_str()?.to_string();
        let registry = TOOLS.get().map(Arc::clone)?;
        let tool_call_id = params.get("_tool_call_id").and_then(Value::as_str);
        let (view, asked) = tasks().register_attached(&session_key, &command, tool_call_id);
        let id = view.id;
        let mut run = run_params(params);
        if let Some(object) = run.as_object_mut() {
            object.insert(
                "timeout".into(),
                Value::from(wait.as_secs().max(DEFAULT_TIMEOUT_SECS)),
            );
        }

        let started = Arc::new(Notify::new());
        let (done_tx, mut done_rx) = oneshot::channel();
        let task_id = id.clone();
        let run_started = Arc::clone(&started);
        let handle = tokio::spawn(async move {
            let result = run_exec(&registry, &task_id, run, Some(run_started)).await;
            if tasks().remove_attached(&task_id).is_some() {
                let _ = done_tx.send(result);
            } else {
                settle(&task_id, result);
            }
        });
        tasks().set_abort(&id, handle.abort_handle());

        Some(Box::pin(async move {
            let _stop_with_caller = StopIfAttached(id.clone());
            let countdown = async {
                started.notified().await;
                tokio::time::sleep(wait).await;
            };
            let by_user = tokio::select! {
                result = &mut done_rx => return attached_result(result),
                () = countdown => false,
                () = asked.notified() => true,
            };
            let Some(view) = tasks().detach(&id) else {
                return attached_result(done_rx.await);
            };
            info!(task_id = %id, session = %view.session_key, by_user, "command moved to the background");
            #[cfg(feature = "metrics")]
            antre_metrics::counter!(antre_metrics::tools::SHELL_TASKS_STARTED_TOTAL).increment(1);
            let reason = if by_user {
                MoveReason::User
            } else {
                MoveReason::Waited(wait)
            };
            Ok(moved_result(
                &view,
                reason,
                &tasks().tail(&id, MOVED_TAIL_BYTES),
            ))
        }))
    }
}

/// Ends a command the agent was still waiting for when the wait is dropped
/// (the turn was stopped), so it does not run on unseen.
struct StopIfAttached(String);

impl Drop for StopIfAttached {
    fn drop(&mut self) {
        if let Some(Some(abort)) = tasks().remove_attached(&self.0) {
            abort.abort();
        }
    }
}

fn attached_result(
    result: Result<anyhow::Result<Value>, oneshot::error::RecvError>,
) -> anyhow::Result<Value> {
    result.unwrap_or_else(|_| Err(anyhow::anyhow!("the command was stopped")))
}

/// Why a command the agent waited for moved to the background.
enum MoveReason {
    /// Still running at the end of the wait.
    Waited(Duration),
    /// The user sent it there from the web UI.
    User,
}

/// What the agent gets when a command it waited for moves to the background.
fn moved_result(view: &TaskView, reason: MoveReason, tail: &str) -> Value {
    let id = &view.id;
    let why = match reason {
        MoveReason::Waited(wait) => format!(
            "Still running after {}s, so it was moved to the background as {id} instead of \
             being stopped.",
            wait.as_secs()
        ),
        MoveReason::User => format!("The user moved it to the background as {id}."),
    };
    json!({
        "task_id": id,
        "status": "running",
        "output_so_far": tail,
        "message": format!(
            "{why} It is still running. Carry on with other work: you will get a message when \
             it exits. Read or wait on its output with shell_output (task_id {id}), end it \
             with shell_stop."
        ),
    })
}

/// Run `exec` for a task, following its output into the task.
async fn run_exec(
    registry: &RwLock<ToolRegistry>,
    task_id: &str,
    run: Value,
    started: Option<Arc<Notify>>,
) -> anyhow::Result<Value> {
    let Some(exec) = registry.read().await.get("exec") else {
        anyhow::bail!("the exec tool is turned off");
    };
    let sink = task_id.to_string();
    let tap: OutputTap = Arc::new(move |bytes: &[u8]| tasks().append(&sink, bytes));
    let execution = OUTPUT_TAP.scope(tap, exec.execute(run));
    match started {
        Some(started) => RUN_STARTED.scope(started, execution).await,
        None => execution.await,
    }
}

/// Record how a background task ended and tell its session.
fn settle(task_id: &str, result: anyhow::Result<Value>) {
    let (ending, output) = ending_of(result);
    let followed = tasks()
        .get(task_id)
        .is_some_and(|task| task.output_bytes > 0);
    if !followed && !output.is_empty() {
        tasks().append(task_id, output.as_bytes());
    }
    finished(task_id, ending);
}

fn finished(id: &str, ending: Ending) {
    if let Some(view) = tasks().finish(id, ending) {
        announce(&view);
    }
}

/// Stop a task from the web UI, telling its session.
pub(crate) fn stop_and_announce(id: &str) -> Option<TaskView> {
    let view = tasks().finish(id, Ending::Stopped)?;
    announce(&view);
    Some(view)
}

/// The message that tells the agent a background command ended.
pub(crate) fn ending_message(view: &TaskView, tail: &str) -> String {
    let outcome = match view.status {
        TaskStatus::Exited => format!("exited with code {}", view.exit_code.unwrap_or(-1)),
        TaskStatus::Failed => format!(
            "could not run: {}",
            view.error.as_deref().unwrap_or("unknown error")
        ),
        TaskStatus::Stopped => "was stopped by the user".to_string(),
        TaskStatus::Running => "is still running".to_string(),
    };
    let seconds = view
        .finished_at
        .map(|end| (end - view.started_at).max(0) / 1000)
        .unwrap_or_default();
    let output = if tail.trim().is_empty() {
        "It printed nothing.".to_string()
    } else {
        format!("Last output:\n```\n{}\n```", tail.trim_end())
    };
    // A failure's reason may already carry a duration ("timed out after 30s").
    let elapsed = match view.status {
        TaskStatus::Failed => String::new(),
        _ => format!(" after {seconds}s"),
    };
    format!(
        "[Background command {id} ended]\n\n`{command}` {outcome}{elapsed}. {output}\n\n\
         This comes from a command you started in the background, not from the user. Carry on \
         with your work; use shell_output with task_id {id} for more output.",
        id = view.id,
        command = view.command,
    )
}

/// Commands longer than this are cut in the channel line.
const CHANNEL_COMMAND_CHARS: usize = 80;

/// The one line a bound channel gets when a background command ends.
pub(crate) fn ending_line(view: &TaskView) -> String {
    let seconds = view
        .finished_at
        .map(|end| (end - view.started_at).max(0) / 1000)
        .unwrap_or_default();
    let command: String = if view.command.chars().count() > CHANNEL_COMMAND_CHARS {
        let cut: String = view.command.chars().take(CHANNEL_COMMAND_CHARS).collect();
        format!("{cut}…")
    } else {
        view.command.clone()
    };
    match view.status {
        TaskStatus::Exited if view.exit_code == Some(0) => {
            format!("✅ Background command `{command}` finished after {seconds}s.")
        },
        TaskStatus::Exited => format!(
            "❌ Background command `{command}` exited with code {} after {seconds}s.",
            view.exit_code.unwrap_or(-1)
        ),
        TaskStatus::Failed => format!("⚠️ Background command `{command}` could not run."),
        TaskStatus::Stopped => {
            format!("⏹ Background command `{command}` was stopped after {seconds}s.")
        },
        TaskStatus::Running => format!("▶️ Background command `{command}` is running."),
    }
}

/// What the web UI shows in place of the ending message.
pub(crate) fn ending_origin(view: &TaskView, tail: &str) -> MessageOrigin {
    let duration_ms = view
        .finished_at
        .map(|end| (end - view.started_at).max(0))
        .and_then(|ms| u64::try_from(ms).ok())
        .unwrap_or_default();
    MessageOrigin::BackgroundTask(BackgroundTaskNotice {
        task_id: view.id.clone(),
        command: view.command.clone(),
        status: view.status,
        exit_code: view.exit_code,
        error: view.error.clone(),
        duration_ms,
        tail: tail.trim_end().to_string(),
    })
}

/// Whether the session still needs a turn to learn how the task ended.
fn should_post_ending(id: &str) -> bool {
    !tasks().ending_seen(id)
}

fn announce(view: &TaskView) {
    let Some(state) = STATE.get().map(Arc::clone) else {
        return;
    };
    let tail = tasks().tail(&view.id, ENDING_TAIL_BYTES);
    let text = ending_message(view, &tail);
    let key = view.session_key.clone();
    let mut params = json!({ "sessionKey": key, "text": text });
    params[antre_chat::params::MESSAGE_ORIGIN] = json!(ending_origin(view, &tail));
    let line = ending_line(view);
    let id = view.id.clone();
    tokio::spawn(async move {
        crate::session_channel::send_notice(&state, &key, &line).await;
        let deadline = tokio::time::Instant::now() + IDLE_WAIT;
        while state.chat().active_session_keys().await.contains(&key) {
            if tokio::time::Instant::now() >= deadline {
                debug!(session = %key, "session still busy; background command ending not posted");
                return;
            }
            tokio::time::sleep(IDLE_POLL).await;
        }
        // Checked after the wait: the agent may read the ending in the turn
        // that kept the session busy.
        if !should_post_ending(&id) {
            debug!(session = %key, task = %id, "agent already read the ending; not posted");
            return;
        }
        if let Err(error) = state.chat().send(params).await {
            warn!(session = %key, %error, "could not tell the session a background command ended");
        }
    });
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_run_is_no_longer_a_background_request() {
        let run = run_params(&json!({"command": "make", "background": true, "_session_key": "s"}));
        assert!(run.get("background").is_none());
        assert_eq!(run[BACKGROUND_RUN_PARAM], true);
        assert_eq!(run["timeout"], DEFAULT_TIMEOUT_SECS);
        assert_eq!(run["_session_key"], "s");
        let explicit = run_params(&json!({"command": "make", "timeout": 5}));
        assert_eq!(explicit["timeout"], 5);
    }

    #[test]
    fn a_zero_timeout_runs_as_long_as_allowed() {
        for asked in [json!(0), json!(-1), json!("0")] {
            let run = run_params(&json!({"command": "make", "timeout": asked}));
            assert_eq!(
                run["timeout"], MAX_BACKGROUND_TIMEOUT_SECS,
                "timeout {asked}"
            );
        }
        let past_max = run_params(&json!({"command": "make", "timeout": 10_000_000}));
        assert_eq!(past_max["timeout"], MAX_BACKGROUND_TIMEOUT_SECS);
    }

    #[test]
    fn a_moved_command_tells_the_agent_to_carry_on() {
        let view = TaskView {
            id: "sh-1".into(),
            session_key: "s".into(),
            command: "cargo build".into(),
            status: TaskStatus::Running,
            exit_code: None,
            error: None,
            started_at: 0,
            finished_at: None,
            output_bytes: 9,
        };
        let moved = moved_result(
            &view,
            MoveReason::Waited(Duration::from_secs(30)),
            "Compiling",
        );
        assert_eq!(moved["task_id"], "sh-1");
        assert_eq!(moved["status"], "running");
        assert_eq!(moved["output_so_far"], "Compiling");
        let message = moved["message"].as_str().unwrap();
        assert!(message.contains("after 30s"), "{message}");
        assert!(message.contains("shell_output"), "{message}");
        let by_user = moved_result(&view, MoveReason::User, "");
        let message = by_user["message"].as_str().unwrap();
        assert!(message.contains("The user moved it"), "{message}");
    }

    #[test]
    fn exec_results_become_endings() {
        let (ending, output) = ending_of(Ok(
            json!({"exit_code": 2, "stdout": "out", "stderr": "err"}),
        ));
        assert_eq!(ending, Ending::Exited(2));
        assert_eq!(output, "out\nerr");
        let (ending, _) = ending_of(Ok(json!({"stdout": "?"})));
        assert!(matches!(ending, Ending::Failed(_)));
        let (ending, output) = ending_of(Err(anyhow::anyhow!("denied")));
        assert_eq!(ending, Ending::Failed("denied".into()));
        assert!(output.is_empty());
    }

    #[test]
    fn ending_messages_say_how_it_ended_and_quote_the_tail() {
        let mut view = TaskView {
            id: "sh-1".into(),
            session_key: "s".into(),
            command: "cargo build".into(),
            status: TaskStatus::Exited,
            exit_code: Some(101),
            error: None,
            started_at: 1_000,
            finished_at: Some(13_000),
            output_bytes: 5,
        };
        let text = ending_message(&view, "error[E0425]\n");
        assert!(text.contains("`cargo build` exited with code 101 after 12s"));
        assert!(text.contains("```\nerror[E0425]\n```"));
        assert!(text.contains("not from the user"));
        view.status = TaskStatus::Stopped;
        assert!(ending_message(&view, "").contains("was stopped by the user"));
        assert!(ending_message(&view, "").contains("It printed nothing."));
    }

    #[test]
    fn a_failure_is_not_given_a_second_duration() {
        let view = TaskView {
            id: "sh-4".into(),
            session_key: "s".into(),
            command: "make".into(),
            status: TaskStatus::Failed,
            exit_code: None,
            error: Some("podman exec timed out after 30s".into()),
            started_at: 0,
            finished_at: Some(30_000),
            output_bytes: 0,
        };
        let text = ending_message(&view, "");
        assert!(text.contains("`make` could not run: podman exec timed out after 30s. It printed"));
        assert_eq!(text.matches("after 30s").count(), 1);
    }

    #[test]
    fn channels_get_one_readable_line() {
        let mut view = TaskView {
            id: "sh-3".into(),
            session_key: "s".into(),
            command: "cargo build".into(),
            status: TaskStatus::Exited,
            exit_code: Some(0),
            error: None,
            started_at: 0,
            finished_at: Some(65_000),
            output_bytes: 0,
        };
        assert_eq!(
            ending_line(&view),
            "✅ Background command `cargo build` finished after 65s."
        );
        view.exit_code = Some(2);
        assert!(ending_line(&view).contains("exited with code 2 after 65s"));
        view.status = TaskStatus::Stopped;
        assert!(ending_line(&view).starts_with("⏹"));
        view.status = TaskStatus::Failed;
        assert!(ending_line(&view).contains("could not run"));
        view.command = "x".repeat(200);
        let line = ending_line(&view);
        assert!(line.contains(&format!("{}…", "x".repeat(CHANNEL_COMMAND_CHARS))));
        assert!(!line.contains(&"x".repeat(CHANNEL_COMMAND_CHARS + 1)));
    }

    #[test]
    fn ending_origins_carry_what_the_card_shows() {
        let view = TaskView {
            id: "sh-2".into(),
            session_key: "s".into(),
            command: "npm test".into(),
            status: TaskStatus::Exited,
            exit_code: Some(1),
            error: None,
            started_at: 1_000,
            finished_at: Some(4_500),
            output_bytes: 9,
        };
        let MessageOrigin::BackgroundTask(notice) = ending_origin(&view, "1 failed\n\n") else {
            panic!("expected a background task origin");
        };
        assert_eq!(notice.task_id, "sh-2");
        assert_eq!(notice.command, "npm test");
        assert_eq!(notice.status, TaskStatus::Exited);
        assert_eq!(notice.exit_code, Some(1));
        assert_eq!(notice.duration_ms, 3_500);
        assert_eq!(notice.tail, "1 failed");
    }

    #[tokio::test]
    async fn an_ending_the_agent_read_is_not_posted_again() {
        use {crate::shell_tasks::tools::ShellOutputTool, antre_agents::tool_registry::AgentTool};

        let seen = tasks().register("runner-seen", "make").unwrap();
        let running = ShellOutputTool
            .execute(json!({"task_id": seen.id, "_session_key": "runner-seen"}))
            .await
            .unwrap();
        assert_eq!(running["task"]["status"], "running");
        assert!(
            should_post_ending(&seen.id),
            "reading a running task does not count"
        );

        tasks().finish(&seen.id, Ending::Exited(0)).unwrap();
        ShellOutputTool
            .execute(json!({"task_id": seen.id, "_session_key": "runner-seen"}))
            .await
            .unwrap();
        assert!(!should_post_ending(&seen.id));

        let unseen = tasks().register("runner-seen", "make test").unwrap();
        tasks().finish(&unseen.id, Ending::Exited(1)).unwrap();
        assert!(should_post_ending(&unseen.id));
    }

    #[tokio::test]
    async fn starting_needs_a_command_and_a_session() {
        assert!(Runner.start(json!({"background": true})).is_err());
        assert!(Runner.start(json!({"command": "make"})).is_err());
    }
}
