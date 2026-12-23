//! Park a run whose providers are all out of quota and resume it after the
//! reset.
//!
//! When a run fails and one of its providers is out of quota or throttling,
//! the error broadcast and the channel message say when the run will be sent
//! again, the original `chat.send` parameters are persisted under
//! `data_dir()/chat/quota-waits.json`, and a task re-sends them at that time
//! plus a little jitter (with `_quota_resume`, so the stored user message is
//! not appended twice). A restart reloads the file and reschedules every wait.
//!
//! The next attempt is the earliest reset within `max_wait_hours`, or a try
//! before it when the reset is unknown or another provider only had a
//! transient error (see [`plan`]). Clients are never told a guessed reset.

mod errors;
mod plan;

use std::{
    collections::{BTreeMap, HashMap},
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
};

use {
    antre_agents::{model::AccountRef, provider_error::ProviderFailure},
    antre_config::schema::QuotaWaitConfig,
    serde::{Deserialize, Serialize},
    serde_json::Value,
    time::OffsetDateTime,
    tokio::task::AbortHandle,
    tracing::{info, warn},
};

use crate::runtime::ChatRuntime;

pub use errors::{ProviderReason, RefusalReason};
use errors::{refused_error, to_fix, waiting_error};
pub(crate) use {
    errors::run_error_text,
    plan::{NextAttempt, Probing, plan, retries_in_place},
};

/// Upper bound of the random delay added after a reset, so many parked runs
/// do not hit the provider in the same second.
const MAX_JITTER_SECS: u64 = 30;

/// Parameter flag telling `chat.send` it is resuming a parked run.
pub const RESUME_FLAG: &str = "_quota_resume";

/// Parameter carrying, from one attempt to the next, how long and how often a
/// run has been tried without a known reset (a [`Probing`]).
pub const PROBING: &str = "_quota_probing";

/// Parameter flag telling `chat.send` that the person asked to try a parked
/// run now: it re-tests the limited accounts like a message they sent.
pub const RETRY_NOW: &str = "_quota_retry_now";

/// A parked run, as persisted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "StoredWait")]
pub struct QuotaWait {
    pub session_key: String,
    pub provider: String,
    /// The account out of quota, when the provider has stored ones.
    pub account: Option<AccountRef>,
    /// When the run is sent again.
    #[serde(with = "time::serde::rfc3339")]
    pub resume_at: OffsetDateTime,
    /// When the provider's quota resets, if it said so.
    #[serde(with = "time::serde::rfc3339::option")]
    pub resets_at: Option<OffsetDateTime>,
    /// Problems of other providers that only the user can fix.
    pub to_fix: Vec<ProviderReason>,
    /// The `chat.send` parameters to replay. Their shape is the RPC's own.
    pub params: Value,
}

/// [`QuotaWait`] as read: older files only have `resets_at`.
#[derive(Deserialize)]
struct StoredWait {
    session_key: String,
    provider: String,
    #[serde(default)]
    account: Option<AccountRef>,
    #[serde(default, with = "time::serde::rfc3339::option")]
    resume_at: Option<OffsetDateTime>,
    #[serde(default, with = "time::serde::rfc3339::option")]
    resets_at: Option<OffsetDateTime>,
    #[serde(default)]
    to_fix: Vec<ProviderReason>,
    params: Value,
}

impl From<StoredWait> for QuotaWait {
    fn from(stored: StoredWait) -> Self {
        Self {
            session_key: stored.session_key,
            provider: stored.provider,
            account: stored.account,
            resume_at: stored
                .resume_at
                .or(stored.resets_at)
                .unwrap_or_else(OffsetDateTime::now_utc),
            resets_at: stored.resets_at,
            to_fix: stored.to_fix,
            params: stored.params,
        }
    }
}

