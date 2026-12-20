//! `/goal`: a session goal the agent keeps working toward across turns.
//!
//! After each turn of a session with an active goal, a progress check reads
//! the goal and the turn and decides: done, blocked, or continue. Continuing
//! starts another turn, until the turn budget runs out. A turn that fails on a
//! provider error is retried with a growing wait, then the goal pauses. The
//! user can pause, resume or stop at any time; stopping a reply pauses the goal.

mod answer;
mod check;
mod command;
mod retry;
mod stagnation;
mod validation;

use std::{
    collections::HashSet,
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

use {
    antre_sessions::goals::{GoalStatus, GoalStore, SessionGoal},
    serde_json::{Value, json},
    time::OffsetDateTime,
    tracing::{debug, info, warn},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

pub(crate) use {
    answer::{GoalAnswer, GoalError, GoalOutcome, describe},
    command::{GoalCommand, parse as parse_command},
    validation::attach_tool_registry,
};

/// Event the web UI listens to for goal changes.
pub const UPDATED_EVENT: &str = "goal.updated";
/// How long a continuation waits for the session to go idle.
const IDLE_WAIT: Duration = Duration::from_secs(60);
const IDLE_POLL: Duration = Duration::from_millis(500);
/// Messages of the latest turn shown to the progress check.
const CHECK_HISTORY_MESSAGES: usize = 12;

static STORE: OnceLock<GoalStore> = OnceLock::new();
/// Sessions whose finished turn is being checked, so a second end-of-run
/// signal does not start a second check.
static CHECKING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

pub(crate) fn install(store: GoalStore) {
    let _ = STORE.set(store);
}

fn store() -> Result<&'static GoalStore, String> {
    STORE
        .get()
        .ok_or_else(|| "goals are not available".to_string())
}

fn now_ms() -> i64 {
    i64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap_or_default()
}

fn begin_check(session_key: &str) -> bool {
    CHECKING
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(HashSet::new)
        .insert(session_key.to_string())
}

fn end_check(session_key: &str) {
    if let Some(set) = CHECKING.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        set.remove(session_key);
    }
}

pub(crate) async fn get(session_key: &str) -> Result<Option<SessionGoal>, String> {
    store()?
        .get(session_key)
        .await
        .map_err(|error| error.to_string())
}

async fn save(state: &Arc<GatewayState>, goal: &SessionGoal) -> Result<(), String> {
    store()?
        .save(goal)
        .await
        .map_err(|error| error.to_string())?;
    broadcast(
        state,
        UPDATED_EVENT,
        json!({ "sessionKey": goal.session_key, "goal": goal }),
        BroadcastOpts::default(),
    )
    .await;
    Ok(())
}

#[cfg(feature = "metrics")]
fn count_finished(status: GoalStatus) {
    antre_metrics::counter!(
        antre_metrics::goals::FINISHED_TOTAL,
        "status" => status.as_str()
    )
    .increment(1);
}

#[cfg(not(feature = "metrics"))]
fn count_finished(_status: GoalStatus) {}

/// Shown when the no-progress guard stops a goal, so the user sees why it
/// halted rather than ran out of turns.
const NO_PROGRESS_REASON: &str = "Aucun progrès : plusieurs tours de suite se sont terminés sans action et avec presque le même \
     message. Envoyez `/goal resume` dès qu'il y a une nouvelle étape à faire.";

#[cfg(feature = "metrics")]
fn count_stagnation() {
    antre_metrics::counter!(antre_metrics::tools::TURN_STAGNATION_TOTAL, "source" => "goal")
        .increment(1);
}

#[cfg(not(feature = "metrics"))]
fn count_stagnation() {}

