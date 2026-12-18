//! State of background `spawn_agent` tasks: kept in memory for the tools,
//! and written through to SQLite when a [`DelegationStore`] is attached, so
//! tasks survive a restart.

use std::{collections::HashMap, sync::Arc};

use {
    antre_sessions::delegation::{
        DelegatedTaskRecord, DelegationStore, TranscriptEntry, TranscriptEvent,
    },
    serde_json::Value,
    time::{Duration, OffsetDateTime},
    tokio::sync::RwLock,
    tracing::warn,
    uuid::Uuid,
};

use crate::error::Error;

pub use antre_sessions::delegation::DelegationStatus as SpawnTaskStatus;

const DEFAULT_TASK_TTL_HOURS: i64 = 24;
const DEFAULT_STALE_RUNNING_TTL_HOURS: i64 = 48;
const CLEANUP_INTERVAL_SECS: i64 = 60;

#[derive(Debug, Clone)]
pub struct SpawnTaskRetention {
    completed_ttl: Duration,
    failed_ttl: Duration,
    running_ttl: Duration,
    cleanup_interval: Duration,
}

impl Default for SpawnTaskRetention {
    fn default() -> Self {
        Self {
            completed_ttl: Duration::hours(DEFAULT_TASK_TTL_HOURS),
            failed_ttl: Duration::hours(DEFAULT_TASK_TTL_HOURS),
            running_ttl: Duration::hours(DEFAULT_STALE_RUNNING_TTL_HOURS),
            cleanup_interval: Duration::seconds(CLEANUP_INTERVAL_SECS),
        }
    }
}

impl SpawnTaskRetention {
    #[must_use]
    pub fn new(
        completed_ttl: Duration,
        failed_ttl: Duration,
        running_ttl: Duration,
        cleanup_interval: Duration,
    ) -> Self {
        Self {
            completed_ttl,
            failed_ttl,
            running_ttl,
            cleanup_interval,
        }
    }

    /// Finished tasks are kept `days` days.
    #[must_use]
    pub fn keep_finished_for(days: u32) -> Self {
        let ttl = Duration::days(i64::from(days.max(1)));
        Self {
            completed_ttl: ttl,
            failed_ttl: ttl,
            ..Self::default()
        }
    }
}

#[derive(Debug, Clone)]
pub struct SpawnTaskUpdate {
    pub text: Option<String>,
    pub iterations: usize,
    pub tool_calls_made: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SpawnTask {
    pub id: String,
    pub task: String,
    pub session_key: Option<String>,
    pub status: SpawnTaskStatus,
    pub model: String,
    /// Provider account the task was told to use; `None` is Automatic.
    pub account_id: Option<String>,
    pub preset: Option<String>,
    pub started_at: OffsetDateTime,
    pub finished_at: Option<OffsetDateTime>,
    pub text: Option<String>,
    pub iterations: usize,
    pub tool_calls_made: usize,
    pub error: Option<String>,
    /// The parent read the outcome (`spawn_result`) or it was announced to
    /// the parent session; either way it must not be announced again.
    pub result_read: bool,
    /// The `spawn_agent` parameters, kept to run the task again after a
    /// restart. `None` for tasks that cannot be resumed.
    pub spec: Option<Value>,
    /// Runs so far, counting the first one.
    pub attempts: u32,
}

impl SpawnTask {
    /// `true` once the task completed or failed (not cancelled, not running).
    #[must_use]
    pub fn has_outcome(&self) -> bool {
        matches!(
            self.status,
            SpawnTaskStatus::Completed | SpawnTaskStatus::Failed
        )
    }

    fn is_expired(&self, now: OffsetDateTime, retention: &SpawnTaskRetention) -> bool {
        match (self.status, self.finished_at) {
            (SpawnTaskStatus::Completed, Some(finished_at)) => {
                finished_at + retention.completed_ttl <= now
            },
            (SpawnTaskStatus::Failed | SpawnTaskStatus::Cancelled, Some(finished_at)) => {
                finished_at + retention.failed_ttl <= now
            },
            (SpawnTaskStatus::Running, _) => self.started_at + retention.running_ttl <= now,
            (_, None) => self.started_at + retention.failed_ttl <= now,
        }
    }

    fn assert_access(&self, session_key: Option<&str>) -> crate::Result<()> {
        if self.session_key.as_deref() == session_key {
            return Ok(());
        }
        Err(Error::message("spawn task access denied"))
    }

