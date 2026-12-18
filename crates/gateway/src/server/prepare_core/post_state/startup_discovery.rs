//! Background model discovery for providers whose model lists were deferred
//! at startup.

use std::{collections::HashMap, sync::Arc, time::Duration};

use {
    antre_config::{AntreConfig, schema::ProvidersConfig},
    antre_providers::{DiscoveryReport, PendingDiscoveries, ProviderRegistry},
    tracing::{debug, info, warn},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    server::{CoreStartupProfile, helpers::restore_saved_local_llm_models},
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
    registry: Arc<tokio::sync::RwLock<ProviderRegistry>>,
    state: Arc<GatewayState>,
    providers: ProvidersConfig,
    env_overrides: HashMap<String, String>,
    global_cw_overrides: HashMap<String, u32>,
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
    /// Rebuild the registry from `models`. With `expected`, only when the
    /// registry is still that build: a rebuild made meanwhile (a key saved in
    /// the UI) is newer than this configuration. Returns the new build.
    async fn install(
        &self,
        models: &HashMap<String, Vec<antre_providers::DiscoveredModel>>,
        expected: Option<u64>,
    ) -> Option<u64> {
        let started = std::time::Instant::now();
        let prefetched_models: usize = models.values().map(Vec::len).sum();
        let providers = self.providers.clone();
        let env_overrides = self.env_overrides.clone();
        let global_cw_overrides = self.global_cw_overrides.clone();
        let models = models.clone();
        let mut rebuilt = match tokio::task::spawn_blocking(move || {
            ProviderRegistry::from_config_with_prefetched(
                &providers,
                &env_overrides,
                &models,
                global_cw_overrides,
            )
        })
        .await
        {
            Ok(rebuilt) => rebuilt,
            Err(error) => {
                warn!(
                    error = %error,
                    "startup background model discovery worker failed while rebuilding registry"
                );
                return None;
            },
        };

        restore_saved_local_llm_models(&mut rebuilt, &self.providers);
        let build = rebuilt.build_id();
        let provider_summary = rebuilt.provider_summary();
        let model_count = rebuilt.list_models().len();
        {
            let mut registry = self.registry.write().await;
            if expected.is_some_and(|expected| registry.build_id() != expected) {
                debug!("provider registry was rebuilt meanwhile, dropping the startup discovery");
                return None;
            }
            *registry = rebuilt;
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
        Some(build)
    }

    async fn retry_unreachable(
        &self,
        mut report: DiscoveryReport,
        mut build: u64,
        delays: &[Duration],
    ) {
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
            if self.registry.read().await.build_id() != build {
                debug!("provider registry was rebuilt, stopping startup discovery retries");
                return;
            }
            let pending = ProviderRegistry::retry_discoveries(
                &self.providers,
                &self.env_overrides,
                &report.unreachable,
                index + 1,
            );
            let Some(retried) = collect(pending).await else {
                return;
            };
            let found = !retried.models.is_empty();
            report.absorb(retried);
            if found {
                let Some(installed) = self.install(&report.models, Some(build)).await else {
                    return;
                };
                build = installed;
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
#[allow(clippy::too_many_arguments)]
pub(super) async fn run(
    profile: CoreStartupProfile,
    startup_discovery_pending: PendingDiscoveries,
    registry: &Arc<tokio::sync::RwLock<ProviderRegistry>>,
    state: &Arc<GatewayState>,
    effective_providers: &ProvidersConfig,
    config: &AntreConfig,
    config_env_overrides: &HashMap<String, String>,
    #[cfg(feature = "local-llm")] local_llm_service: Option<
        &Arc<crate::local_llm_setup::LiveLocalLlmService>,
    >,
) {
    if startup_discovery_pending.is_empty() {
        debug!("startup model discovery skipped, no pending provider discoveries");
        return;
    }
    let discovery = StartupDiscovery {
        registry: Arc::clone(registry),
        state: Arc::clone(state),
        providers: effective_providers.clone(),
        env_overrides: config_env_overrides.clone(),
        global_cw_overrides: antre_providers::extract_cw_overrides(&config.models),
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
        let report = collect(startup_discovery_pending).await?;
        let build = discovery.install(&report.models, None).await?;
        Some((discovery, report, build))
    };
    let retries = |outcome: Option<(StartupDiscovery, DiscoveryReport, u64)>| async move {
        if let Some((discovery, report, build)) = outcome {
            discovery
                .retry_unreachable(report, build, RETRY_DELAYS)
                .await;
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