#[derive(Default)]
struct Registry {
    config: QuotaWaitConfig,
    store_path: Option<PathBuf>,
    /// Failures noted while a run errored, picked up by `chat.send`.
    run_failures: HashMap<String, (ProviderFailure, NextAttempt)>,
    /// Runs that are themselves a try without a known reset.
    probing: HashMap<String, Probing>,
    waits: HashMap<String, (QuotaWait, Option<AbortHandle>)>,
}

fn registry() -> &'static Mutex<Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}

fn with_registry<R>(f: impl FnOnce(&mut Registry) -> R) -> R {
    let mut guard = registry().lock().unwrap_or_else(|e| e.into_inner());
    f(&mut guard)
}

/// Install the config and the persistence file (`None` keeps waits in
/// memory only, as in tests).
pub fn configure(config: QuotaWaitConfig, store_path: Option<PathBuf>) {
    with_registry(|registry| {
        registry.config = config;
        registry.store_path = store_path;
    });
}

/// Note a typed failure for a run; returns the next attempt when the run
/// will wait.
pub(crate) fn note_failure(run_id: &str, failure: &ProviderFailure) -> Option<NextAttempt> {
    crate::plan_limits::record(failure);
    let now = OffsetDateTime::now_utc();
    with_registry(|registry| {
        let probing = registry.probing.get(run_id).copied();
        let next = plan(failure, &registry.config, probing, now)?;
        registry
            .run_failures
            .insert(run_id.to_string(), (failure.clone(), next));
        Some(next)
    })
}

/// What the registry keeps about a run while it executes, dropped with it.
pub(crate) struct RunScope {
    run_id: String,
}

impl RunScope {
    pub(crate) fn new(run_id: &str, params: &Value) -> Self {
        let probing = params
            .get(PROBING)
            .filter(|_| is_resume(params))
            .and_then(|probing| Probing::deserialize(probing).ok());
        if let Some(probing) = probing {
            with_registry(|registry| registry.probing.insert(run_id.to_string(), probing));
        }
        Self {
            run_id: run_id.to_string(),
        }
    }
}

impl Drop for RunScope {
    fn drop(&mut self) {
        with_registry(|registry| {
            registry.probing.remove(&self.run_id);
            registry.run_failures.remove(&self.run_id);
        });
    }
}

/// The error object for a failed run: the waiting card when the failure is
/// worth waiting for, a readable one for other refusals, else `fallback()`.
pub(crate) fn error_obj_for_run(
    run_id: &str,
    failure: Option<&ProviderFailure>,
    fallback: impl FnOnce() -> Value,
) -> Value {
    let timezone = crate::types::default_user_prompt_timezone();
    let Some(failure) = failure else {
        return fallback();
    };
    // An account pool leads with its last account's error: let a limit lead.
    let settled;
    let failure = if failure.chain.is_empty() {
        failure
    } else {
        settled = ProviderFailure::from_refusals(failure.chain.clone(), failure.message.clone());
        &settled
    };
    if let Some(next) = note_failure(run_id, failure) {
        return waiting_error(failure, next, timezone.as_deref());
    }
    let Some(mut error) = refused_error(failure, timezone.as_deref()) else {
        let mut error = fallback();
        if let (Some(account), Some(fields)) = (&failure.account, error.as_object_mut()) {
            fields.insert("account".into(), serde_json::json!(account));
        }
        return error;
    };
    // The model picker greys out a model its provider says it does not have.
    let parsed = fallback();
    if parsed["type"] == "unsupported_model" {
        error["type"] = parsed["type"].clone();
    }
    error
}

/// The typed failure inside an agent run error, if any.
#[must_use]
pub(crate) fn run_error_failure(
    error: &antre_agents::runner::AgentRunError,
) -> Option<&ProviderFailure> {
    match error {
        antre_agents::runner::AgentRunError::Other(error) => ProviderFailure::find(error),
        antre_agents::runner::AgentRunError::ContextWindowExceeded(_) => None,
    }
}

