//! The one model-list chain every built-in provider goes through: config
//! pins, then live `/models` (cached on disk), then the model catalog
//! (models.dev refreshed, then bundled), then the provider's hard-coded list.
//! See `docs/src/model-catalog.md`, "Which models a provider lists".

use antre_config::schema::ProvidersConfig;

use crate::{
    config_helpers::{configured_models_for_provider, should_fetch_models},
    discovered_model::{
        DiscoveredModel, catalog_to_discovered, merge_discovered_with_fallback_catalog,
        merge_preferred_and_discovered_models,
    },
    model_catalogs::{ANTHROPIC_MODELS, OPENAI_COMPAT_PROVIDERS, catalog_chat_models},
};

/// Most catalog models offered for one provider when live discovery has
/// nothing (routers publish hundreds).
pub(crate) const CATALOG_LIST_LIMIT: usize = 40;

/// What kind of list a provider has.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ListPolicy {
    /// A hosted API: live, then the catalog, then the hard list.
    Hosted,
    /// A server on the user's machine: only what it reports is installed.
    LocalServer,
    /// The user names deployments (Azure): only configured models.
    Deployments,
}

/// A provider's hard-coded fallback list, used only when neither live
/// discovery nor the catalog has models.
#[derive(Debug, Clone, Copy)]
pub(crate) enum HardList {
    None,
    Pairs(&'static [(&'static str, &'static str)]),
    Built(fn() -> Vec<DiscoveredModel>),
}

impl HardList {
    pub(crate) fn models(self) -> Vec<DiscoveredModel> {
        match self {
            Self::None => Vec::new(),
            Self::Pairs(pairs) => catalog_to_discovered(pairs, 2),
            Self::Built(build) => build(),
        }
    }
}

/// How a built-in provider's model list is built.
#[derive(Debug, Clone, Copy)]
pub(crate) struct BuiltinModelList {
    pub(crate) provider: &'static str,
    pub(crate) policy: ListPolicy,
    pub(crate) hard_list: HardList,
}

/// Where a provider's list came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ListOrigin {
    /// Discovery is off (`fetch_models = false`, `catalog = "static"`) or
    /// the provider only serves configured deployments.
    Config,
    Live,
    Catalog,
    HardList,
    Empty,
}

impl ListOrigin {
    #[cfg_attr(not(feature = "metrics"), allow(dead_code))]
    fn as_str(self) -> &'static str {
        match self {
            Self::Config => "config",
            Self::Live => "live",
            Self::Catalog => "catalog",
            Self::HardList => "hard_list",
            Self::Empty => "empty",
        }
    }
}

/// A provider's resolved list: configured pins first, then the chain's
/// winner.
#[derive(Debug, Clone)]
pub(crate) struct ModelList {
    pub(crate) models: Vec<DiscoveredModel>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) origin: ListOrigin,
}

/// Providers registered by their own code rather than the OpenAI-compatible
/// table.
const SPECIAL_PROVIDERS: &[&str] = &[
    "anthropic",
    "openai",
    "openai-codex",
    "github-copilot",
    "kimi-code",
    "opencode-zen",
    "local",
    "local-llm",
];

#[cfg(feature = "provider-openai-codex")]
const CODEX_HARD_LIST: HardList = HardList::Built(crate::openai_codex::default_model_catalog);
#[cfg(not(feature = "provider-openai-codex"))]
const CODEX_HARD_LIST: HardList = HardList::None;

#[cfg(feature = "provider-github-copilot")]
const COPILOT_HARD_LIST: HardList = HardList::Built(crate::github_copilot::default_model_catalog);
#[cfg(not(feature = "provider-github-copilot"))]
const COPILOT_HARD_LIST: HardList = HardList::None;

#[cfg(feature = "provider-kimi-code")]
const KIMI_CODE_HARD_LIST: HardList = HardList::Pairs(crate::kimi_code::KIMI_CODE_MODELS);
#[cfg(not(feature = "provider-kimi-code"))]
const KIMI_CODE_HARD_LIST: HardList = HardList::None;

/// Every built-in provider name: the OpenAI-compatible table and the
/// providers with their own registration.
pub(crate) fn builtin_provider_names() -> Vec<&'static str> {
    OPENAI_COMPAT_PROVIDERS
        .iter()
        .map(|def| def.config_name)
        .chain(SPECIAL_PROVIDERS.iter().copied())
        .collect()
}