    fn elapsed_secs(&self, now: OffsetDateTime) -> i64 {
        (self.finished_at.unwrap_or(now) - self.started_at).whole_seconds()
    }

    /// What the tools and the UI show about a task, without its result text.
    #[must_use]
    pub fn status_json(&self, now: OffsetDateTime) -> Value {
        serde_json::json!({
            "task_id": self.id,
            "session_key": self.session_key,
            "status": self.status.as_str(),
            "task": self.task,
            "model": self.model,
            "account_id": self.account_id,
            "preset": self.preset,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "elapsed_secs": self.elapsed_secs(now),
            "iterations": self.iterations,
            "tool_calls_made": self.tool_calls_made,
            "error": self.error,
            "attempts": self.attempts,
            "resumable": self.spec.is_some(),
            "delivered": self.result_read,
        })
    }

    #[must_use]
    pub fn result_json(&self, now: OffsetDateTime) -> Value {
        let mut value = self.status_json(now);
        value["text"] = self.text.clone().into();
        value
    }

    fn to_record(&self) -> DelegatedTaskRecord {
        DelegatedTaskRecord {
            id: self.id.clone(),
            parent_session_key: self.session_key.clone(),
            task: self.task.clone(),
            model: self.model.clone(),
            account_id: self.account_id.clone(),
            preset: self.preset.clone(),
            status: self.status,
            spec: self.spec.as_ref().map(Value::to_string),
            attempts: self.attempts,
            started_at_ms: unix_ms(self.started_at),
            finished_at_ms: self.finished_at.map(unix_ms),
            result_text: self.text.clone(),
            iterations: saturating_u32(self.iterations),
            tool_calls_made: saturating_u32(self.tool_calls_made),
            error: self.error.clone(),
            delivered: self.result_read,
        }
    }

    fn from_record(record: DelegatedTaskRecord) -> Self {
        Self {
            id: record.id,
            task: record.task,
            session_key: record.parent_session_key,
            status: record.status,
            model: record.model,
            account_id: record.account_id,
            preset: record.preset,
            started_at: from_unix_ms(record.started_at_ms),
            finished_at: record.finished_at_ms.map(from_unix_ms),
            text: record.result_text,
            iterations: record.iterations as usize,
            tool_calls_made: record.tool_calls_made as usize,
            error: record.error,
            result_read: record.delivered,
            spec: record
                .spec
                .and_then(|spec| serde_json::from_str(&spec).ok()),
            attempts: record.attempts.max(1),
        }
    }
}

fn saturating_u32(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

pub(crate) fn unix_ms(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or_default()
}

fn from_unix_ms(ms: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH)
}

/// Called after a task's status changes, so the UI can refresh.
pub type OnTaskChange = Arc<dyn Fn(&SpawnTask) + Send + Sync>;

pub struct SpawnTaskStore {
    tasks: RwLock<HashMap<String, SpawnTask>>,
    abort_handles: RwLock<HashMap<String, futures::future::AbortHandle>>,
    retention: SpawnTaskRetention,
    last_cleanup: std::sync::Mutex<Option<OffsetDateTime>>,
    persistence: Option<DelegationStore>,
    on_change: std::sync::RwLock<Option<OnTaskChange>>,
}

impl std::fmt::Debug for SpawnTaskStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SpawnTaskStore")
            .field("retention", &self.retention)
            .field("persistent", &self.persistence.is_some())
            .finish_non_exhaustive()
    }
}

impl Default for SpawnTaskStore {
    fn default() -> Self {
        Self::new(SpawnTaskRetention::default())
    }
}

impl SpawnTaskStore {
    pub fn new(retention: SpawnTaskRetention) -> Self {
        Self {
            tasks: RwLock::new(HashMap::new()),
            abort_handles: RwLock::new(HashMap::new()),
            retention,
            last_cleanup: std::sync::Mutex::new(None),
            persistence: None,
            on_change: std::sync::RwLock::new(None),
        }
    }

    /// Write every change through to `store`.
    #[must_use]
    pub fn with_persistence(mut self, store: DelegationStore) -> Self {
        self.persistence = Some(store);
        self
    }

    #[must_use]
    pub fn is_persistent(&self) -> bool {
        self.persistence.is_some()
    }

    /// Be told when a task starts, finishes, is cancelled or resumed.
    pub fn set_on_change(&self, callback: OnTaskChange) {
        *self
            .on_change
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(callback);
    }