fn persist(registry: &Registry) {
    let Some(path) = &registry.store_path else {
        return;
    };
    let waits: Vec<&QuotaWait> = registry.waits.values().map(|(wait, _)| wait).collect();
    let result = serde_json::to_vec_pretty(&waits)
        .map_err(std::io::Error::other)
        .and_then(|bytes| {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let tmp = path.with_extension("tmp");
            std::fs::write(&tmp, bytes)?;
            std::fs::rename(&tmp, path)
        });
    if let Err(error) = result {
        warn!(%error, path = %path.display(), "failed to persist quota waits");
    }
}

fn jitter() -> std::time::Duration {
    use rand::RngExt as _;
    std::time::Duration::from_millis(rand::rng().random_range(0..=MAX_JITTER_SECS * 1000))
}

fn schedule(state: Arc<dyn ChatRuntime>, wait: QuotaWait) -> AbortHandle {
    schedule_after(state, wait, jitter())
}

fn schedule_after(
    state: Arc<dyn ChatRuntime>,
    wait: QuotaWait,
    jitter: std::time::Duration,
) -> AbortHandle {
    tracing::debug!(session = %wait.session_key, resume_at = %wait.resume_at, "scheduling quota resume");
    tokio::spawn(async move {
        let delay = std::time::Duration::try_from(wait.resume_at - OffsetDateTime::now_utc())
            .unwrap_or_default();
        tokio::time::sleep(delay + jitter).await;
        if !with_registry(|registry| is_current(registry, &wait)) {
            return;
        }
        info!(session = %wait.session_key, provider = %wait.provider, "resuming parked run");
        // The wait stays registered until the resume is admitted, so the
        // session's lane is never open in between for a newer message to
        // start first.
        let result = state.chat_service().await.send(wait.params.clone()).await;
        with_registry(|registry| {
            if is_current(registry, &wait) {
                registry.waits.remove(&wait.session_key);
                persist(registry);
            }
        });
        if let Err(error) = result {
            warn!(session = %wait.session_key, %error, "resuming parked run failed");
            state
                .broadcast("chat", cancelled_event(&wait.session_key))
                .await;
        }
    })
    .abort_handle()
}

/// `true` while `wait` is still the session's registered wait (not
/// cancelled, not replaced by a newer park).
fn is_current(registry: &Registry, wait: &QuotaWait) -> bool {
    registry
        .waits
        .get(&wait.session_key)
        .is_some_and(|(current, _)| current == wait)
}

/// `{provider, account, resetsAt, nextAttemptAt, reasons}` as session payloads carry
/// it: epoch milliseconds, and `resetsAt` is `null` when unknown.
#[must_use]
pub fn summary_json(wait: &QuotaWait) -> Value {
    serde_json::json!({
        "provider": wait.provider,
        "account": wait.account,
        "resetsAt": wait.resets_at.map(|at| at.unix_timestamp() * 1000),
        "nextAttemptAt": wait.resume_at.unix_timestamp() * 1000,
        "reasons": wait.to_fix,
    })
}

/// The `chat` event telling clients a session's run is parked on a quota. A resumed run's own events, or `quota_wait_cancelled`, end it.
#[must_use]
pub(crate) fn waiting_event(wait: &QuotaWait) -> Value {
    let mut event = summary_json(wait);
    if let Some(object) = event.as_object_mut() {
        object.insert("sessionKey".into(), Value::String(wait.session_key.clone()));
        object.insert("state".into(), Value::String("quota_wait".into()));
    }
    event
}

/// The `chat` event ending a session's wait without a resumed run.
#[must_use]
pub(crate) fn cancelled_event(session_key: &str) -> Value {
    serde_json::json!({
        "sessionKey": session_key,
        "state": "quota_wait_cancelled",
    })
}