/// Whether the no-progress guard has tripped for the just-finished turn. Reads
/// the terminal turn, records it against the session's rolling window, and
/// returns `true` once that window has stagnated (near-identical text, no tool
/// calls). A window below two, a missing store, or a turn with no assistant
/// text to compare all mean "not tripped".
async fn guard_tripped(state: &Arc<GatewayState>, session_key: &str, turns_used: u32) -> bool {
    let config = state.config();
    let window = config.tools.agent_turn_stagnation_window;
    let similarity = config.tools.agent_turn_stagnation_similarity_percent;
    if window < 2 {
        return false;
    }
    let Some(store) = state.services.session_store.as_ref() else {
        return false;
    };
    let Some(terminal) = stagnation::terminal_turn(store, session_key).await else {
        return false;
    };
    use antre_agents::turn_stagnation_detector::TurnProgress;
    match stagnation::observe(session_key, window, similarity, &terminal) {
        TurnProgress::JustStagnated => {
            warn!(
                session = %session_key,
                turns = turns_used,
                "goal no-progress guard tripped; blocking"
            );
            count_stagnation();
            true
        },
        TurnProgress::StillStagnated => true,
        TurnProgress::Progressing => false,
    }
}

/// Set a session's goal, replacing any earlier one. With `start`, the first
/// turn begins right away.
#[tracing::instrument(skip(state, objective, criteria, check))]
pub(crate) async fn set(
    state: &Arc<GatewayState>,
    session_key: &str,
    objective: String,
    criteria: Option<String>,
    check: Option<String>,
    max_turns: Option<u32>,
    start: bool,
) -> Result<SessionGoal, GoalError> {
    let config = state.config();
    if !config.goals.enabled {
        return Err(GoalError::Off);
    }
    let objective = objective.trim().to_string();
    if objective.is_empty() {
        return Err(GoalError::ObjectiveMissing);
    }
    let now = now_ms();
    let goal = SessionGoal {
        session_key: session_key.to_string(),
        objective,
        criteria: criteria
            .map(|criteria| criteria.trim().to_string())
            .filter(|criteria| !criteria.is_empty()),
        status: GoalStatus::Active,
        max_turns: config.goals.turn_budget(max_turns),
        turns_used: 0,
        created_at_ms: now,
        updated_at_ms: now,
        last_reason: None,
        check_command: check
            .map(|command| command.trim().to_string())
            .filter(|command| !command.is_empty()),
    };
    retry::reset(session_key);
    stagnation::reset(session_key);
    save(state, &goal).await?;
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(antre_metrics::goals::STARTED_TOTAL).increment(1);
    info!(session = %session_key, max_turns = ?goal.max_turns, "goal set");
    if start {
        start_turn(state, session_key, check::kickoff(&goal));
    }
    Ok(goal)
}

async fn change_status(
    state: &Arc<GatewayState>,
    session_key: &str,
    allowed: &[GoalStatus],
    status: GoalStatus,
    reason: Option<String>,
) -> Result<SessionGoal, GoalError> {
    let mut goal = get(session_key).await?.ok_or(GoalError::NoGoal)?;
    if !allowed.contains(&goal.status) {
        return Err(GoalError::WrongStatus {
            status: goal.status,
        });
    }
    retry::reset(session_key);
    stagnation::reset(session_key);
    goal.status = status;
    goal.updated_at_ms = now_ms();
    if reason.is_some() {
        goal.last_reason = reason;
    }
    save(state, &goal).await?;
    Ok(goal)
}

pub(crate) async fn pause(
    state: &Arc<GatewayState>,
    session_key: &str,
) -> Result<SessionGoal, GoalError> {
    change_status(
        state,
        session_key,
        &[GoalStatus::Active],
        GoalStatus::Paused,
        None,
    )
    .await
}

/// Resume a paused goal, or one that ran out of turns or got blocked, which
/// gets a fresh turn budget. The next turn starts right away.
pub(crate) async fn resume(
    state: &Arc<GatewayState>,
    session_key: &str,
) -> Result<SessionGoal, GoalError> {
    if !state.config().goals.enabled {
        return Err(GoalError::Off);
    }
    let mut goal = get(session_key).await?.ok_or(GoalError::NoGoal)?;
    match goal.status {
        GoalStatus::Paused => {},
        GoalStatus::Blocked | GoalStatus::BudgetExhausted => {
            goal.max_turns = state
                .config()
                .goals
                .turn_budget(None)
                .map(|budget| goal.turns_used.saturating_add(budget));
        },
        status => return Err(GoalError::WrongStatus { status }),
    }
    retry::reset(session_key);
    stagnation::reset(session_key);
    mark_resumed(&mut goal, now_ms());
    save(state, &goal).await?;
    start_turn(state, session_key, check::continuation(&goal, None, None));
    Ok(goal)
}

