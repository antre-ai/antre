//! Apply `antre.toml` changes while the gateway runs.
//!
//! The new config replaces the gateway's snapshot. Code that reads the config
//! when it acts (chat turns, tool calls) sees the change on its next use; a run
//! already in progress keeps the snapshot it started with and is never
//! interrupted. Settings captured at startup are reported as needing a
//! restart (see [`antre_config::reload::LIVE_PATHS`]).

use std::sync::{Arc, atomic::Ordering};

use {
    antre_config::{AntreConfig, reload::ReloadPlan},
    tracing::{info, warn},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

/// Event broadcast after a reload, with the plan as payload.
pub const RELOADED_EVENT: &str = "config.reloaded";

/// Re-read the config from disk and apply what can be applied.
pub async fn reload(state: &Arc<GatewayState>) -> ReloadPlan {
    let new = match tokio::task::spawn_blocking(antre_config::discover_and_load).await {
        Ok(config) => config,
        Err(error) => {
            warn!(%error, "config reload: loading the file failed");
            return ReloadPlan::default();
        },
    };
    apply(state, with_startup_overrides(state, new)).await
}

/// Re-apply what startup forced over the file, so it does not read as a change.
fn with_startup_overrides(state: &GatewayState, mut config: AntreConfig) -> AntreConfig {
    if state.tls_forced_off.load(Ordering::Relaxed) {
        config.tls.enabled = false;
    }
    config
}

/// Reload after a save and report what changed since `before`, whether this
/// call or the file watcher applied it first.
pub async fn reload_since(state: &Arc<GatewayState>, before: &AntreConfig) -> ReloadPlan {
    reload(state).await;
    antre_config::reload::plan(before, &state.config())
}

/// Swap in `new` and run the side effects of the settings that changed.
pub async fn apply(state: &Arc<GatewayState>, new: AntreConfig) -> ReloadPlan {
    let old = state.config();
    let plan = antre_config::reload::plan(&old, &new);
    if plan.is_empty() {
        return plan;
    }
    let timeout = new.mcp.request_timeout_secs;
    state.replace_config(new);

    if plan.touches("mcp.request_timeout_secs")
        && let Err(error) = state.services.mcp.update_request_timeout(timeout).await
    {
        warn!(%error, "config reload: could not apply mcp.request_timeout_secs");
    }

    if (plan.touches("providers") || plan.touches("env"))
        && let Some(accounts) = &state.services.provider_accounts
    {
        accounts.sources_changed().await;
    }

    if plan.needs_restart() {
        warn!(
            applied = ?plan.applied,
            restart_required = ?plan.restart_required,
            "config reloaded; some settings need a restart"
        );
    } else {
        info!(applied = ?plan.applied, "config reloaded");
    }
    broadcast(
        state,
        RELOADED_EVENT,
        serde_json::to_value(&plan).unwrap_or_default(),
        BroadcastOpts::default(),
    )
    .await;
    plan
}

/// Watch the config file and reload on every change.
#[cfg(feature = "file-watcher")]
pub fn spawn_watcher(state: Arc<GatewayState>) {
    use notify_debouncer_full::{new_debouncer, notify::RecursiveMode};

    let Some(path) = antre_config::loader::find_config_file() else {
        return;
    };
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    let (Some(dir), Some(name)) = (path.parent().map(ToOwned::to_owned), path.file_name()) else {
        return;
    };
    let name = name.to_owned();
    let (tx, mut rx) = tokio::sync::mpsc::channel::<()>(8);
    let debouncer = new_debouncer(
        std::time::Duration::from_millis(500),
        None,
        move |result: notify_debouncer_full::DebounceEventResult| {
            let touched = result.is_ok_and(|events| {
                events
                    .iter()
                    .flat_map(|event| &event.paths)
                    .any(|changed| changed.file_name() == Some(name.as_os_str()))
            });
            if touched {
                let _ = tx.try_send(());
            }
        },
    );
    let mut debouncer = match debouncer {
        Ok(debouncer) => debouncer,
        Err(error) => {
            warn!(%error, "config watcher unavailable; changes apply after a restart");
            return;
        },
    };
    if let Err(error) = debouncer.watch(&dir, RecursiveMode::NonRecursive) {
        warn!(%error, path = %dir.display(), "config watcher unavailable; changes apply after a restart");
        return;
    }
    info!(path = %path.display(), "watching config for changes");
    tokio::spawn(async move {
        let _debouncer = debouncer;
        while rx.recv().await.is_some() {
            reload(&state).await;
        }
    });
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn test_state() -> Arc<GatewayState> {
        GatewayState::new(
            crate::auth::ResolvedAuth {
                mode: crate::auth::AuthMode::Token,
                token: None,
                password: None,
            },
            crate::services::GatewayServices::noop(),
        )
    }

    #[tokio::test]
    async fn tls_forced_off_at_startup_is_not_a_change() {
        let state = test_state();
        let mut file = (*state.config()).clone();
        file.tls.enabled = true;
        let mut running = file.clone();
        running.tls.enabled = false;
        state.replace_config(running);

        assert_eq!(
            antre_config::reload::plan(
                &state.config(),
                &with_startup_overrides(&state, file.clone())
            )
            .restart_required,
            vec!["tls.enabled"]
        );
        state.tls_forced_off.store(true, Ordering::Relaxed);
        assert!(
            apply(&state, with_startup_overrides(&state, file))
                .await
                .is_empty()
        );
    }

    #[tokio::test]
    async fn apply_swaps_the_snapshot_and_reports_the_plan() {
        let state = test_state();
        let mut new = (*state.config()).clone();
        new.tools.agent_max_iterations = Some(32);
        new.server.port = new.server.port.wrapping_add(1);

        let before = state.config();
        let plan = apply(&state, new.clone()).await;
        assert_eq!(plan.applied, vec!["tools.agent_max_iterations"]);
        assert_eq!(plan.restart_required, vec!["server.port"]);
        assert_ne!(before.tools.agent_max_iterations, Some(32));
        assert_eq!(state.config().tools.agent_max_iterations, Some(32));
        assert!(apply(&state, new).await.is_empty());
    }
}
