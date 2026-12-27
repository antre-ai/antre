//! The background commands of every session, with the tail of their output.
//! In memory only: a restart ends the commands along with the process.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use {
    serde::Serialize,
    tokio::{
        sync::{Notify, watch},
        task::AbortHandle,
    },
};

/// Output kept per task; older output is dropped from the front.
pub(crate) const MAX_RETAINED_BYTES: usize = 256 * 1024;
/// Commands one session may have running at once.
pub(crate) const MAX_RUNNING_PER_SESSION: usize = 8;
/// Finished tasks kept for listing before the oldest are forgotten.
const MAX_FINISHED: usize = 50;

pub(crate) type TaskStatus = antre_protocol::BackgroundTaskStatus;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskView {
    pub id: String,
    pub session_key: String,
    pub command: String,
    pub status: TaskStatus,
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    /// Unix milliseconds.
    pub started_at: i64,
    pub finished_at: Option<i64>,
    /// Bytes of output so far, including the part no longer kept.
    pub output_bytes: u64,
}

/// How a task ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Ending {
    Exited(i32),
    Failed(String),
    Stopped,
}

/// Output read from a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OutputSlice {
    pub output: String,
    /// Offset to pass as `since` to read only what comes after.
    pub next: u64,
    /// Bytes between `since` and the returned output that are no longer kept.
    pub skipped: u64,
}

struct Task {
    view: TaskView,
    retained: String,
    dropped: u64,
    changes: watch::Sender<u64>,
    abort: Option<AbortHandle>,
    /// A command the agent is still waiting for: not listed, not counted, and
    /// dropped without a trace if it ends before being detached.
    attached: bool,
    /// The `exec` call an attached command answers, for the user to send it
    /// to the background.
    tool_call_id: Option<String>,
    send_to_background: Arc<Notify>,
    /// The agent already read how the task ended, with `shell_output`.
    ending_seen: bool,
}

impl Task {
    fn bump(&self) {
        self.changes.send_modify(|version| *version += 1);
    }

    fn slice(&self, since: u64, max_bytes: usize) -> OutputSlice {
        let total = self.dropped + self.retained.len() as u64;
        let since = since.min(total);
        let skipped = self.dropped.saturating_sub(since);
        let start = usize::try_from(since.saturating_sub(self.dropped)).unwrap_or(usize::MAX);
        let start = self
            .retained
            .ceil_char_boundary(start.min(self.retained.len()));
        let mut end = self.retained.len();
        if end - start > max_bytes {
            end = self.retained.floor_char_boundary(start + max_bytes);
        }
        OutputSlice {
            output: self.retained[start..end].to_string(),
            next: self.dropped + end as u64,
            skipped,
        }
    }
}

pub(crate) type ChangeFn = Arc<dyn Fn(&TaskView) + Send + Sync>;

#[derive(Default)]
pub(crate) struct ShellTasks {
    tasks: Mutex<HashMap<String, Task>>,
    on_change: Mutex<Option<ChangeFn>>,
}