/// Back to active. The reason it stopped no longer holds, so it goes too:
/// otherwise a running goal keeps showing "Paused after…".
fn mark_resumed(goal: &mut SessionGoal, now: i64) {
    goal.status = GoalStatus::Active;
    goal.last_reason = None;
    goal.updated_at_ms = now;
}

pub(crate) async fn stop(
    state: &Arc<GatewayState>,
    session_key: &str,
) -> Result<SessionGoal, GoalError> {
    let goal = change_status(
        state,
        session_key,
        &[GoalStatus::Active, GoalStatus::Paused],
        GoalStatus::Stopped,
        Some("arrêté par vous".into()),
    )
    .await?;
    count_finished(GoalStatus::Stopped);
    Ok(goal)
}

pub(crate) async fn clear(state: &Arc<GatewayState>, session_key: &str) -> Result<(), String> {
    retry::reset(session_key);
    stagnation::reset(session_key);
    store()?
        .delete(session_key)
        .await
        .map_err(|error| error.to_string())?;
    broadcast(
        state,
        UPDATED_EVENT,
        json!({ "sessionKey": session_key, "goal": Value::Null }),
        BroadcastOpts::default(),
    )
    .await;
    Ok(())
}

/// The user stopped a reply: an active goal pauses instead of starting the
/// next turn.
pub(crate) async fn pause_after_stop(state: &Arc<GatewayState>, session_key: &str) {
    if let Ok(Some(goal)) = get(session_key).await
        && goal.status == GoalStatus::Active
        && pause(state, session_key).await.is_ok()
    {
        info!(session = %session_key, "goal paused because the reply was stopped");
    }
}

/// Start a goal turn once the session is idle.
fn start_turn(state: &Arc<GatewayState>, session_key: &str, turn: check::GoalTurn) {
    let state = Arc::clone(state);
    let key = session_key.to_string();
    tokio::spawn(async move {
        let deadline = tokio::time::Instant::now() + IDLE_WAIT;
        while state.chat().active_session_keys().await.contains(&key) {
            if tokio::time::Instant::now() >= deadline {
                debug!(session = %key, "session still busy; the goal turn waits for the next run end");
                return;
            }
            tokio::time::sleep(IDLE_POLL).await;
        }
        // The goal may have changed while waiting.
        if !matches!(get(&key).await, Ok(Some(goal)) if goal.status == GoalStatus::Active) {
            return;
        }
        let mut params = json!({ "sessionKey": key, "text": turn.text });
        params[antre_chat::params::MESSAGE_ORIGIN] = json!(turn.origin);
        if let Err(error) = state.chat().send(params).await {
            warn!(session = %key, %error, "could not start the goal turn");
        }
    });
}

/// How a goal turn went, or `None` while it is parked on a quota: the run
/// resumes on its own and ends again later.
fn turn_result(outcome: &crate::chat::runtime::RunOutcome) -> Option<Result<(), String>> {
    use crate::chat::runtime::RunOutcome;
    match outcome {
        RunOutcome::Parked => None,
        RunOutcome::Completed => Some(Ok(())),
        RunOutcome::Failed(error) => Some(Err(error.clone())),
    }
}

