//! Running loops: one timer per session that sends the loop's prompt as a
//! turn when it is due and the session is free.
//!
//! Every change to a loop (start, wakeup, stop) bumps the session's
//! generation and starts a fresh timer; an older timer sees the bump and
//! leaves. A self-paced run that ends without a `schedule_wakeup` call keeps
//! its generation, which is how the timer knows the agent did not ask to run
//! again.

use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, LazyLock, Mutex, OnceLock},
    time::Duration,
};

use {
    serde_json::json,
    tracing::{debug, info, warn},
};

use {
    super::{
        command::describe_duration,
        store::{LoopStore, SessionLoop},
    },
    crate::{
        broadcast::{BroadcastOpts, broadcast},
        state::GatewayState,
    },
};

/// Event the web UI listens to for loop changes.
pub(crate) const UPDATED_EVENT: &str = "loop.updated";
/// A loop ends this long after it was started.
const LIFETIME: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const IDLE_POLL: Duration = Duration::from_secs(1);
/// How long a sent run may take to show up as running.
const RUN_START_WAIT: Duration = Duration::from_secs(30);
/// Delay before a self-paced loop interrupted by a restart runs again.
const RESUME_DELAY: Duration = Duration::from_secs(60);

static STORE: OnceLock<LoopStore> = OnceLock::new();
static STATE: OnceLock<Arc<GatewayState>> = OnceLock::new();
static GENERATIONS: LazyLock<Mutex<HashMap<String, u64>>> = LazyLock::new(Default::default);

