//! Keeps the rows current: chat and git events update them, and each change
//! goes out as a `sessions.row` event.

use std::{collections::HashMap, sync::Arc, time::Duration};

use {
    antre_cron::types::{CronJob, SessionTarget},
    antre_projects::{
        WorktreeManager,
        git::{self as repo_git, SHARED_BRANCHES},
    },
    serde_json::{Value, json},
    tracing::debug,
};

use {
    super::{
        activity::{ActivityTracker, ChatSignal, classify},
        git::{BranchRow, GitRows, PrRow},
    },
    crate::{
        broadcast::{BroadcastOpts, send_event},
        git_workflow::{
            github::GithubClient,
            repo::{SessionRepo, origin, session_repo},
            token, watcher,
        },
        state::GatewayState,
    },
};

/// Event a row change goes out as.
const ROW_EVENT: &str = "sessions.row";
/// A branch read on list load is reused this long.
const BRANCH_TTL: Duration = Duration::from_secs(60);
/// Events in a burst (a turn's end, then its git event) read git once.
const BURST: Duration = Duration::from_secs(2);
/// A pushed branch without a known pull request is looked up this often.
const PR_LOOKUP: Duration = Duration::from_secs(10 * 60);

/// Git reads at once, so a list load with many worktrees does not fork a
/// git process per session together.
static GIT_READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

#[derive(Debug, Default)]
pub struct SessionRows {
    pub activity: ActivityTracker,
    pub git: GitRows,
}

async fn unread_count(state: &GatewayState, key: &str) -> u32 {
    let Some(metadata) = state.services.session_metadata.as_ref() else {
        return 0;
    };
    metadata
        .unread_replies()
        .await
        .get(key)
        .copied()
        .unwrap_or_default()
}

fn row_payload(state: &GatewayState, key: &str, unread_replies: u32) -> Value {
    json!({
        "sessionKey": key,
        "activity": state.session_rows.activity.get(key),
        "unreadReplies": unread_replies,
        "git": state.session_rows.git.get(key),
    })
}

async fn send_row(state: &Arc<GatewayState>, key: &str, unread_replies: Option<u32>) {
    let unread = match unread_replies {
        Some(count) => count,
        None => unread_count(state, key).await,
    };
    let payload = row_payload(state, key, unread);
    send_event(state, ROW_EVENT, payload, BroadcastOpts::default()).await;
}

async fn someone_is_viewing(state: &GatewayState, key: &str) -> bool {
    state
        .client_registry
        .read()
        .await
        .active_sessions
        .values()
        .any(|active| active == key)
}

/// A reply nobody has open counts as unread; one someone watches arrive
/// marks the session seen, so it is not unread once they move on.
async fn count_reply(state: &GatewayState, key: &str) -> Option<u32> {
    let metadata = state.services.session_metadata.as_ref()?;
    if someone_is_viewing(state, key).await {
        metadata.mark_seen(key).await;
        return Some(0);
    }
    Some(metadata.add_unread_reply(key).await)
}

/// Follow a broadcast `chat` or `git` event. Called by the broadcaster after
/// it sent the event.
pub async fn observe(state: &Arc<GatewayState>, event: &str, payload: &Value) {
    let Some(key) = payload.get("sessionKey").and_then(Value::as_str) else {
        return;
    };
    match event {
        "chat" => {
            let Some(signal) = classify(payload) else {
                return;
            };
            let changed = state.session_rows.activity.apply(key, &signal).is_some();
            let unread = match signal {
                ChatSignal::Replied { visible: true } => count_reply(state, key).await,
                _ => None,
            };
            if changed || unread.is_some() {
                send_row(state, key, unread).await;
            }
            if matches!(signal, ChatSignal::Replied { .. } | ChatSignal::Failed(_)) {
                spawn_refresh(state, key, BURST);
            }
        },
        "git" => spawn_refresh(state, key, BURST),
        _ => {},
    }
}

/// The session was opened: its unread replies are gone.
pub async fn mark_seen(state: &Arc<GatewayState>, key: &str) {
    send_row(state, key, Some(0)).await;
}

/// The watcher polled the session's pull request.
pub async fn record_pull(state: &Arc<GatewayState>, key: &str, pull: PrRow) {
    if state.session_rows.git.set_pull(key, pull).is_some() {
        send_row(state, key, None).await;
    }
}

fn spawn_refresh(state: &Arc<GatewayState>, key: &str, ttl: Duration) {
    if !state.session_rows.git.claim_refresh(key, ttl) {
        return;
    }
    let state = Arc::clone(state);
    let key = key.to_string();
    tokio::spawn(async move {
        let Ok(_permit) = GIT_READS.acquire().await else {
            return;
        };
        if refresh_git(&state, &key).await {
            send_row(&state, &key, None).await;
        }
    });
}