/// A run ended in a session: check an active goal in the background, or
/// schedule a retry when the run failed.
pub(crate) fn on_run_finished(
    state: &Arc<GatewayState>,
    session_key: &str,
    outcome: &crate::chat::runtime::RunOutcome,
) {
    if STORE.get().is_none() || !state.config().goals.enabled {
        return;
    }
    let Some(result) = turn_result(outcome) else {
        return;
    };
    if result.is_ok() {
        retry::reset(session_key);
    }
    let state = Arc::clone(state);
    let key = session_key.to_string();
    tokio::spawn(async move {
        if !begin_check(&key) {
            return;
        }
        let result = match result {
            Ok(()) => check_turn(&state, &key).await,
            Err(error) => handle_failed_turn(&state, &key, &error).await,
        };
        if let Err(error) = result {
            warn!(session = %key, %error, "goal check failed");
        }
        end_check(&key);
    });
}

/// A goal turn failed on an error the run could not recover from: wait and
/// try again, or pause once the retries are used up. The failed turn is not
/// judged and does not count against the turn budget.
async fn handle_failed_turn(
    state: &Arc<GatewayState>,
    session_key: &str,
    error: &str,
) -> Result<(), String> {
    let Some(mut goal) = get(session_key).await? else {
        return Ok(());
    };
    if goal.status != GoalStatus::Active {
        return Ok(());
    }
    let config = state.config().goals.clone();
    goal.updated_at_ms = now_ms();
    match retry::record_failure(session_key, &config) {
        retry::Next::Retry { attempt, delay } => {
            #[cfg(feature = "metrics")]
            antre_metrics::counter!(antre_metrics::goals::RETRIES_TOTAL).increment(1);
            goal.last_reason = Some(retry::waiting_reason(
                error,
                attempt,
                config.error_retries,
                delay,
            ));
            save(state, &goal).await?;
            info!(
                session = %session_key,
                attempt,
                delay_secs = delay.as_secs(),
                "goal turn failed; retrying later"
            );
            let state = Arc::clone(state);
            let key = session_key.to_string();
            tokio::spawn(async move {
                tokio::time::sleep(delay).await;
                if !retry::is_current(&key, attempt) {
                    return;
                }
                let Ok(Some(goal)) = get(&key).await else {
                    return;
                };
                if goal.status != GoalStatus::Active {
                    return;
                }
                let next = plan_step(&key).await;
                start_turn(
                    &state,
                    &key,
                    check::continuation(&goal, next.as_deref(), None),
                );
            });
        },
        retry::Next::Pause { failures } => {
            goal.status = GoalStatus::Paused;
            goal.last_reason = Some(retry::paused_reason(error, failures));
            save(state, &goal).await?;
            warn!(session = %session_key, failures, "goal paused after failed turns");
            notify(state, &goal).await;
        },
    }
    Ok(())
}

/// The latest exchange as plain text, for the progress check.
async fn latest_exchange(
    state: &GatewayState,
    session_key: &str,
) -> Result<(String, Option<String>), String> {
    let store = state
        .services
        .session_store
        .as_ref()
        .ok_or("no session store")?;
    let messages = store
        .read_last_n(session_key, CHECK_HISTORY_MESSAGES)
        .await
        .map_err(|error| error.to_string())?;
    let mut model = None;
    let lines: Vec<String> = messages
        .iter()
        .filter_map(|message| {
            let role = message.get("role")?.as_str()?;
            if role == "assistant"
                && let Some(id) = message.get("model").and_then(Value::as_str)
            {
                model = Some(id.to_string());
            }
            let content = match message.get("content")? {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            Some(format!("[{role}] {content}"))
        })
        .collect();
    Ok((lines.join("\n\n"), model))
}

async fn run_check(
    state: &Arc<GatewayState>,
    goal: &SessionGoal,
    validation: Option<&validation::Validation>,
) -> Result<check::Verdict, String> {
    let (mut exchange, session_model) = latest_exchange(state, &goal.session_key).await?;
    if let Some(plan) = crate::plans::get(&goal.session_key).await {
        exchange.push_str(&format!(
            "\n\nThe agent's current plan:\n{}",
            plan.as_text()
        ));
    }
    let configured = state.config().goals.check_model.clone();
    let account = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata
            .get(&goal.session_key)
            .await
            .and_then(|session| crate::account_choice::model_of_session(&session).account),
        None => None,
    };
    let model = crate::learning::model::resolve_side_model(
        state,
        configured.as_deref(),
        session_model.as_deref(),
        account.as_deref(),
    )
    .await
    .ok_or("no model available for the goal check")?;
    let raw = model
        .complete_text(
            check::SYSTEM_PROMPT,
            &check::user_prompt(goal, &exchange, validation),
        )
        .await?;
    check::parse_verdict(&raw)
}