/// Park the run noted under `run_id`: persist its parameters, schedule the
/// resume and tell clients. Returns `false` when the run was not waiting.
pub(crate) async fn park_noted_run(
    state: &Arc<dyn ChatRuntime>,
    run_id: &str,
    session_key: &str,
    params: &Value,
) -> bool {
    let Some((failure, next)) = with_registry(|registry| registry.run_failures.remove(run_id))
    else {
        return false;
    };
    let mut params = params.clone();
    if let Some(object) = params.as_object_mut() {
        object.insert(RESUME_FLAG.into(), Value::Bool(true));
        object.insert(
            "_session_key".into(),
            Value::String(session_key.to_string()),
        );
        object.remove(PROBING);
        object.remove(RETRY_NOW);
        if let Some(probing) = next.probing {
            object.insert(PROBING.into(), serde_json::json!(probing));
        }
    }
    let wait = QuotaWait {
        session_key: session_key.to_string(),
        to_fix: to_fix(&failure),
        provider: failure.provider,
        account: failure.account,
        resume_at: next.at,
        resets_at: next.resets_at,
        params,
    };
    let handle = schedule(Arc::clone(state), wait.clone());
    let event = waiting_event(&wait);
    with_registry(|registry| {
        if let Some((_, Some(previous))) = registry
            .waits
            .insert(session_key.to_string(), (wait, Some(handle)))
        {
            previous.abort();
        }
        persist(registry);
    });
    state.broadcast("chat", event).await;
    true
}

/// Send a session's parked run now, as the person asked: it re-tests the
/// accounts held back by a limit. Returns the wait as it now stands, `None`
/// when nothing was waiting.
pub(crate) fn resume_now(state: &Arc<dyn ChatRuntime>, session_key: &str) -> Option<QuotaWait> {
    with_registry(|registry| {
        let (wait, handle) = registry.waits.get_mut(session_key)?;
        if let Some(handle) = handle.take() {
            handle.abort();
        }
        wait.resume_at = OffsetDateTime::now_utc();
        if let Some(object) = wait.params.as_object_mut() {
            object.insert(RETRY_NOW.into(), Value::Bool(true));
        }
        let wait = wait.clone();
        *handle = Some(schedule_after(
            Arc::clone(state),
            wait.clone(),
            std::time::Duration::ZERO,
        ));
        persist(registry);
        Some(wait)
    })
}

/// Cancel a session's parked run. Returns `true` when one was waiting.
pub fn cancel(session_key: &str) -> bool {
    with_registry(|registry| {
        let Some((_, handle)) = registry.waits.remove(session_key) else {
            return false;
        };
        if let Some(handle) = handle {
            handle.abort();
        }
        persist(registry);
        true
    })
}

/// The parked run of a session, for the UI after a reload.
#[must_use]
pub fn pending(session_key: &str) -> Option<QuotaWait> {
    with_registry(|registry| {
        registry
            .waits
            .get(session_key)
            .map(|(wait, _)| wait.clone())
    })
}

/// A provider, or one of its accounts, out of quota until `resets_at`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderReset {
    pub provider: String,
    pub account: Option<AccountRef>,
    pub resets_at: OffsetDateTime,
}

/// Provider accounts out of quota, with the earliest reset among their parked
/// runs. One whose reset is unknown is left out.
#[must_use]
pub fn provider_resets() -> Vec<ProviderReset> {
    with_registry(|registry| {
        let mut resets: BTreeMap<_, ProviderReset> = BTreeMap::new();
        for (wait, _) in registry.waits.values() {
            let Some(reset) = wait.resets_at else {
                continue;
            };
            resets
                .entry((
                    wait.provider.clone(),
                    wait.account.as_ref().map(|account| account.id.clone()),
                ))
                .and_modify(|known| known.resets_at = known.resets_at.min(reset))
                .or_insert_with(|| ProviderReset {
                    provider: wait.provider.clone(),
                    account: wait.account.clone(),
                    resets_at: reset,
                });
        }
        resets.into_values().collect()
    })
}