    #[cfg(test)]
    pub(crate) fn with_retention(retention: SpawnTaskRetention) -> Self {
        Self::new(retention)
    }

    /// Load the persisted tasks. Returns the ones that were running when the
    /// process stopped; they have no live run until resumed or failed.
    #[tracing::instrument(skip(self))]
    pub async fn hydrate(&self) -> Vec<SpawnTask> {
        let Some(persistence) = &self.persistence else {
            return Vec::new();
        };
        let records = match persistence.load_all().await {
            Ok(records) => records,
            Err(error) => {
                warn!(%error, "could not load delegated tasks");
                return Vec::new();
            },
        };
        let mut tasks = self.tasks.write().await;
        let mut interrupted = Vec::new();
        for task in records.into_iter().map(SpawnTask::from_record) {
            if task.status == SpawnTaskStatus::Running {
                interrupted.push(task.clone());
            }
            tasks.insert(task.id.clone(), task);
        }
        interrupted
    }

    async fn persist(&self, task: &SpawnTask) {
        if let Some(persistence) = &self.persistence
            && let Err(error) = persistence.save(&task.to_record()).await
        {
            warn!(task_id = %task.id, %error, "could not persist delegated task");
        }
    }

    fn changed(&self, task: &SpawnTask) {
        let callback = self
            .on_change
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        if let Some(callback) = callback {
            callback(task);
        }
    }

    async fn save_and_notify(&self, task: &SpawnTask) {
        self.persist(task).await;
        self.changed(task);
    }

    /// Add a step to a task's transcript. A no-op without persistence.
    pub async fn record_event(&self, id: &str, entry: TranscriptEntry) {
        let Some(persistence) = &self.persistence else {
            return;
        };
        let at = unix_ms(OffsetDateTime::now_utc());
        if let Err(error) = persistence.append_event(id, at, &entry).await {
            warn!(task_id = %id, %error, "could not record delegated task step");
        }
    }

    /// The last `limit` steps of a task's transcript.
    pub async fn transcript(&self, id: &str, limit: u32) -> Vec<TranscriptEvent> {
        let Some(persistence) = &self.persistence else {
            return Vec::new();
        };
        persistence.events(id, limit).await.unwrap_or_else(|error| {
            warn!(task_id = %id, %error, "could not read delegated task transcript");
            Vec::new()
        })
    }

    #[tracing::instrument(skip(self, task), fields(model = %model))]
    pub async fn insert_running(
        &self,
        task: String,
        session_key: Option<String>,
        model: String,
        preset: Option<String>,
        abort_handle: futures::future::AbortHandle,
    ) -> SpawnTask {
        self.insert_running_with_spec(task, session_key, model, None, preset, None, abort_handle)
            .await
    }

    /// Start tracking a task, keeping `spec` to run it again after a restart.
    #[tracing::instrument(skip(self, task, spec), fields(model = %model))]
    pub async fn insert_running_with_spec(
        &self,
        task: String,
        session_key: Option<String>,
        model: String,
        account_id: Option<String>,
        preset: Option<String>,
        spec: Option<Value>,
        abort_handle: futures::future::AbortHandle,
    ) -> SpawnTask {
        let entry = SpawnTask {
            id: Uuid::new_v4().to_string(),
            task,
            session_key,
            status: SpawnTaskStatus::Running,
            model,
            account_id,
            preset,
            started_at: OffsetDateTime::now_utc(),
            finished_at: None,
            text: None,
            iterations: 0,
            tool_calls_made: 0,
            error: None,
            result_read: false,
            spec,
            attempts: 1,
        };
        self.tasks
            .write()
            .await
            .insert(entry.id.clone(), entry.clone());
        self.abort_handles
            .write()
            .await
            .insert(entry.id.clone(), abort_handle);
        self.save_and_notify(&entry).await;
        entry
    }

    /// Run a task again: after a restart interrupted it, or on request after
    /// it failed or was cancelled. Returns `None` when the task is unknown,
    /// still has a live run, or has no spec to run from.
    pub async fn restart(
        &self,
        id: &str,
        abort_handle: futures::future::AbortHandle,
    ) -> Option<SpawnTask> {
        let has_live_run = self.abort_handles.read().await.contains_key(id);
        if has_live_run {
            return None;
        }
        let mut tasks = self.tasks.write().await;
        let task = tasks.get_mut(id)?;
        if task.spec.is_none() || task.status == SpawnTaskStatus::Completed {
            return None;
        }
        // A task interrupted by a restart is still marked running; it keeps
        // its attempt count until this new run starts.
        task.attempts = task.attempts.saturating_add(1);
        task.status = SpawnTaskStatus::Running;
        task.finished_at = None;
        task.text = None;
        task.error = None;
        task.result_read = false;
        let snapshot = task.clone();
        drop(tasks);
        self.abort_handles
            .write()
            .await
            .insert(id.to_string(), abort_handle);
        self.save_and_notify(&snapshot).await;
        Some(snapshot)
    }