async fn check_turn(state: &Arc<GatewayState>, session_key: &str) -> Result<(), String> {
    let Some(mut goal) = get(session_key).await? else {
        return Ok(());
    };
    if goal.status != GoalStatus::Active {
        return Ok(());
    }
    goal.turns_used = goal.turns_used.saturating_add(1);
    goal.updated_at_ms = now_ms();
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(antre_metrics::goals::TURNS_TOTAL).increment(1);

    let validation = match &goal.check_command {
        Some(command) => {
            let config = state.config().goals.clone();
            Some(
                validation::run(
                    session_key,
                    command,
                    config.check_timeout_secs,
                    config.check_output_chars,
                )
                .await,
            )
        },
        None => None,
    };
    // A failing command settles it without the model; one that cannot run
    // would fail the same way next turn, so the goal waits for the user.
    let (mut kind, mut reason, next) = match validation.as_ref().map(|run| &run.outcome) {
        Some(validation::Outcome::Failed { .. }) => (
            check::VerdictKind::Continue,
            validation
                .as_ref()
                .map(validation::Validation::summary)
                .unwrap_or_default(),
            None,
        ),
        Some(validation::Outcome::Unavailable { .. }) => (
            check::VerdictKind::Blocked,
            validation
                .as_ref()
                .map(validation::Validation::summary)
                .unwrap_or_default(),
            None,
        ),
        _ => judge(state, &goal, validation.as_ref()).await,
    };

    // No-progress guard: when the check would keep going, stop instead if the
    // agent has ended several turns in a row with no tool call and the same
    // message — a runaway re-prompt loop the turn budget alone would not catch.
    if kind == check::VerdictKind::Continue
        && guard_tripped(state, session_key, goal.turns_used).await
    {
        kind = check::VerdictKind::Blocked;
        reason = NO_PROGRESS_REASON.to_string();
    }

    // The user may have paused or stopped the goal during the check.
    if !matches!(get(session_key).await?, Some(current) if current.status == GoalStatus::Active) {
        return Ok(());
    }
    goal.last_reason = Some(reason).filter(|reason| !reason.is_empty());
    goal.status = match kind {
        check::VerdictKind::Done => GoalStatus::Done,
        check::VerdictKind::Blocked => GoalStatus::Blocked,
        check::VerdictKind::Continue if goal.turns_left() == Some(0) => GoalStatus::BudgetExhausted,
        check::VerdictKind::Continue => GoalStatus::Active,
    };
    save(state, &goal).await?;
    info!(
        session = %session_key,
        status = goal.status.as_str(),
        turns = goal.turns_used,
        max_turns = ?goal.max_turns,
        "goal checked"
    );

    if goal.status == GoalStatus::Active {
        start_turn(
            state,
            session_key,
            check::continuation(
                &goal,
                next.or(plan_step(session_key).await).as_deref(),
                validation
                    .as_ref()
                    .filter(|run| matches!(run.outcome, validation::Outcome::Failed { .. })),
            ),
        );
        return Ok(());
    }
    count_finished(goal.status);
    notify(state, &goal).await;
    Ok(())
}

