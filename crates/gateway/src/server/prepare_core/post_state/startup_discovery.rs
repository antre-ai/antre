//! Background model discovery for providers whose model lists were deferred
//! at startup.

use std::{collections::HashMap, sync::Arc, time::Duration};

use {
    antre_config::AntreConfig,
    antre_providers::{DiscoveryReport, PendingDiscoveries, ProviderRegistry},
    tracing::{debug, info, warn},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    provider_setup::{ProviderAccounts, RegistryTurn},
    server::{
        CoreStartupProfile, helpers::restore_saved_local_llm_models,
        provider_accounts::FirstDiscovery,
    },
    state::GatewayState,
};

/// Waits before asking again the providers out of reach: the network
/// is often not up yet when the gateway starts with the machine.
const RETRY_DELAYS: &[Duration] = &[
    Duration::from_secs(5),
    Duration::from_secs(20),
    Duration::from_secs(60),
    Duration::from_secs(180),
    Duration::from_secs(600),
];

struct StartupDiscovery {
    accounts: ProviderAccounts,
    /// Every round installs under the turn of the first one, so that a
    /// rebuild started meanwhile (a key saved in the UI) always wins.
    turn: RegistryTurn,
    state: Arc<GatewayState>,
    #[cfg(feature = "local-llm")]
    local_llm: Option<Arc<crate::local_llm_setup::LiveLocalLlmService>>,
    #[cfg(feature = "local-llm")]
    local_idle_timeout: Option<u64>,
}

async fn collect(pending: PendingDiscoveries) -> Option<DiscoveryReport> {
    match tokio::task::spawn_blocking(move || DiscoveryReport::collect(pending)).await {
        Ok(report) => Some(report),
        Err(error) => {
            warn!(
                error = %error,
                "startup background model discovery worker failed while collecting results"
            );
            None
        },
    }
}

impl StartupDiscovery {
    /// Rebuild the registry from `models`. `false` when a newer one is in use.
    async fn install(
        &self,
        models: &HashMap<String, Vec<antre_providers::DiscoveredModel>>,
    ) -> bool {
        let started = std::time::Instant::now();
        let prefetched_models: usize = models.values().map(Vec::len).sum();
        let providers = self.accounts.config();
        let env = self.accounts.env();
        let context_windows = self.accounts.context_windows().clone();
        let models = models.clone();
        let rebuilt = match tokio::task::spawn_blocking(move || {
            let mut registry = ProviderRegistry::from_config_with_prefetched(
                &providers,
                &env,
                &models,
                context_windows,
            );
            restore_saved_local_llm_models(&mut registry, &providers);
            registry
        })
        .await
        {
            Ok(rebuilt) => rebuilt,
            Err(error) => {
                warn!(
                    error = %error,
                    "startup background model discovery worker failed while rebuilding registry"
                );
                return false;
            },
        };

        let provider_summary = rebuilt.provider_summary();
        let model_count = rebuilt.list_models().len();
        if !self.accounts.install(self.turn, rebuilt).await {
            debug!("startup model discovery dropped, the accounts changed meanwhile");
            return false;
        }

        // Re-populate the lifecycle manager so it tracks the same
        // Arcs the rebuilt registry uses for inference.
        #[cfg(feature = "local-llm")]
        if let Some(local_llm) = &self.local_llm {
            local_llm.lifecycle().clear().await;
            local_llm.populate_lifecycle(self.local_idle_timeout).await;
        }

        info!(
            provider_summary = %provider_summary,
            models = model_count,
            prefetched_models,
            elapsed_ms = started.elapsed().as_millis(),
            "startup background model discovery complete, provider registry updated"
        );

        broadcast(
            &self.state,
            "models.updated",
            serde_json::json!({
                "reason": "startup-discovery",
                "models": model_count,
                "providerSummary": provider_summary,
            }),
            BroadcastOpts::default(),
        )
        .await;
        true
    }

    async fn retry_unreachable(&self, mut report: DiscoveryReport, delays: &[Duration]) {
        for (index, delay) in delays.iter().enumerate() {
            if report.unreachable.is_empty() {
                return;
            }
            info!(
                providers = ?report.unreachable,
                delay_secs = delay.as_secs(),
                "some providers could not be reached for model discovery, trying again later"
            );
            tokio::time::sleep(*delay).await;
            if !self.accounts.is_latest(self.turn) {
                debug!("the accounts changed, stopping startup discovery retries");
                return;
            }
            let pending = ProviderRegistry::retry_discoveries(
                &self.accounts.config(),
                &self.accounts.env(),
                &report.unreachable,
                index + 1,
            );
            let Some(retried) = collect(pending).await else {
                return;
            };
            let found = !retried.models.is_empty();
            report.absorb(retried);
            if found && !self.install(&report.models).await {
                return;
            }
        }
        if !report.unreachable.is_empty() {
            warn!(
                providers = ?report.unreachable,
                "some providers are still unreachable; refresh their models from the settings once they answer"
            );
        }
    }
}

/// Headless profiles wait for the first round; others run it in the
/// background. Retries never hold the startup.
pub(super) async fn run(
    profile: CoreStartupProfile,
    discovery: FirstDiscovery,
    accounts: &ProviderAccounts,
    state: &Arc<GatewayState>,
    #[cfg_attr(not(feature = "local-llm"), allow(unused_variables))] config: &AntreConfig,
    #[cfg(feature = "local-llm")] local_llm_service: Option<
        &Arc<crate::local_llm_setup::LiveLocalLlmService>,
    >,
) {
    let FirstDiscovery { turn, pending } = discovery;
    if pending.is_empty() {
        debug!("startup model discovery skipped, no pending provider discoveries");
        return;
    }
    let discovery = StartupDiscovery {
        accounts: accounts.clone(),
        turn,
        state: Arc::clone(state),
        #[cfg(feature = "local-llm")]
        local_llm: local_llm_service.cloned(),
        #[cfg(feature = "local-llm")]
        local_idle_timeout: config
            .providers
            .get("local")
            .or_else(|| config.providers.get("local-llm"))
            .and_then(|entry| entry.idle_timeout_secs),
    };
    let first_round = async move {
        let report = collect(pending).await?;
        discovery
            .install(&report.models)
            .await
            .then_some((discovery, report))
    };
    let retries = |outcome: Option<(StartupDiscovery, DiscoveryReport)>| async move {
        if let Some((discovery, report)) = outcome {
            discovery.retry_unreachable(report, RETRY_DELAYS).await;
        }
    };
    if profile.is_headless() {
        let outcome = first_round.await;
        tokio::spawn(retries(outcome));
    } else {
        tokio::spawn(async move { retries(first_round.await).await });
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