    /// Fail a task that cannot run again, keeping it for the parent to read.
    pub async fn fail(&self, id: &str, error: String) -> Option<SpawnTask> {
        let mut tasks = self.tasks.write().await;
        let task = tasks.get_mut(id)?;
        task.status = SpawnTaskStatus::Failed;
        task.finished_at = Some(OffsetDateTime::now_utc());
        task.error = Some(error);
        let snapshot = task.clone();
        drop(tasks);
        self.abort_handles.write().await.remove(id);
        self.save_and_notify(&snapshot).await;
        Some(snapshot)
    }

    #[tracing::instrument(skip(self, update))]
    pub async fn complete(&self, id: &str, update: SpawnTaskUpdate) {
        let mut tasks = self.tasks.write().await;
        let Some(task) = tasks.get_mut(id) else {
            return;
        };
        if task.status == SpawnTaskStatus::Cancelled {
            return;
        }
        task.status = if update.error.is_some() {
            SpawnTaskStatus::Failed
        } else {
            SpawnTaskStatus::Completed
        };
        task.finished_at = Some(OffsetDateTime::now_utc());
        task.text = update.text;
        task.iterations = update.iterations;
        task.tool_calls_made = update.tool_calls_made;
        task.error = update.error;
        let snapshot = task.clone();
        drop(tasks);

        self.abort_handles.write().await.remove(id);
        self.save_and_notify(&snapshot).await;
    }

    /// Note progress of a running task.
    pub async fn progress(&self, id: &str, iterations: usize, tool_calls_made: usize) {
        let mut tasks = self.tasks.write().await;
        let Some(task) = tasks.get_mut(id) else {
            return;
        };
        if task.status != SpawnTaskStatus::Running {
            return;
        }
        task.iterations = iterations;
        task.tool_calls_made = tool_calls_made;
        let snapshot = task.clone();
        drop(tasks);
        self.persist(&snapshot).await;
    }

    pub async fn cancel(&self, id: &str, session_key: Option<&str>) -> crate::Result<Value> {
        let task = self
            .get(id)
            .await
            .ok_or_else(|| Error::message(format!("spawn task not found: {id}")))?;
        task.assert_access(session_key)?;
        self.cancel_unchecked(id).await
    }

    /// Cancel without the session check, for the operator's UI.
    pub async fn cancel_unchecked(&self, id: &str) -> crate::Result<Value> {
        let now = OffsetDateTime::now_utc();
        self.cleanup_expired(now).await;
        let mut tasks = self.tasks.write().await;
        let task = tasks
            .get_mut(id)
            .ok_or_else(|| Error::message(format!("spawn task not found: {id}")))?;
        if task.status != SpawnTaskStatus::Running {
            let mut value = task.status_json(now);
            value["cancelled"] = false.into();
            return Ok(value);
        }

        task.status = SpawnTaskStatus::Cancelled;
        task.finished_at = Some(now);
        task.error = Some("cancelled by caller".to_string());
        let mut value = task.status_json(now);
        value["cancelled"] = true.into();
        let snapshot = task.clone();
        drop(tasks);

        if let Some(handle) = self.abort_handles.write().await.remove(id) {
            handle.abort();
        }
        self.save_and_notify(&snapshot).await;
        Ok(value)
    }

    /// A task by id, without the session check.
    pub async fn get(&self, id: &str) -> Option<SpawnTask> {
        self.tasks.read().await.get(id).cloned()
    }

    #[tracing::instrument(skip(self))]
    pub async fn status(&self, id: &str, session_key: Option<&str>) -> crate::Result<Value> {
        let now = OffsetDateTime::now_utc();
        self.cleanup_expired(now).await;
        let tasks = self.tasks.read().await;
        let task = tasks
            .get(id)
            .ok_or_else(|| Error::message(format!("spawn task not found: {id}")))?;
        task.assert_access(session_key)?;
        Ok(task.status_json(now))
    }