/// The progress check's verdict as (kind, reason, next step). An unreadable
/// answer counts as continue, so the turn budget still bounds the goal.
async fn judge(
    state: &Arc<GatewayState>,
    goal: &SessionGoal,
    validation: Option<&validation::Validation>,
) -> (check::VerdictKind, String, Option<String>) {
    let verdict = run_check(state, goal, validation).await;
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        antre_metrics::goals::CHECKS_TOTAL,
        "verdict" => verdict.as_ref().map_or("error", |verdict| verdict.kind.as_str())
    )
    .increment(1);
    match verdict {
        Ok(verdict) => (verdict.kind, verdict.reason, verdict.next),
        Err(error) => {
            warn!(session = %goal.session_key, %error, "goal check unreadable; continuing");
            broadcast(
                state,
                "chat",
                check_failed_notice(&goal.session_key, &error),
                BroadcastOpts::default(),
            )
            .await;
            (
                check::VerdictKind::Continue,
                format!("check failed: {error}"),
                None,
            )
        },
    }
}

/// Tells the chat that the goal goes on without a progress check, instead of
/// continuing silently.
fn check_failed_notice(session_key: &str, error: &str) -> Value {
    json!({
        "sessionKey": session_key,
        "state": "notice",
        "title": "Vérification de l'objectif indisponible",
        "message": format!(
            "La progression de l'objectif n'a pas pu être vérifiée ({error}). \
             L'objectif continue dans la limite de ses tours."
        ),
        "goalCheckFailed": true,
        "reason": error,
    })
}

fn notice_text(goal: &SessionGoal) -> (String, String) {
    let title = match goal.status {
        GoalStatus::Done => "Objectif atteint",
        GoalStatus::Blocked => "Objectif bloqué",
        GoalStatus::BudgetExhausted => "Objectif à court de tours",
        GoalStatus::Paused => "Objectif en pause",
        _ => "Mise à jour de l'objectif",
    };
    let mut body = format!("**{title} :** {}", goal.objective);
    if let Some(reason) = &goal.last_reason {
        body.push_str(&format!("\n\n{reason}"));
    }
    // The budget suffix is built here rather than via `budget_suffix()`, which
    // stays English because it also feeds the agent-facing goal prompts.
    let budget = goal
        .max_turns
        .map(|max_turns| format!(" sur {max_turns}"))
        .unwrap_or_default();
    body.push_str(&format!(
        "\n\n_{}{budget} tours utilisés._",
        goal.turns_used
    ));
    if matches!(
        goal.status,
        GoalStatus::Blocked | GoalStatus::BudgetExhausted
    ) {
        body.push_str(" Envoyez `/goal resume` pour continuer.");
    }
    (title.to_string(), body)
}

/// The plan's current step, as the suggested next step of a goal turn.
async fn plan_step(session_key: &str) -> Option<String> {
    let plan = crate::plans::get(session_key).await?;
    plan.current_step().map(|step| step.content.clone())
}

/// Tell the user a goal ended: in the session (and its channel), and by
/// push notification.
async fn notify(state: &Arc<GatewayState>, goal: &SessionGoal) {
    let config = state.config().goals.clone();
    let (title, body) = notice_text(goal);
    if config.notify_channel {
        if let Err(error) = state
            .chat()
            .inject(json!({ "sessionKey": goal.session_key, "title": title, "text": body }))
            .await
        {
            warn!(session = %goal.session_key, %error, "could not post the goal notice");
        }
    } else {
        broadcast(
            state,
            "chat",
            json!({
                "sessionKey": goal.session_key,
                "state": "notice",
                "title": title,
                "message": body,
            }),
            BroadcastOpts::default(),
        )
        .await;
    }
    if config.notify_push {
        push(state, &title, goal).await;
    }
}

#[cfg(feature = "push-notifications")]
async fn push(state: &Arc<GatewayState>, title: &str, goal: &SessionGoal) {
    let Some(service) = state.get_push_service().await else {
        return;
    };
    let url = format!("/chats/{}", goal.session_key.replace(':', "/"));
    let body = goal.last_reason.as_deref().unwrap_or(&goal.objective);
    if let Err(error) = crate::push::send_push_notification(
        &service,
        title,
        body,
        Some(&url),
        Some(&goal.session_key),
    )
    .await
    {
        warn!(session = %goal.session_key, %error, "goal push notification failed");
    }
}