async fn branch_row(repo: &SessionRepo) -> Option<BranchRow> {
    let name = repo_git::status(&repo.dir).await.ok()?.branch?;
    if SHARED_BRANCHES.contains(&name.as_str()) {
        return None;
    }
    let base = WorktreeManager::resolve_base_branch(&repo.project_dir)
        .await
        .unwrap_or_else(|_| "main".into());
    let summary = repo_git::branch_summary(&repo.dir, &base).await.ok()?;
    Some(BranchRow::new(name, summary))
}

/// Ask GitHub for a pull request on a pushed branch the watcher does not
/// know, such as one the agent opened with `gh`; a match is watched.
async fn look_up_pull(state: &Arc<GatewayState>, key: &str, repo: &SessionRepo, branch: &str) {
    let Some(remote) = origin(repo).await else {
        return;
    };
    let Some(token) = token::resolve(state, &remote.host).await else {
        return;
    };
    let Ok(client) = GithubClient::new(&remote.host, token) else {
        return;
    };
    match client.find_pull(&remote.owner, &remote.repo, branch).await {
        Ok(Some(pull)) => {
            if let Err(error) = watcher::ensure_watch(&client, key, &remote, &pull).await {
                debug!(session = %key, %error, "could not watch the branch's pull request");
            }
            state
                .session_rows
                .git
                .set_pull(key, PrRow::from_pull(&pull));
        },
        Ok(None) => {},
        Err(error) => debug!(session = %key, %error, "pull request lookup failed"),
    }
}

/// Read the session's branch and pull request again; true when the row changed.
async fn refresh_git(state: &Arc<GatewayState>, key: &str) -> bool {
    let rows = &state.session_rows.git;
    let before = rows.get(key);
    let watch = match watcher::store() {
        Some(store) => store.get(key).await.ok().flatten(),
        None => None,
    };
    if let Some(watch) = watch.as_ref() {
        rows.seed_pull(key, PrRow::from_watch(watch));
    }
    let has_worktree = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata
            .get(key)
            .await
            .is_some_and(|entry| entry.worktree_branch.is_some()),
        None => false,
    };
    let repo = if has_worktree {
        session_repo(state, key).await
    } else {
        None
    };
    let branch = match repo.as_ref() {
        Some(repo) if repo.is_worktree() => branch_row(repo).await,
        _ => None,
    };
    if let (Some(repo), Some(branch)) = (repo.as_ref(), branch.as_ref())
        && watch.is_none()
        && branch.pushed
        && rows.claim_lookup(key, PR_LOOKUP)
    {
        look_up_pull(state, key, repo, &branch.name).await;
    }
    rows.set_branch(key, branch);
    rows.get(key) != before
}

/// Every row with something to show, for the list's first load. Branches
/// not read lately are read in the background and arrive as events.
pub async fn rows(state: &Arc<GatewayState>) -> Value {
    let mut unread = HashMap::new();
    if let Some(metadata) = state.services.session_metadata.as_ref() {
        unread = metadata.unread_replies().await;
        let linked = linked_sessions(state).await;
        for key in &linked {
            spawn_refresh(state, key, BRANCH_TTL);
        }
    }
    let activity = state.session_rows.activity.snapshot();
    let git = state.session_rows.git.snapshot();
    let next_runs = match state.services.cron.list().await {
        Ok(jobs) => next_runs(&serde_json::from_value::<Vec<CronJob>>(jobs).unwrap_or_default()),
        Err(_) => HashMap::new(),
    };
    let mut keys: Vec<&String> = unread
        .keys()
        .chain(activity.keys())
        .chain(git.keys())
        .chain(next_runs.keys())
        .collect();
    keys.sort();
    keys.dedup();
    let rows: serde_json::Map<String, Value> = keys
        .into_iter()
        .map(|key| {
            (
                key.clone(),
                json!({
                    "activity": activity.get(key).cloned().unwrap_or_default(),
                    "unreadReplies": unread.get(key).copied().unwrap_or_default(),
                    "git": git.get(key).cloned().unwrap_or_default(),
                    "nextRunAtMs": next_runs.get(key),
                }),
            )
        })
        .collect();
    json!({ "rows": rows })
}

/// When each named cron session runs next; throwaway runs have no row to
/// show it on.
fn next_runs(jobs: &[CronJob]) -> HashMap<String, u64> {
    jobs.iter()
        .filter(|job| job.enabled)
        .filter_map(
            |job| match (&job.session_target, job.state.next_run_at_ms) {
                (SessionTarget::Named(name), Some(at)) => Some((format!("cron:{name}"), at)),
                _ => None,
            },
        )
        .collect()
}

/// Sessions with a worktree or a watched pull request.
async fn linked_sessions(state: &GatewayState) -> Vec<String> {
    let mut keys: Vec<String> = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata
            .list()
            .await
            .into_iter()
            .filter(|entry| !entry.archived && entry.worktree_branch.is_some())
            .map(|entry| entry.key)
            .collect(),
        None => Vec::new(),
    };
    if let Some(store) = watcher::store()
        && let Ok(watches) = store.all().await
    {
        keys.extend(watches.into_iter().map(|watch| watch.session_key));
    }
    keys.sort();
    keys.dedup();
    keys
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