    #[tracing::instrument(skip(self))]
    pub async fn result(&self, id: &str, session_key: Option<&str>) -> crate::Result<Value> {
        let now = OffsetDateTime::now_utc();
        self.cleanup_expired(now).await;
        let mut tasks = self.tasks.write().await;
        let task = tasks
            .get_mut(id)
            .ok_or_else(|| Error::message(format!("spawn task not found: {id}")))?;
        task.assert_access(session_key)?;
        let newly_read = task.has_outcome() && !task.result_read;
        if newly_read {
            task.result_read = true;
        }
        let value = task.result_json(now);
        let snapshot = task.clone();
        drop(tasks);
        if newly_read {
            self.persist(&snapshot).await;
        }
        Ok(value)
    }

    /// Claim a finished task's outcome for announcing it, unless the parent
    /// already read it. Exactly one of `result` and this call gets it.
    pub async fn take_unread_outcome(&self, id: &str) -> Option<SpawnTask> {
        let mut tasks = self.tasks.write().await;
        let task = tasks.get_mut(id)?;
        if !task.has_outcome() || task.result_read {
            return None;
        }
        task.result_read = true;
        let snapshot = task.clone();
        drop(tasks);
        self.save_and_notify(&snapshot).await;
        Some(snapshot)
    }

    /// Finished tasks whose outcome never reached their parent session, for
    /// delivery after a restart.
    pub async fn undelivered(&self) -> Vec<SpawnTask> {
        self.tasks
            .read()
            .await
            .values()
            .filter(|task| task.has_outcome() && !task.result_read && task.session_key.is_some())
            .cloned()
            .collect()
    }

    pub async fn list(&self, session_key: Option<&str>) -> Vec<Value> {
        let now = OffsetDateTime::now_utc();
        self.list_tasks(session_key)
            .await
            .iter()
            .map(|task| task.status_json(now))
            .collect()
    }

    /// Tasks of one session, newest first.
    pub async fn list_tasks(&self, session_key: Option<&str>) -> Vec<SpawnTask> {
        let now = OffsetDateTime::now_utc();
        self.cleanup_expired(now).await;
        let tasks = self.tasks.read().await;
        let mut found: Vec<SpawnTask> = tasks
            .values()
            .filter(|task| task.session_key.as_deref() == session_key)
            .cloned()
            .collect();
        found.sort_by_key(|task| std::cmp::Reverse(task.started_at));
        found
    }

    /// Every task, newest first.
    pub async fn list_all(&self) -> Vec<SpawnTask> {
        let now = OffsetDateTime::now_utc();
        self.cleanup_expired(now).await;
        let mut found: Vec<SpawnTask> = self.tasks.read().await.values().cloned().collect();
        found.sort_by_key(|task| std::cmp::Reverse(task.started_at));
        found
    }

    async fn cleanup_expired(&self, now: OffsetDateTime) {
        if !self.should_cleanup(now) {
            return;
        }
        let mut tasks = self.tasks.write().await;
        let mut expired_ids = Vec::new();
        tasks.retain(|id, task| {
            let keep = !task.is_expired(now, &self.retention);
            if !keep {
                expired_ids.push(id.clone());
            }
            keep
        });
        drop(tasks);
        if expired_ids.is_empty() {
            return;
        }
        {
            let mut abort_handles = self.abort_handles.write().await;
            for id in &expired_ids {
                if let Some(handle) = abort_handles.remove(id) {
                    handle.abort();
                }
            }
        }
        if let Some(persistence) = &self.persistence
            && let Err(error) = persistence.delete(&expired_ids).await
        {
            warn!(%error, "could not delete expired delegated tasks");
        }

        #[cfg(feature = "metrics")]
        {
            use antre_metrics::{counter, spawn as spawn_metrics};
            counter!(spawn_metrics::TASKS_EXPIRED_TOTAL).increment(expired_ids.len() as u64);
        }
    }

    fn should_cleanup(&self, now: OffsetDateTime) -> bool {
        let mut last_cleanup = self
            .last_cleanup
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if last_cleanup.is_some_and(|last| last + self.retention.cleanup_interval > now) {
            return false;
        }
        *last_cleanup = Some(now);
        true
    }