#[cfg(not(feature = "push-notifications"))]
async fn push(_state: &Arc<GatewayState>, _title: &str, _goal: &SessionGoal) {}

/// After a restart: goals that were active lost their running turn; start
/// the next one.
pub(crate) async fn resume_after_restart(state: &Arc<GatewayState>) {
    let Ok(store) = store() else {
        return;
    };
    if !state.config().goals.enabled {
        return;
    }
    let active = match store.active().await {
        Ok(active) => active,
        Err(error) => {
            warn!(%error, "could not load active goals");
            return;
        },
    };
    for goal in active {
        // Its turn is parked on a quota and resumes on its own.
        if antre_chat::quota_wait::pending(&goal.session_key).is_some() {
            continue;
        }
        info!(session = %goal.session_key, "resuming goal after restart");
        start_turn(
            state,
            &goal.session_key,
            check::continuation(&goal, None, None),
        );
    }
}

/// Run a `/goal` command for a session and say what happened.
pub(crate) async fn run_command(
    state: &Arc<GatewayState>,
    session_key: &str,
    args: &str,
) -> Result<GoalAnswer, GoalError> {
    Ok(match parse_command(args)? {
        GoalCommand::Show => match get(session_key).await? {
            Some(goal) => GoalAnswer::with_goal(GoalOutcome::Shown, goal),
            None => GoalAnswer::without_goal(GoalOutcome::None),
        },
        GoalCommand::Pause => {
            GoalAnswer::with_goal(GoalOutcome::Paused, pause(state, session_key).await?)
        },
        GoalCommand::Resume => {
            GoalAnswer::with_goal(GoalOutcome::Resumed, resume(state, session_key).await?)
        },
        GoalCommand::Stop => {
            GoalAnswer::with_goal(GoalOutcome::Stopped, stop(state, session_key).await?)
        },
        GoalCommand::Clear => {
            clear(state, session_key).await?;
            GoalAnswer::without_goal(GoalOutcome::Cleared)
        },
        GoalCommand::Set {
            objective,
            criteria,
            max_turns,
            check,
        } => {
            let goal = set(
                state,
                session_key,
                objective,
                criteria,
                check,
                max_turns,
                true,
            )
            .await?;
            GoalAnswer::with_goal(GoalOutcome::Set, goal)
        },
    })
}

fn session_key(params: &Value) -> Result<&str, String> {
    params
        .get("sessionKey")
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
        .ok_or_else(|| "missing 'sessionKey'".to_string())
}

/// `goal.get`.
pub(crate) async fn rpc_get(params: &Value) -> Result<Value, String> {
    let goal = get(session_key(params)?).await?;
    Ok(json!({ "goal": goal }))
}

/// `goal.set`: `{ sessionKey, objective, criteria?, check?, maxTurns?, start? }`, or
/// `{ sessionKey, command }` with the text after `/goal`, answered with a
/// [`GoalAnswer`].
pub(crate) async fn rpc_set(state: &Arc<GatewayState>, params: &Value) -> Result<Value, GoalError> {
    let key = session_key(params)?;
    if let Some(command) = params.get("command").and_then(Value::as_str) {
        let answer = run_command(state, key, command).await?;
        return Ok(json!(answer));
    }
    let objective = params
        .get("objective")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing 'objective'".to_string())?
        .to_string();
    let criteria = params
        .get("criteria")
        .and_then(Value::as_str)
        .map(String::from);
    let check = params
        .get("check")
        .and_then(Value::as_str)
        .map(String::from);
    let max_turns = params
        .get("maxTurns")
        .and_then(Value::as_u64)
        .and_then(|turns| u32::try_from(turns).ok());
    let start = params.get("start").and_then(Value::as_bool).unwrap_or(true);
    let goal = set(state, key, objective, criteria, check, max_turns, start).await?;
    Ok(json!({ "goal": goal }))
}