/// Reload persisted waits after a restart and schedule them again.
pub fn restore(state: &Arc<dyn ChatRuntime>) {
    let Some(path) = with_registry(|registry| registry.store_path.clone()) else {
        return;
    };
    let waits: Vec<QuotaWait> = match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            warn!(%error, path = %path.display(), "ignoring unreadable quota waits");
            Vec::new()
        }),
        Err(_) => Vec::new(),
    };
    for wait in waits {
        info!(session = %wait.session_key, resume_at = %wait.resume_at, "restoring parked run");
        let handle = schedule(Arc::clone(state), wait.clone());
        with_registry(|registry| {
            registry
                .waits
                .insert(wait.session_key.clone(), (wait, Some(handle)));
        });
    }
}

/// A resumed run replays the user message persisted by the failed turn, so
/// it is taken off the loaded history (the runner adds it back as the
/// current message).
pub(crate) fn drop_resumed_user_message(history: &mut Vec<Value>) {
    if history
        .last()
        .and_then(|message| message.get("role"))
        .and_then(Value::as_str)
        == Some("user")
    {
        history.pop();
    }
}

/// `true` when `params` resume a parked run.
#[must_use]
pub(crate) fn is_resume(params: &Value) -> bool {
    params.get(RESUME_FLAG).and_then(Value::as_bool) == Some(true)
}

/// `true` when `params` resume a parked run the person asked to try now.
#[must_use]
pub(crate) fn is_retry_now(params: &Value) -> bool {
    is_resume(params) && params.get(RETRY_NOW).and_then(Value::as_bool) == Some(true)
}