    #[cfg(test)]
    pub(crate) fn last_cleanup(&self) -> Option<OffsetDateTime> {
        *self
            .last_cleanup
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn abort_handle() -> futures::future::AbortHandle {
        futures::future::AbortHandle::new_pair().0
    }

    async fn persistent_store() -> (SpawnTaskStore, DelegationStore) {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        sqlx::query(
            "INSERT INTO providers (id, kind, origin, created_at, updated_at) \
             VALUES ('kimi-code', 'builtin', 'builtin', 0, 0)",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO provider_accounts (id, provider_id, slug, credential, origin, position, \
             created_at, updated_at) \
             VALUES ('acc_work', 'kimi-code', 'work', 'api_key', 'ui', 0, 0, 0)",
        )
        .execute(&pool)
        .await
        .unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        let db = DelegationStore::new(pool);
        (SpawnTaskStore::default().with_persistence(db.clone()), db)
    }

    async fn insert(store: &SpawnTaskStore) -> SpawnTask {
        store
            .insert_running_with_spec(
                "summarize".into(),
                Some("main".into()),
                "mock".into(),
                Some("acc_work".into()),
                None,
                Some(serde_json::json!({"task": "summarize"})),
                abort_handle(),
            )
            .await
    }

    #[tokio::test]
    async fn running_tasks_come_back_after_a_restart_and_can_be_resumed() {
        let (store, db) = persistent_store().await;
        let task = insert(&store).await;
        store.progress(&task.id, 2, 1).await;
        store
            .record_event(&task.id, TranscriptEntry::Note {
                text: "started".into(),
            })
            .await;

        let restarted = SpawnTaskStore::default().with_persistence(db);
        let interrupted = restarted.hydrate().await;
        assert_eq!(interrupted.len(), 1);
        assert_eq!(interrupted[0].id, task.id);
        assert_eq!(interrupted[0].iterations, 2);
        assert_eq!(interrupted[0].spec, task.spec);
        assert_eq!(interrupted[0].account_id.as_deref(), Some("acc_work"));
        assert_eq!(restarted.transcript(&task.id, 10).await.len(), 1);

        let resumed = restarted.restart(&task.id, abort_handle()).await.unwrap();
        assert_eq!(resumed.attempts, 2);
        assert_eq!(resumed.status, SpawnTaskStatus::Running);
        assert!(
            restarted.restart(&task.id, abort_handle()).await.is_none(),
            "a task with a live run is not started twice"
        );
    }

    #[tokio::test]
    async fn outcomes_are_delivered_once_even_across_restarts() {
        let (store, db) = persistent_store().await;
        let task = insert(&store).await;
        store
            .complete(&task.id, SpawnTaskUpdate {
                text: Some("done".into()),
                iterations: 1,
                tool_calls_made: 0,
                error: None,
            })
            .await;

        let restarted = SpawnTaskStore::default().with_persistence(db.clone());
        assert!(restarted.hydrate().await.is_empty());
        assert_eq!(restarted.undelivered().await.len(), 1);
        assert!(restarted.take_unread_outcome(&task.id).await.is_some());

        let again = SpawnTaskStore::default().with_persistence(db);
        again.hydrate().await;
        assert!(again.undelivered().await.is_empty());
        assert!(again.take_unread_outcome(&task.id).await.is_none());
    }

    #[tokio::test]
    async fn failed_and_cancelled_tasks_can_run_again_but_completed_ones_cannot() {
        let (store, _db) = persistent_store().await;
        let task = insert(&store).await;
        store.cancel_unchecked(&task.id).await.unwrap();
        assert!(store.restart(&task.id, abort_handle()).await.is_some());
        store
            .complete(&task.id, SpawnTaskUpdate {
                text: Some("ok".into()),
                iterations: 1,
                tool_calls_made: 0,
                error: None,
            })
            .await;
        assert!(store.restart(&task.id, abort_handle()).await.is_none());

        let failed = store.fail(&task.id, "interrupted".into()).await.unwrap();
        assert_eq!(failed.status, SpawnTaskStatus::Failed);
    }

    #[tokio::test]
    async fn changes_are_reported() {
        let store = SpawnTaskStore::default();
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        store.set_on_change(Arc::new(move |task| {
            sink.lock().unwrap().push(task.status);
        }));
        let task = insert(&store).await;
        store.cancel_unchecked(&task.id).await.unwrap();
        assert_eq!(*seen.lock().unwrap(), vec![
            SpawnTaskStatus::Running,
            SpawnTaskStatus::Cancelled
        ]);
    }

    #[test]
    fn unix_ms_round_trips() {
        let now = OffsetDateTime::now_utc();
        let back = from_unix_ms(unix_ms(now));
        assert!((now - back).abs() < Duration::milliseconds(1));
    }
}
