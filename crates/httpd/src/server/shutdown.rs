//! Signal handling for the standalone gateway: flush instrumentation, stop
//! connectors and tunnels, and shut the browser pool down before exiting.

use super::*;

use super::launch::StartupStatus;

/// Resources released when the gateway receives a shutdown signal.
pub(super) struct ShutdownHooks {
    pub state: Arc<GatewayState>,
    pub browser: Arc<dyn antre_gateway::services::BrowserService>,
    pub status: Option<Arc<dyn StartupStatus>>,
    #[cfg(feature = "mdns")]
    pub mdns: Option<Box<dyn FnOnce() + Send>>,
    /// Tailscale mode to reset on exit, when configured to do so.
    #[cfg(feature = "tailscale")]
    pub tailscale_reset: Option<TailscaleMode>,
}

/// Whole graceful shutdown, kept well under the 30 s `TimeoutStopSec` of the
/// generated systemd units so the service never reaches SIGKILL.
const SHUTDOWN_BUDGET: std::time::Duration = std::time::Duration::from_secs(20);

/// Each step that waits on something outside the process.
const STEP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

async fn graceful_shutdown(hooks: ShutdownHooks) {
    #[cfg(feature = "connectors")]
    if tokio::time::timeout(STEP_TIMEOUT, hooks.state.shutdown_connectors())
        .await
        .is_err()
    {
        warn!(
            timeout_secs = STEP_TIMEOUT.as_secs(),
            "connectors did not stop in time"
        );
    }
    #[cfg(feature = "mdns")]
    if let Some(shutdown_mdns) = hooks.mdns {
        shutdown_mdns();
    }
    #[cfg(feature = "tailscale")]
    if let Some(ts_mode) = hooks.tailscale_reset {
        info!("shutting down tailscale {ts_mode}");
        let manager = CliTailscaleManager::new();
        match tokio::time::timeout(STEP_TIMEOUT, manager.disable()).await {
            Ok(Ok(())) => {},
            Ok(Err(e)) => warn!("failed to reset tailscale on exit: {e}"),
            Err(_) => warn!("tailscale reset did not finish in time"),
        }
    }
    hooks.state.instrumentation.shutdown(STEP_TIMEOUT).await;
    info!(
        grace_secs = STEP_TIMEOUT.as_secs(),
        "shutting down browser pool"
    );
    if hooks.browser.shutdown_with_grace(STEP_TIMEOUT).await {
        info!(
            grace_secs = STEP_TIMEOUT.as_secs(),
            "browser pool shut down"
        );
    } else {
        warn!(
            grace_secs = STEP_TIMEOUT.as_secs(),
            "browser pool shutdown exceeded grace period, forcing process exit"
        );
    }
}

#[allow(clippy::expect_used)]
pub(super) fn spawn_shutdown_handler(hooks: ShutdownHooks) {
    tokio::spawn(async move {
        #[cfg(unix)]
        let signal_name: &str = {
            use tokio::signal::unix::{SignalKind, signal};
            let mut sigterm =
                signal(SignalKind::terminate()).expect("failed to register SIGTERM handler");
            let mut sighup =
                signal(SignalKind::hangup()).expect("failed to register SIGHUP handler");
            tokio::select! {
                result = tokio::signal::ctrl_c() => {
                    if result.is_err() { return; }
                    "SIGINT"
                }
                result = sigterm.recv() => {
                    if result.is_none() { return; }
                    "SIGTERM"
                }
                result = sighup.recv() => {
                    if result.is_none() { return; }
                    "SIGHUP"
                }
            }
        };
        #[cfg(not(unix))]
        let signal_name: &str = {
            if tokio::signal::ctrl_c().await.is_err() {
                return;
            }
            "SIGINT"
        };
        if let Some(status) = hooks.status.as_ref() {
            status.clear();
        }
        let instrumentation = Arc::clone(&hooks.state.instrumentation);
        if signal_name == "SIGINT" {
            info!("received SIGINT, flushing instrumentation before exit");
            instrumentation
                .shutdown(std::time::Duration::from_secs(1))
                .await;
            std::process::exit(0);
        }
        info!(signal = signal_name, "starting graceful shutdown");
        if tokio::time::timeout(SHUTDOWN_BUDGET, graceful_shutdown(hooks))
            .await
            .is_err()
        {
            warn!(
                budget_secs = SHUTDOWN_BUDGET.as_secs(),
                "graceful shutdown exceeded its budget, exiting now"
            );
        }

        std::process::exit(0);
    });
}