/// `true` when the run of `params` tries the accounts held back by a limit:
/// a person sent it. A quota resume replays their params, but no person is
/// there unless they asked to try it now.
#[must_use]
pub(crate) fn retests_limits(params: &Value) -> bool {
    params
        .get(crate::params::USER_SENT)
        .and_then(Value::as_bool)
        == Some(true)
        && (!is_resume(params) || is_retry_now(params))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        antre_agents::provider_error::{ProviderError, QuotaWindow},
        time::macros::datetime,
    };

    fn quota(resets_at: Option<OffsetDateTime>) -> ProviderFailure {
        ProviderFailure::new(
            ProviderError::QuotaExhausted {
                resets_at,
                window: QuotaWindow::Rolling5h,
            },
            "zai-code",
            "Usage limit reached",
        )
    }

    #[test]
    fn each_provider_reports_its_earliest_reset() {
        let wait = |session: &str, resets_at| QuotaWait {
            session_key: session.into(),
            provider: "resets-test-provider".into(),
            account: None,
            resume_at: resets_at,
            resets_at: Some(resets_at),
            to_fix: Vec::new(),
            params: Value::Null,
        };
        let later = datetime!(2026-11-27 18:00 UTC);
        let sooner = datetime!(2026-11-27 15:00 UTC);
        with_registry(|registry| {
            let guess = QuotaWait {
                resets_at: None,
                ..wait("resets-c", datetime!(2026-11-27 12:15 UTC))
            };
            for wait in [wait("resets-a", later), wait("resets-b", sooner), guess] {
                registry
                    .waits
                    .insert(wait.session_key.clone(), (wait, None));
            }
        });
        let mine = || {
            provider_resets()
                .into_iter()
                .filter(|reset| reset.provider == "resets-test-provider")
                .map(|reset| reset.resets_at)
                .collect::<Vec<_>>()
        };
        let resets = mine();
        assert!(cancel("resets-a"));
        assert!(cancel("resets-b"));
        assert!(cancel("resets-c"));
        assert_eq!(resets, vec![sooner]);
        assert!(mine().is_empty());
    }

    #[test]
    fn waits_stored_by_an_older_version_have_a_known_reset() {
        let wait: QuotaWait = serde_json::from_str(
            r#"{"session_key":"s","provider":"p","resets_at":"2026-11-27T15:00:00Z","params":{}}"#,
        )
        .unwrap();
        assert_eq!(wait.resume_at, datetime!(2026-11-27 15:00 UTC));
        assert_eq!(wait.resets_at, Some(wait.resume_at));
        assert_eq!(wait.account, None);
        let guess = QuotaWait {
            resets_at: None,
            ..wait
        };
        let stored = serde_json::to_string(&guess).unwrap();
        assert_eq!(serde_json::from_str::<QuotaWait>(&stored).unwrap(), guess);
    }

    #[test]
    fn error_obj_for_run_falls_back_without_a_waitable_failure() {
        let fallback = || serde_json::json!({ "type": "fallback" });
        assert_eq!(
            error_obj_for_run("run-a", None, fallback)["type"],
            "fallback"
        );
        let auth = ProviderFailure::new(ProviderError::Auth, "p", "denied");
        assert_eq!(
            error_obj_for_run("run-b", Some(&auth), fallback)["type"],
            "fallback"
        );
        let soon = OffsetDateTime::now_utc() + time::Duration::hours(1);
        let waiting = error_obj_for_run("run-c", Some(&quota(Some(soon))), fallback);
        assert_eq!(waiting["type"], "quota_wait");
        let mut unsupported = ProviderFailure::new(ProviderError::Other, "p", "raw");
        unsupported.chain = unsupported.refusals();
        let error = error_obj_for_run("run-d", Some(&unsupported), fallback);
        assert_eq!(error["type"], "providers_failed");
        let error = error_obj_for_run(
            "run-e",
            Some(&unsupported),
            || serde_json::json!({ "type": "unsupported_model", "detail": "raw" }),
        );
        assert_eq!(error["type"], "unsupported_model");
        assert!(!error.to_string().contains("raw"));
    }

    #[test]
    fn waiting_and_cancelled_events_name_the_session() {
        let wait = QuotaWait {
            session_key: "s9".into(),
            provider: "kimi-code".into(),
            account: Some(AccountRef {
                id: "acc_work".into(),
                slug: "work".into(),
                label: "Work".into(),
            }),
            resume_at: OffsetDateTime::from_unix_timestamp(1_800_000_000).unwrap(),
            resets_at: Some(OffsetDateTime::from_unix_timestamp(1_800_000_000).unwrap()),
            to_fix: vec![ProviderReason {
                provider: "openai".into(),
                account: None,
                reason: RefusalReason::Auth,
            }],
            params: Value::Null,
        };
        assert_eq!(
            summary_json(&wait),
            serde_json::json!({
                "provider": "kimi-code",
                "account": { "id": "acc_work", "slug": "work", "label": "Work" },
                "resetsAt": 1_800_000_000_000_i64,
                "nextAttemptAt": 1_800_000_000_000_i64,
                "reasons": [{ "provider": "openai", "account": null, "reason": "auth" }],
            })
        );
        let guess = QuotaWait {
            resets_at: None,
            ..wait.clone()
        };
        assert_eq!(summary_json(&guess)["resetsAt"], Value::Null);
        let event = waiting_event(&wait);
        assert_eq!(event["state"], "quota_wait");
        assert_eq!(event["sessionKey"], "s9");
        assert_eq!(event["resetsAt"], 1_800_000_000_000_i64);
        assert_eq!(
            cancelled_event("s9"),
            serde_json::json!({ "sessionKey": "s9", "state": "quota_wait_cancelled" })
        );
    }

    #[test]
    fn resume_flag_detection() {
        assert!(is_resume(&serde_json::json!({ RESUME_FLAG: true })));
        assert!(!is_resume(&serde_json::json!({ "text": "hi" })));
    }

    #[test]
    fn resumed_history_drops_only_a_trailing_user_message() {
        let mut history = vec![
            serde_json::json!({"role": "user", "content": "a"}),
            serde_json::json!({"role": "assistant", "content": "b"}),
            serde_json::json!({"role": "user", "content": "c"}),
        ];
        drop_resumed_user_message(&mut history);
        assert_eq!(history.len(), 2);
        drop_resumed_user_message(&mut history);
        assert_eq!(history.len(), 2);
    }

    #[test]
    fn cancel_and_pending_without_waits() {
        assert!(!cancel("no-such-session"));
        assert!(pending("no-such-session").is_none());
    }

    /// Records every replayed `chat.send`.
    #[derive(Default)]
    struct RecordingChat {
        sent: Mutex<Vec<Value>>,
        /// Whether the session still showed a parked run when the resume
        /// was sent (it must, so no newer turn could start first).
        parked_at_send: Mutex<Vec<bool>>,
    }

    #[async_trait::async_trait]
    impl antre_service_traits::ChatService for RecordingChat {
        async fn send(&self, params: Value) -> antre_service_traits::ServiceResult {
            let session = params["_session_key"].as_str().unwrap_or_default();
            self.parked_at_send
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(pending(session).is_some());
            self.sent
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(params);
            Ok(Value::Null)
        }

        async fn abort(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn cancel_queued(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn history(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn inject(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn clear(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn compact(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn context(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn raw_prompt(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }

        async fn full_context(&self, _: Value) -> antre_service_traits::ServiceResult {
            Ok(Value::Null)
        }
    }

    fn sent(chat: &RecordingChat) -> Vec<Value> {
        chat.sent.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn stored(path: &std::path::Path) -> Vec<QuotaWait> {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    #[test]
    fn only_a_person_retests_the_limits() {
        let user = crate::params::USER_SENT;
        for (params, retests) in [
            (serde_json::json!({ "text": "hi" }), false),
            (serde_json::json!({ "text": "hi", user: true }), true),
            (serde_json::json!({ user: true, RESUME_FLAG: true }), false),
            (
                serde_json::json!({ user: true, RESUME_FLAG: true, RETRY_NOW: true }),
                true,
            ),
            (
                serde_json::json!({ RESUME_FLAG: true, RETRY_NOW: true }),
                false,
            ),
        ] {
            assert_eq!(retests_limits(&params), retests, "{params}");
        }
    }

    /// One test, because the registry is process-wide: park, resume after a
    /// simulated reset, cancel, and restore after a restart.
    #[tokio::test(start_paused = true)]
    async fn parked_runs_resume_cancel_and_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("chat").join("quota-waits.json");
        configure(QuotaWaitConfig::default(), Some(path.clone()));
        let chat = Arc::new(RecordingChat::default());
        let runtime = Arc::new(crate::test_runtime::TestRuntime::new(chat.clone()));
        let state: Arc<dyn ChatRuntime> = runtime.clone();
        let params = serde_json::json!({ "text": "hello", "_session_key": "s1" });

        // Park: the run is persisted and resumes after the reset.
        let failure = quota(Some(OffsetDateTime::now_utc() + time::Duration::minutes(2)));
        assert!(note_failure("run-1", &failure).is_some());
        assert!(park_noted_run(&state, "run-1", "s1", &params).await);
        assert!(!park_noted_run(&state, "run-1", "s1", &params).await);
        let events = runtime.broadcasts_on("chat");
        assert_eq!(events.len(), 1, "one waiting event per park");
        assert_eq!(events[0]["state"], "quota_wait");
        assert_eq!(events[0]["sessionKey"], "s1");
        assert_eq!(events[0]["provider"], "zai-code");
        assert_eq!(
            events[0]["resetsAt"],
            pending("s1").map_or(0, |wait| wait.resume_at.unix_timestamp() * 1000)
        );
        assert_eq!(
            pending("s1").map(|wait| wait.provider),
            Some("zai-code".to_string())
        );
        assert_eq!(stored(&path).len(), 1);
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        assert!(sent(&chat).is_empty(), "resumed before the reset");
        tokio::time::sleep(std::time::Duration::from_secs(120)).await;
        let replayed = sent(&chat);
        assert_eq!(replayed.len(), 1);
        assert!(is_resume(&replayed[0]));
        assert_eq!(replayed[0]["text"], "hello");
        assert_eq!(*chat.parked_at_send.lock().unwrap(), vec![true]);
        assert!(pending("s1").is_none());
        assert!(stored(&path).is_empty());

        // Unknown reset: the next attempt says when the waiting started, so
        // a repeated refusal keeps the same deadline.
        assert!(note_failure("run-probe", &quota(None)).is_some());
        assert!(park_noted_run(&state, "run-probe", "s4", &params).await);
        let parked = pending("s4").unwrap();
        assert!(parked.resets_at.is_none());
        let since = parked.params[PROBING]["since"].clone();
        assert!(since.is_i64());
        assert!(cancel("s4"));
        {
            let _scope = RunScope::new("run-probe-2", &parked.params);
            let next = note_failure("run-probe-2", &quota(None)).unwrap();
            assert!(next.repeat);
            assert!(park_noted_run(&state, "run-probe-2", "s4", &parked.params).await);
            let probing = pending("s4").unwrap().params[PROBING].clone();
            assert_eq!(
                probing,
                serde_json::json!({ "since": since, "attempts": 2 })
            );
            assert!(cancel("s4"));
        }
        // A known reset afterwards starts from a clean slate, and a run that
        // ends leaves nothing behind.
        {
            let _scope = RunScope::new("run-probe-3", &parked.params);
            let reset = OffsetDateTime::now_utc() + time::Duration::minutes(5);
            note_failure("run-probe-3", &quota(Some(reset)));
            assert!(park_noted_run(&state, "run-probe-3", "s4", &parked.params).await);
            assert!(pending("s4").unwrap().params.get(PROBING).is_none());
            assert!(cancel("s4"));
            note_failure("run-probe-3", &quota(None));
        }
        assert!(!park_noted_run(&state, "run-probe-3", "s4", &params).await);

        // Cancel: nothing is replayed.
        let failure = quota(Some(OffsetDateTime::now_utc() + time::Duration::minutes(5)));
        note_failure("run-2", &failure);
        assert!(park_noted_run(&state, "run-2", "s2", &params).await);
        assert!(cancel("s2"));
        tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        assert_eq!(sent(&chat).len(), 1);
        assert!(stored(&path).is_empty());

        // Restart: a wait written by a previous process is rescheduled; one
        // whose reset already passed resumes right away (plus jitter).
        let leftover = QuotaWait {
            session_key: "s3".into(),
            provider: "kimi-code".into(),
            account: Some(AccountRef {
                id: "acc_work".into(),
                slug: "work".into(),
                label: "Work".into(),
            }),
            resume_at: OffsetDateTime::now_utc() - time::Duration::minutes(1),
            resets_at: None,
            to_fix: Vec::new(),
            params: serde_json::json!({ "text": "again", RESUME_FLAG: true }),
        };
        std::fs::write(&path, serde_json::to_vec(&vec![leftover]).unwrap()).unwrap();
        restore(&state);
        assert!(pending("s3").is_some());
        tokio::time::sleep(std::time::Duration::from_secs(MAX_JITTER_SECS + 1)).await;
        let replayed = sent(&chat);
        assert_eq!(replayed.len(), 2);
        assert_eq!(replayed[1]["text"], "again");
        assert!(stored(&path).is_empty());

        // Try now: sent at once, without the jitter, and marked so that it
        // re-tests the limited accounts; parked again, it waits as before.
        let failure = quota(Some(
            OffsetDateTime::now_utc() + time::Duration::minutes(30),
        ));
        assert!(note_failure("run-5", &failure).is_some());
        assert!(park_noted_run(&state, "run-5", "s5", &params).await);
        assert!(resume_now(&state, "missing").is_none());
        let now = resume_now(&state, "s5").unwrap();
        assert!(is_retry_now(&now.params));
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        let replayed = sent(&chat);
        assert_eq!(replayed.len(), 3);
        assert!(is_retry_now(&replayed[2]));
        assert!(note_failure("run-6", &failure).is_some());
        assert!(park_noted_run(&state, "run-6", "s5", &replayed[2]).await);
        assert!(!is_retry_now(&pending("s5").unwrap().params));
        assert!(cancel("s5"));
    }
}