/// `goal.pause`, `goal.resume`, `goal.stop`.
pub(crate) async fn rpc_change(
    state: &Arc<GatewayState>,
    params: &Value,
    command: GoalCommand,
) -> Result<Value, GoalError> {
    let key = session_key(params)?;
    let goal = match command {
        GoalCommand::Pause => pause(state, key).await?,
        GoalCommand::Resume => resume(state, key).await?,
        _ => stop(state, key).await?,
    };
    Ok(json!({ "goal": goal }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn goal(status: GoalStatus) -> SessionGoal {
        SessionGoal {
            session_key: "main".into(),
            objective: "ship the release".into(),
            criteria: Some("the tag is pushed".into()),
            status,
            max_turns: Some(4),
            turns_used: 4,
            created_at_ms: 0,
            updated_at_ms: 0,
            last_reason: Some("tests still fail".into()),
            check_command: Some("cargo test".into()),
        }
    }

    #[test]
    fn a_turn_parked_on_a_quota_is_neither_judged_nor_failed() {
        use crate::chat::runtime::RunOutcome;
        assert_eq!(turn_result(&RunOutcome::Parked), None);
        assert_eq!(turn_result(&RunOutcome::Completed), Some(Ok(())));
        assert_eq!(
            turn_result(&RunOutcome::Failed("down".into())),
            Some(Err("down".into()))
        );
    }

    #[test]
    fn a_failed_check_is_announced_in_the_chat() {
        let notice = check_failed_notice("oc:main:x", "no model available for the goal check");
        assert_eq!(notice["state"], "notice");
        assert_eq!(notice["sessionKey"], "oc:main:x");
        assert_eq!(notice["title"], "Vérification de l'objectif indisponible");
        let message = notice["message"].as_str().unwrap_or_default();
        assert!(message.contains("no model available"), "{message}");
        assert_eq!(notice["reason"], "no model available for the goal check");
    }

    #[test]
    fn paused_notice_carries_the_error() {
        let mut paused = goal(GoalStatus::Paused);
        paused.last_reason = Some(retry::paused_reason("HTTP 429 Too Many Requests", 11));
        let (title, body) = notice_text(&paused);
        assert_eq!(title, "Objectif en pause");
        assert!(body.contains("En pause après 11 tours en échec d'affilée : HTTP 429"));
        assert!(body.contains("/goal resume"));
    }

    #[test]
    fn notices_say_what_happened_and_how_to_go_on() {
        let (title, body) = notice_text(&goal(GoalStatus::BudgetExhausted));
        assert_eq!(title, "Objectif à court de tours");
        assert!(body.starts_with("**Objectif à court de tours :** ship the release"));
        assert!(body.contains("tests still fail"));
        assert!(body.contains("4 sur 4 tours utilisés"));
        assert!(body.contains("/goal resume"));

        let (title, body) = notice_text(&goal(GoalStatus::Done));
        assert_eq!(title, "Objectif atteint");
        assert!(!body.contains("/goal resume"));
    }

    #[test]
    fn a_goal_without_a_budget_only_counts_its_turns() {
        let mut open = goal(GoalStatus::Active);
        open.max_turns = None;
        assert!(notice_text(&open).1.contains("_4 tours utilisés._"));
    }

    #[test]
    fn a_resumed_goal_drops_the_reason_it_stopped() {
        let mut resumed = goal(GoalStatus::Paused);
        mark_resumed(&mut resumed, 42);
        assert_eq!(resumed.status, GoalStatus::Active);
        assert_eq!(resumed.last_reason, None);
        assert_eq!(resumed.updated_at_ms, 42);
    }

    #[test]
    fn checks_are_not_started_twice_for_a_session() {
        assert!(begin_check("goal-test-session"));
        assert!(!begin_check("goal-test-session"));
        end_check("goal-test-session");
        assert!(begin_check("goal-test-session"));
        end_check("goal-test-session");
    }

    #[test]
    fn rpc_params_need_a_session() {
        assert!(session_key(&json!({})).is_err());
        assert_eq!(session_key(&json!({ "sessionKey": "main" })), Ok("main"));
    }
}
