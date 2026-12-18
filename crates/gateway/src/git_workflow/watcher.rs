//! Polls the pull requests opened from sessions. Changes are posted in the
//! session; with auto-fix on, a CI failure, a conflict or a new review
//! comment starts a turn that asks the agent to fix it and push.

use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};

use {
    antre_projects::git::RemoteRepo,
    anyhow::{Context, Result},
    serde_json::json,
    tracing::{debug, info, warn},
};

use {
    super::{
        github::{GithubClient, PrState, PullRequest},
        token,
        watch::{self, MAX_WAKES, PrEvent, Snapshot},
        watch_store::{PrWatch, PrWatchStore, WatchStatus},
    },
    crate::{
        broadcast::{BroadcastOpts, broadcast},
        session_rows::PrRow,
        state::GatewayState,
    },
};

/// Close to Claude Code's own cadence, and well inside GitHub's hourly
/// rate limit for a handful of open pull requests.
const POLL: Duration = Duration::from_secs(60);

static STORE: OnceLock<PrWatchStore> = OnceLock::new();

pub fn install(store: PrWatchStore) {
    let _ = STORE.set(store);
}

#[must_use]
pub fn store() -> Option<&'static PrWatchStore> {
    STORE.get()
}

/// Start polling; one task for the whole gateway.
pub fn spawn(state: Arc<GatewayState>) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(POLL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            poll_all(&state).await;
        }
    });
}

async fn poll_all(state: &Arc<GatewayState>) {
    let Some(store) = store() else {
        return;
    };
    let watches = match store.open().await {
        Ok(watches) => watches,
        Err(error) => {
            warn!(%error, "could not read the watched pull requests");
            return;
        },
    };
    for watch in watches {
        if let Err(error) = poll_one(state, store, watch.clone()).await {
            debug!(session = %watch.session_key, number = watch.number, %error, "pull request poll failed");
        }
    }
}

async fn client(state: &GatewayState, host: &str) -> Result<GithubClient> {
    let token = token::resolve(state, host)
        .await
        .context("no GitHub token")?;
    GithubClient::new(host, token)
}

async fn snapshot(client: &GithubClient, watch: &PrWatch) -> Result<Snapshot> {
    let pull = client.pull(&watch.owner, &watch.repo, watch.number).await?;
    let (checks, comments) = tokio::join!(
        client.checks(&watch.owner, &watch.repo, &pull.head_sha),
        client.comments_and_review(&watch.owner, &watch.repo, watch.number),
    );
    let (comments, review) = comments?;
    Ok(Snapshot {
        pull,
        checks: checks?,
        comments,
        review,
    })
}

async fn changed(state: &Arc<GatewayState>, session_key: &str) {
    broadcast(
        state,
        "git",
        json!({ "sessionKey": session_key, "kind": "pullRequest" }),
        BroadcastOpts::default(),
    )
    .await;
}

async fn post(state: &Arc<GatewayState>, session_key: &str, (title, text): (String, String)) {
    if let Err(error) = state
        .chat()
        .inject(json!({ "sessionKey": session_key, "title": title, "text": text }))
        .await
    {
        warn!(session = %session_key, %error, "could not post the pull request notice");
    }
}

async fn poll_one(state: &Arc<GatewayState>, store: &PrWatchStore, watch: PrWatch) -> Result<()> {
    let client = client(state, &watch.host).await?;
    let snapshot = snapshot(&client, &watch).await?;
    crate::session_rows::record_pull(state, &watch.session_key, PrRow::from_snapshot(&snapshot))
        .await;
    let mut next = watch.clone();
    let events = watch::evaluate(&mut next, &snapshot);
    if events.is_empty() {
        if next != watch {
            store.save(&next).await?;
        }
        return Ok(());
    }
    let key = next.session_key.clone();

    if let Some(merged) = events.iter().find_map(|event| match event {
        PrEvent::Ended { merged } => Some(*merged),
        _ => None,
    }) {
        store.save(&next).await?;
        info!(session = %key, number = next.number, merged, "watched pull request ended");
        post(state, &key, watch::wrap_up(&next, merged)).await;
        changed(state, &key).await;
        return Ok(());
    }

    if next.autofix && next.wakes >= MAX_WAKES {
        next.autofix = false;
        store.save(&next).await?;
        let (title, mut text) = watch::notice(&next, &events);
        text = format!(
            "Auto-fix stopped after {MAX_WAKES} attempts on this pull request; it is now off.\n\n{text}"
        );
        post(state, &key, (title, text)).await;
    } else if next.autofix {
        // A busy session gets the same events on the next poll: nothing is
        // saved until the turn can start.
        if state.chat().active_session_keys().await.contains(&key) {
            return Ok(());
        }
        next.wakes += 1;
        store.save(&next).await?;
        info!(session = %key, number = next.number, wakes = next.wakes, "auto-fix wakes the agent");
        state
            .chat()
            .send(json!({ "sessionKey": key, "text": watch::wake_prompt(&next, &events) }))
            .await
            .map_err(|error| anyhow::anyhow!(error.to_string()))?;
    } else {
        store.save(&next).await?;
        post(state, &key, watch::notice(&next, &events)).await;
    }
    changed(state, &key).await;
    Ok(())
}

/// Watch the session's pull request, starting after the comments already
/// there. A watch on the same pull request is kept as it is.
pub async fn ensure_watch(
    client: &GithubClient,
    session_key: &str,
    remote: &RemoteRepo,
    pull: &PullRequest,
) -> Result<Option<PrWatch>> {
    let Some(store) = store() else {
        return Ok(None);
    };
    if let Some(existing) = store.get(session_key).await?
        && existing.number == pull.number
        && existing.owner == remote.owner
        && existing.repo == remote.repo
    {
        return Ok(Some(existing));
    }
    let status = match pull.state {
        PrState::Open | PrState::Draft => WatchStatus::Open,
        PrState::Merged => WatchStatus::Merged,
        PrState::Closed => WatchStatus::Closed,
    };
    let mut watch = PrWatch {
        session_key: session_key.to_string(),
        host: remote.host.clone(),
        owner: remote.owner.clone(),
        repo: remote.repo.clone(),
        number: pull.number,
        url: pull.url.clone(),
        autofix: false,
        status,
        last_inline_id: 0,
        last_conversation_id: 0,
        last_review_id: 0,
        reported_failure: None,
        reported_conflict: None,
        wakes: 0,
    };
    let comments = client
        .comments(&remote.owner, &remote.repo, pull.number)
        .await
        .unwrap_or_default();
    watch::baseline(&mut watch, &comments);
    store.save(&watch).await?;
    Ok(Some(watch))
}

/// Turn auto-fix on or off; turning it on gives it a fresh budget.
pub async fn set_autofix(session_key: &str, enabled: bool) -> Result<PrWatch> {
    let store = store().context("pull request watching is not available")?;
    let mut watch = store
        .get(session_key)
        .await?
        .context("this session has no watched pull request")?;
    watch.autofix = enabled;
    if enabled {
        watch.wakes = 0;
    }
    store.save(&watch).await?;
    Ok(watch)
}