fn now_ms() -> i64 {
    let now = time::OffsetDateTime::now_utc();
    i64::try_from(now.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

impl ShellTasks {
    /// Called on every start and end, for the web UI.
    pub(crate) fn set_on_change(&self, callback: ChangeFn) {
        *self.on_change.lock().unwrap_or_else(|e| e.into_inner()) = Some(callback);
    }

    fn changed(&self, view: &TaskView) {
        let callback = self
            .on_change
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        if let Some(callback) = callback {
            callback(view);
        }
    }

    /// Record a new running task. Refused when the session has too many.
    pub(crate) fn register(&self, session_key: &str, command: &str) -> Result<TaskView, String> {
        let view = {
            let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
            let running = tasks
                .values()
                .filter(|task| {
                    !task.attached
                        && task.view.session_key == session_key
                        && task.view.status == TaskStatus::Running
                })
                .count();
            if running >= MAX_RUNNING_PER_SESSION {
                return Err(format!(
                    "{running} background commands are already running in this session; \
                     stop one with shell_stop first"
                ));
            }
            insert(&mut tasks, session_key, command, None)
        };
        self.changed(&view);
        Ok(view)
    }

    /// Record a command the agent waits for, kept out of sight until
    /// [`Self::detach`] makes it a background task. Returns what is notified
    /// when the user asks to send it to the background.
    pub(crate) fn register_attached(
        &self,
        session_key: &str,
        command: &str,
        tool_call_id: Option<&str>,
    ) -> (TaskView, Arc<Notify>) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let view = insert(&mut tasks, session_key, command, Some(tool_call_id));
        let notify = tasks
            .get(&view.id)
            .map(|task| Arc::clone(&task.send_to_background))
            .unwrap_or_default();
        (view, notify)
    }

    /// Ask the attached command of `tool_call_id` to go to the background.
    /// False when no such command is running.
    pub(crate) fn request_background(&self, session_key: &str, tool_call_id: &str) -> bool {
        let tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let Some(task) = tasks.values().find(|task| {
            task.attached
                && task.view.session_key == session_key
                && task.tool_call_id.as_deref() == Some(tool_call_id)
        }) else {
            return false;
        };
        task.send_to_background.notify_one();
        true
    }

    /// Turn a still-running attached command into a background task. `None`
    /// when it already ended or was dropped.
    pub(crate) fn detach(&self, id: &str) -> Option<TaskView> {
        let view = {
            let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
            let task = tasks.get_mut(id)?;
            if !task.attached || task.view.status != TaskStatus::Running {
                return None;
            }
            task.attached = false;
            task.view.clone()
        };
        self.changed(&view);
        Some(view)
    }

    /// Drop a command that is still attached, handing back what aborts it.
    /// `None` when it was detached (it now belongs to the background).
    pub(crate) fn remove_attached(&self, id: &str) -> Option<Option<AbortHandle>> {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        if !tasks.get(id).is_some_and(|task| task.attached) {
            return None;
        }
        tasks.remove(id).map(|task| task.abort)
    }

    pub(crate) fn set_abort(&self, id: &str, abort: AbortHandle) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        match tasks.get_mut(id) {
            Some(task) if task.view.status == TaskStatus::Running => task.abort = Some(abort),
            // Stopped before it was wired up.
            _ => abort.abort(),
        }
    }

    pub(crate) fn append(&self, id: &str, bytes: &[u8]) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let Some(task) = tasks.get_mut(id) else {
            return;
        };
        if task.view.status != TaskStatus::Running {
            return;
        }
        task.retained.push_str(&String::from_utf8_lossy(bytes));
        if task.retained.len() > MAX_RETAINED_BYTES {
            let cut = task
                .retained
                .ceil_char_boundary(task.retained.len() - MAX_RETAINED_BYTES);
            task.retained.drain(..cut);
            task.dropped += cut as u64;
        }
        task.view.output_bytes = task.dropped + task.retained.len() as u64;
        task.bump();
    }

    /// Record how a task ended. A task already ended keeps its first ending.
    pub(crate) fn finish(&self, id: &str, ending: Ending) -> Option<TaskView> {
        let view = {
            let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
            let task = tasks.get_mut(id)?;
            if task.view.status != TaskStatus::Running {
                return None;
            }
            match ending {
                Ending::Exited(code) => {
                    task.view.status = TaskStatus::Exited;
                    task.view.exit_code = Some(code);
                },
                Ending::Failed(error) => {
                    task.view.status = TaskStatus::Failed;
                    task.view.error = Some(error);
                },
                Ending::Stopped => {
                    task.view.status = TaskStatus::Stopped;
                    if let Some(abort) = task.abort.take() {
                        abort.abort();
                    }
                },
            }
            task.view.finished_at = Some(now_ms());
            task.abort = None;
            task.bump();
            task.view.clone()
        };
        self.changed(&view);
        Some(view)
    }

    /// Note that the agent read how a finished task ended, so its ending is
    /// not posted to the session again. A running task is left alone.
    pub(crate) fn mark_ending_seen(&self, id: &str) -> bool {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let Some(task) = tasks.get_mut(id) else {
            return false;
        };
        if task.view.status == TaskStatus::Running {
            return false;
        }
        task.ending_seen = true;
        true
    }

    pub(crate) fn ending_seen(&self, id: &str) -> bool {
        self.tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .is_some_and(|task| task.ending_seen)
    }

    pub(crate) fn get(&self, id: &str) -> Option<TaskView> {
        self.tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|task| task.view.clone())
    }

    /// Tasks of a session (or all), newest first.
    pub(crate) fn list(&self, session_key: Option<&str>) -> Vec<TaskView> {
        let tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let mut views: Vec<TaskView> = tasks
            .values()
            .filter(|task| {
                !task.attached && session_key.is_none_or(|key| task.view.session_key == key)
            })
            .map(|task| task.view.clone())
            .collect();
        views.sort_by_key(|view| std::cmp::Reverse(view.started_at));
        views
    }

    pub(crate) fn read(&self, id: &str, since: u64, max_bytes: usize) -> Option<OutputSlice> {
        self.tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|task| task.slice(since, max_bytes))
    }

    /// The last `max_bytes` of a task's output.
    pub(crate) fn tail(&self, id: &str, max_bytes: usize) -> String {
        let total = self.get(id).map(|view| view.output_bytes).unwrap_or(0);
        self.read(id, total.saturating_sub(max_bytes as u64), max_bytes)
            .map(|slice| slice.output)
            .unwrap_or_default()
    }

    /// Wait until the task prints something after `since`, prints a line
    /// containing `pattern` (when given), or ends; at most `timeout`.
    pub(crate) async fn wait(
        &self,
        id: &str,
        since: u64,
        pattern: Option<&str>,
        timeout: Duration,
    ) {
        let Some(mut changes) = self
            .tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|task| task.changes.subscribe())
        else {
            return;
        };
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let done = {
                let tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
                let Some(task) = tasks.get(id) else {
                    return;
                };
                let slice = task.slice(since, MAX_RETAINED_BYTES);
                task.view.status != TaskStatus::Running
                    || match pattern {
                        Some(pattern) => slice.output.contains(pattern),
                        None => !slice.output.is_empty(),
                    }
            };
            if done {
                return;
            }
            if tokio::time::timeout_at(deadline, changes.changed())
                .await
                .is_err()
            {
                return;
            }
        }
    }
}