/// How `provider`'s list is built; `None` for custom providers.
pub(crate) fn builtin_model_list(provider: &str) -> Option<BuiltinModelList> {
    if let Some(name) = SPECIAL_PROVIDERS
        .iter()
        .copied()
        .find(|name| *name == provider)
    {
        let (policy, hard_list) = match name {
            "anthropic" => (ListPolicy::Hosted, HardList::Pairs(ANTHROPIC_MODELS)),
            "openai" => (
                ListPolicy::Hosted,
                HardList::Built(crate::openai::default_model_catalog),
            ),
            "openai-codex" => (ListPolicy::Hosted, CODEX_HARD_LIST),
            "github-copilot" => (ListPolicy::Hosted, COPILOT_HARD_LIST),
            "kimi-code" => (ListPolicy::Hosted, KIMI_CODE_HARD_LIST),
            "opencode-zen" => (
                ListPolicy::Hosted,
                HardList::Pairs(crate::opencode_zen::OPENCODE_ZEN_MODELS),
            ),
            _ => (ListPolicy::LocalServer, HardList::None),
        };
        return Some(BuiltinModelList {
            provider: name,
            policy,
            hard_list,
        });
    }
    let def = OPENAI_COMPAT_PROVIDERS
        .iter()
        .find(|def| def.config_name == provider)?;
    let policy = if def.local_only {
        ListPolicy::LocalServer
    } else if def.requires_model {
        ListPolicy::Deployments
    } else {
        ListPolicy::Hosted
    };
    let hard_list = if def.models.is_empty() {
        HardList::None
    } else {
        HardList::Pairs(def.models)
    };
    Some(BuiltinModelList {
        provider: def.config_name,
        policy,
        hard_list,
    })
}

impl BuiltinModelList {
    /// The list `provider` registers. `live` is this run's discovery result
    /// or the last good one from the disk cache; `base_url` picks the
    /// catalog's regional entry (Kimi Code global or China plan).
    pub(crate) fn resolve(
        &self,
        config: &ProvidersConfig,
        base_url: Option<&str>,
        live: Option<&Vec<DiscoveredModel>>,
    ) -> ModelList {
        if let Some(base_url) = base_url {
            antre_model_catalog::global::write(|catalog| {
                catalog.select_listing_for_base_url(self.provider, base_url);
            });
        }
        let preferred = configured_models_for_provider(config, self.provider);
        let (discovered, origin) = if !should_fetch_models(config, self.provider)
            || self.policy == ListPolicy::Deployments
        {
            (Vec::new(), ListOrigin::Config)
        } else {
            self.chain(live)
        };
        let models = merge_preferred_and_discovered_models(preferred, discovered);
        let origin = if origin == ListOrigin::Empty && !models.is_empty() {
            ListOrigin::Config
        } else {
            origin
        };
        tracing::debug!(
            provider = self.provider,
            source = origin.as_str(),
            model_count = models.len(),
            "resolved provider model list"
        );
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            antre_metrics::model_catalog::PROVIDER_LISTS_TOTAL,
            antre_metrics::labels::PROVIDER => self.provider,
            antre_metrics::labels::SOURCE => origin.as_str()
        )
        .increment(1);
        ModelList { models, origin }
    }

    fn chain(&self, live: Option<&Vec<DiscoveredModel>>) -> (Vec<DiscoveredModel>, ListOrigin) {
        let hard = self.hard_list.models();
        if let Some(live) = live.filter(|models| !models.is_empty()) {
            report_live_divergence(self.provider, live);
            return (
                merge_discovered_with_fallback_catalog(live.clone(), hard),
                ListOrigin::Live,
            );
        }
        if self.policy == ListPolicy::LocalServer {
            return (Vec::new(), ListOrigin::Empty);
        }
        let catalog = catalog_chat_models(self.provider, CATALOG_LIST_LIMIT);
        if !catalog.is_empty() {
            return (
                merge_discovered_with_fallback_catalog(catalog, hard),
                ListOrigin::Catalog,
            );
        }
        if hard.is_empty() {
            return (Vec::new(), ListOrigin::Empty);
        }
        if !antre_model_catalog::providers::listing_ids(self.provider).is_empty() {
            tracing::warn!(
                provider = self.provider,
                "model catalog has no models for this provider; using the hard-coded list"
            );
        }
        (hard, ListOrigin::HardList)
    }
}

/// Log how a live answer differs from what models.dev publishes for the
/// provider. A plan may serve fewer models, and new ids appear live before
/// models.dev lists them, so neither is an error.
fn report_live_divergence(provider: &str, live: &[DiscoveredModel]) {
    let published = antre_model_catalog::global::read(|catalog| catalog.published_ids(provider));
    if published.is_empty() {
        return;
    }
    let served: std::collections::HashSet<&str> =
        live.iter().map(|model| model.id.as_str()).collect();
    let missing: Vec<&str> = published
        .iter()
        .map(String::as_str)
        .filter(|id| !served.contains(id))
        .collect();
    let unknown: Vec<&str> = live
        .iter()
        .map(|model| model.id.as_str())
        .filter(|id| !published.iter().any(|known| known == id))
        .collect();
    if missing.is_empty() && unknown.is_empty() {
        return;
    }
    tracing::debug!(
        provider,
        ?missing,
        ?unknown,
        "live model list differs from models.dev"
    );
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "model_list_tests.rs"]
mod tests;