pub(crate) fn now_ms() -> i64 {
    let now = time::OffsetDateTime::now_utc();
    i64::try_from(now.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

fn millis(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

fn store() -> Result<&'static LoopStore, String> {
    STORE
        .get()
        .ok_or_else(|| "loops are not available".to_string())
}

/// Load the saved loops and start their timers. Runs once the chat service
/// exists.
pub(crate) fn install(state: &Arc<GatewayState>, data_dir: &Path) {
    if STORE
        .set(LoopStore::load(data_dir.join("loops.json")))
        .is_err()
    {
        return;
    }
    let _ = STATE.set(Arc::clone(state));
    let Ok(store) = store() else {
        return;
    };
    for entry in store.all() {
        if entry.next_at.is_none() {
            store.update(&entry.session_key, |entry| {
                entry.next_at = Some(now_ms() + millis(RESUME_DELAY));
            });
        }
        info!(session = %entry.session_key, "loop resumed after restart");
        schedule(&entry.session_key);
    }
}

fn bump(session_key: &str) -> u64 {
    let mut generations = GENERATIONS.lock().unwrap_or_else(|e| e.into_inner());
    let generation = generations.entry(session_key.to_string()).or_default();
    *generation += 1;
    *generation
}

fn current(session_key: &str) -> u64 {
    GENERATIONS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(session_key)
        .copied()
        .unwrap_or_default()
}

fn announce(session_key: &str, entry: Option<&SessionLoop>) {
    let Some(state) = STATE.get().map(Arc::clone) else {
        return;
    };
    let payload = json!({ "sessionKey": session_key, "loop": entry });
    tokio::spawn(async move {
        broadcast(&state, UPDATED_EVENT, payload, BroadcastOpts::default()).await;
    });
}

/// Start a fresh timer for the session's loop.
fn schedule(session_key: &str) {
    let generation = bump(session_key);
    if STATE.get().is_none() {
        return;
    }
    let key = session_key.to_string();
    tokio::spawn(async move { run_timer(key, generation).await });
}

pub(crate) fn get(session_key: &str) -> Result<Option<SessionLoop>, String> {
    Ok(store()?.get(session_key))
}

/// Start (or replace) the session's loop; its first run is due now.
pub(crate) fn start(
    session_key: &str,
    prompt: &str,
    interval: Option<Duration>,
) -> Result<SessionLoop, String> {
    let now = now_ms();
    let entry = SessionLoop {
        session_key: session_key.to_string(),
        prompt: prompt.to_string(),
        interval_secs: interval.map(|interval| interval.as_secs()),
        next_at: Some(now),
        iterations: 0,
        created_at: now,
        expires_at: now + millis(LIFETIME),
        reason: None,
    };
    store()?.put(entry.clone());
    info!(session = session_key, interval = ?interval, "loop started");
    announce(session_key, Some(&entry));
    schedule(session_key);
    Ok(entry)
}

/// End the session's loop. `None` when it had none.
pub(crate) fn stop(session_key: &str) -> Result<Option<SessionLoop>, String> {
    let removed = store()?.remove(session_key);
    bump(session_key);
    if removed.is_some() {
        info!(session = session_key, "loop stopped");
        announce(session_key, None);
    }
    Ok(removed)
}

/// Run the loop again after `delay` (the agent's `schedule_wakeup`).
pub(crate) fn wakeup(
    session_key: &str,
    delay: Duration,
    reason: Option<String>,
) -> Result<SessionLoop, String> {
    let entry = store()?
        .update(session_key, |entry| {
            entry.next_at = Some(now_ms() + millis(delay));
            entry.reason = reason;
        })
        .ok_or_else(|| "no /loop is running in this session".to_string())?;
    announce(session_key, Some(&entry));
    schedule(session_key);
    Ok(entry)
}

/// The turn a loop run sends.
pub(crate) fn turn_text(entry: &SessionLoop) -> String {
    let note = match entry.interval_secs {
        Some(seconds) => format!(
            "[/loop run {n}, every {every}. The user set this loop up; this is not a new \
             message from them. When the work is finished for good, end the loop with \
             schedule_wakeup stop: true.]",
            n = entry.iterations,
            every = describe_duration(Duration::from_secs(seconds)),
        ),
        None => format!(
            "[/loop run {n}, self-paced. The user set this loop up; this is not a new message \
             from them. To run again later, call schedule_wakeup with delay_secs (60 to 86400) \
             and a short reason, picked from how fast what you are waiting on changes. Without \
             that call the loop ends after this turn; call it with stop: true to end it now.]",
            n = entry.iterations,
        ),
    };
    format!("{}\n\n{note}", entry.prompt)
}

async fn session_busy(state: &GatewayState, session_key: &str) -> bool {
    state
        .chat()
        .active_session_keys()
        .await
        .iter()
        .any(|key| key == session_key)
}

async fn run_timer(session_key: String, generation: u64) {
    let (Some(state), Ok(store)) = (STATE.get().map(Arc::clone), store()) else {
        return;
    };
    loop {
        if current(&session_key) != generation {
            return;
        }
        let Some(entry) = store.get(&session_key) else {
            return;
        };
        let now = now_ms();
        if now >= entry.expires_at {
            info!(session = %session_key, "loop expired");
            let _ = stop(&session_key);
            return;
        }
        let Some(next_at) = entry.next_at else {
            return;
        };
        if next_at > now {
            let wait = next_at.min(entry.expires_at) - now;
            tokio::time::sleep(Duration::from_millis(u64::try_from(wait).unwrap_or(0))).await;
            continue;
        }
        while session_busy(&state, &session_key).await {
            if current(&session_key) != generation {
                return;
            }
            tokio::time::sleep(IDLE_POLL).await;
        }
        if current(&session_key) != generation {
            return;
        }
        let Some(entry) = store.update(&session_key, |entry| {
            entry.iterations += 1;
            entry.next_at = entry
                .interval_secs
                .map(|seconds| now_ms() + millis(Duration::from_secs(seconds)));
            entry.reason = None;
        }) else {
            return;
        };
        announce(&session_key, Some(&entry));
        debug!(session = %session_key, run = entry.iterations, "loop run due");
        if let Err(error) = state
            .chat()
            .send(json!({ "sessionKey": session_key, "text": turn_text(&entry) }))
            .await
        {
            warn!(session = %session_key, %error, "could not start a loop run");
        }
        if entry.interval_secs.is_some() {
            continue;
        }
        wait_for_run(&state, &session_key, generation).await;
        if current(&session_key) == generation {
            info!(session = %session_key, "self-paced loop ended: no wakeup was scheduled");
            let _ = stop(&session_key);
        }
        return;
    }
}

/// Wait for the run just sent to start and then end.
async fn wait_for_run(state: &GatewayState, session_key: &str, generation: u64) {
    let started = tokio::time::Instant::now();
    while !session_busy(state, session_key).await {
        if started.elapsed() >= RUN_START_WAIT || current(session_key) != generation {
            return;
        }
        tokio::time::sleep(IDLE_POLL).await;
    }
    while session_busy(state, session_key).await {
        if current(session_key) != generation {
            return;
        }
        tokio::time::sleep(IDLE_POLL).await;
    }
}

/// Tests share one store kept in memory only.
#[cfg(test)]
pub(crate) fn install_for_tests() {
    let _ = STORE.set(LoopStore::default());
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn entry(interval_secs: Option<u64>) -> SessionLoop {
        SessionLoop {
            session_key: "s".into(),
            prompt: "check the deploy".into(),
            interval_secs,
            next_at: None,
            iterations: 3,
            created_at: 0,
            expires_at: 1,
            reason: None,
        }
    }

    #[test]
    fn turns_carry_the_prompt_and_say_how_to_go_on() {
        let fixed = turn_text(&entry(Some(600)));
        assert!(fixed.starts_with("check the deploy\n\n"));
        assert!(fixed.contains("run 3, every 10m"));
        assert!(fixed.contains("stop: true"));
        let paced = turn_text(&entry(None));
        assert!(paced.contains("self-paced"));
        assert!(paced.contains("schedule_wakeup with delay_secs"));
        assert!(paced.contains("Without that call the loop ends"));
    }

    #[test]
    fn generations_only_grow() {
        let first = bump("gen-test");
        assert_eq!(current("gen-test"), first);
        assert_eq!(bump("gen-test"), first + 1);
        assert_eq!(current("never-seen"), 0);
    }
}