/// `attached` carries the tool call of a command the agent waits for.
fn insert(
    tasks: &mut HashMap<String, Task>,
    session_key: &str,
    command: &str,
    attached: Option<Option<&str>>,
) -> TaskView {
    let id = format!("sh-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
    let view = TaskView {
        id: id.clone(),
        session_key: session_key.to_string(),
        command: command.to_string(),
        status: TaskStatus::Running,
        exit_code: None,
        error: None,
        started_at: now_ms(),
        finished_at: None,
        output_bytes: 0,
    };
    tasks.insert(id, Task {
        view: view.clone(),
        retained: String::new(),
        dropped: 0,
        changes: watch::channel(0).0,
        abort: None,
        attached: attached.is_some(),
        tool_call_id: attached.flatten().map(str::to_string),
        send_to_background: Arc::default(),
        ending_seen: false,
    });
    forget_old(tasks);
    view
}

/// Forget the oldest finished tasks beyond [`MAX_FINISHED`].
fn forget_old(tasks: &mut HashMap<String, Task>) {
    let mut finished: Vec<(i64, String)> = tasks
        .iter()
        .filter(|(_, task)| task.view.status != TaskStatus::Running)
        .map(|(id, task)| (task.view.started_at, id.clone()))
        .collect();
    if finished.len() <= MAX_FINISHED {
        return;
    }
    finished.sort();
    for (_, id) in finished.iter().take(finished.len() - MAX_FINISHED) {
        tasks.remove(id);
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attached_commands_stay_hidden_until_detached() {
        let tasks = ShellTasks::default();
        let changes = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&changes);
        tasks.set_on_change(Arc::new(move |view: &TaskView| {
            seen.lock().unwrap().push(view.id.clone());
        }));
        let (waited, _) = tasks.register_attached("s", "cargo build", Some("call-1"));
        for _ in 0..MAX_RUNNING_PER_SESSION {
            tasks.register("s", "sleep 9").unwrap();
        }
        assert_eq!(tasks.list(Some("s")).len(), MAX_RUNNING_PER_SESSION);
        assert!(!changes.lock().unwrap().contains(&waited.id));
        tasks.append(&waited.id, b"compiling\n");

        let detached = tasks.detach(&waited.id).unwrap();
        assert_eq!(detached.output_bytes, 10);
        assert!(changes.lock().unwrap().contains(&waited.id));
        assert_eq!(tasks.list(Some("s")).len(), MAX_RUNNING_PER_SESSION + 1);
        assert!(tasks.detach(&waited.id).is_none(), "detached once");
        assert!(
            tasks.remove_attached(&waited.id).is_none(),
            "a detached command belongs to the background"
        );
    }

    #[tokio::test]
    async fn the_user_can_send_a_waited_for_command_to_the_background() {
        let tasks = ShellTasks::default();
        let (_, asked) = tasks.register_attached("s", "make", Some("call-7"));
        assert!(!tasks.request_background("other", "call-7"));
        assert!(!tasks.request_background("s", "call-8"));
        assert!(tasks.request_background("s", "call-7"));
        tokio::time::timeout(Duration::from_secs(1), asked.notified())
            .await
            .expect("the command was asked to move");
    }

    #[test]
    fn an_attached_command_that_ends_leaves_no_trace() {
        let tasks = ShellTasks::default();
        let (waited, _) = tasks.register_attached("s", "ls", None);
        assert!(tasks.remove_attached(&waited.id).is_some());
        assert!(tasks.get(&waited.id).is_none());
        assert!(tasks.detach(&waited.id).is_none());
        assert!(tasks.remove_attached(&waited.id).is_none());
    }

    #[test]
    fn output_is_read_from_an_offset() {
        let tasks = ShellTasks::default();
        let task = tasks.register("s", "make").unwrap();
        tasks.append(&task.id, b"one\n");
        tasks.append(&task.id, b"two\n");
        let all = tasks.read(&task.id, 0, 1024).unwrap();
        assert_eq!(all.output, "one\ntwo\n");
        assert_eq!(all.next, 8);
        let rest = tasks.read(&task.id, 4, 1024).unwrap();
        assert_eq!(rest.output, "two\n");
        let none = tasks.read(&task.id, all.next, 1024).unwrap();
        assert_eq!(none.output, "");
        assert_eq!(none.next, 8);
        let capped = tasks.read(&task.id, 0, 3).unwrap();
        assert_eq!((capped.output.as_str(), capped.next), ("one", 3));
    }

    #[test]
    fn old_output_is_dropped_and_reported_as_skipped() {
        let tasks = ShellTasks::default();
        let task = tasks.register("s", "yes").unwrap();
        let line = "x".repeat(1024) + "\n";
        for _ in 0..300 {
            tasks.append(&task.id, line.as_bytes());
        }
        let view = tasks.get(&task.id).unwrap();
        assert_eq!(view.output_bytes, 300 * 1025);
        let slice = tasks.read(&task.id, 0, usize::MAX).unwrap();
        assert!(slice.skipped > 0);
        assert!(slice.output.len() <= MAX_RETAINED_BYTES);
        assert_eq!(slice.next, view.output_bytes);
        assert!(tasks.tail(&task.id, 10).ends_with("xxx\n"));
    }

    #[test]
    fn a_task_ends_once_and_stops_taking_output() {
        let tasks = ShellTasks::default();
        let task = tasks.register("s", "true").unwrap();
        let ended = tasks.finish(&task.id, Ending::Exited(3)).unwrap();
        assert_eq!(ended.status, TaskStatus::Exited);
        assert_eq!(ended.exit_code, Some(3));
        assert!(ended.finished_at.is_some());
        assert!(tasks.finish(&task.id, Ending::Stopped).is_none());
        tasks.append(&task.id, b"late");
        assert_eq!(tasks.get(&task.id).unwrap().output_bytes, 0);
    }

    #[test]
    fn sessions_are_limited_and_listed_apart() {
        let tasks = ShellTasks::default();
        for _ in 0..MAX_RUNNING_PER_SESSION {
            tasks.register("a", "sleep 9").unwrap();
        }
        assert!(tasks.register("a", "one more").is_err());
        tasks.register("b", "sleep 9").unwrap();
        assert_eq!(tasks.list(Some("a")).len(), MAX_RUNNING_PER_SESSION);
        assert_eq!(tasks.list(Some("b")).len(), 1);
        assert_eq!(tasks.list(None).len(), MAX_RUNNING_PER_SESSION + 1);
    }

    #[test]
    fn changes_are_reported() {
        let tasks = ShellTasks::default();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        tasks.set_on_change(Arc::new(move |view: &TaskView| {
            sink.lock().unwrap().push(view.status);
        }));
        let task = tasks.register("s", "true").unwrap();
        tasks.finish(&task.id, Ending::Failed("refused".into()));
        assert_eq!(*seen.lock().unwrap(), vec![
            TaskStatus::Running,
            TaskStatus::Failed
        ]);
    }

    #[tokio::test]
    async fn stopping_aborts_the_running_command() {
        let tasks = ShellTasks::default();
        let task = tasks.register("s", "sleep 100").unwrap();
        let handle = tokio::spawn(tokio::time::sleep(Duration::from_secs(100)));
        tasks.set_abort(&task.id, handle.abort_handle());
        tasks.finish(&task.id, Ending::Stopped);
        assert!(handle.await.unwrap_err().is_cancelled());
    }

    #[tokio::test]
    async fn wait_returns_on_output_on_a_pattern_or_at_the_end() {
        let tasks = Arc::new(ShellTasks::default());
        let task = tasks.register("s", "server").unwrap();
        let id = task.id.clone();

        let writer = Arc::clone(&tasks);
        let writer_id = id.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            writer.append(&writer_id, b"starting\n");
            tokio::time::sleep(Duration::from_millis(20)).await;
            writer.append(&writer_id, b"listening on 8080\n");
        });
        tokio::time::timeout(
            Duration::from_secs(5),
            tasks.wait(&id, 0, Some("listening"), Duration::from_secs(5)),
        )
        .await
        .unwrap();
        assert!(
            tasks
                .read(&id, 0, 1024)
                .unwrap()
                .output
                .contains("listening")
        );

        let since = tasks.get(&id).unwrap().output_bytes;
        let started = tokio::time::Instant::now();
        tasks
            .wait(&id, since, None, Duration::from_millis(50))
            .await;
        assert!(started.elapsed() >= Duration::from_millis(50), "times out");

        tasks.finish(&id, Ending::Exited(0));
        tokio::time::timeout(
            Duration::from_secs(1),
            tasks.wait(&id, since, Some("never"), Duration::from_secs(60)),
        )
        .await
        .unwrap();
    }
}
