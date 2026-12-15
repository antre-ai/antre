//! Guards for the shared model-list chain. They exist because Kimi Code kept
//! a hard-coded list (with Moonshot ids the plan does not accept) after the
//! catalog landed, so K3.1 Pro never appeared: every built-in provider must
//! list its models through [`BuiltinModelList::resolve`], and every hard list
//! must match what models.dev says the provider serves.

use std::collections::{HashMap, HashSet};

use {
    antre_config::schema::{KNOWN_PROVIDER_NAMES, ProviderEntry, ProvidersConfig},
    antre_model_catalog::{ModelCatalog, ModelKind, models_dev::ModelsDevCatalog, providers},
    secrecy::SecretString,
};

use {super::*, crate::registry::ProviderRegistry};

/// Hosted providers without a models.dev listing entry, and why.
const UNLISTED_PROVIDERS: &[(&str, &str)] = &[(
    "openai-codex",
    "models.dev has no Codex entry; OpenAI's list includes API-only models Codex rejects",
)];

/// Providers whose registration needs an OAuth login, so the offline
/// registration test cannot build them; their list still goes through
/// `resolve` in `dynamic_source_list`.
const OAUTH_ONLY: &[&str] = &["openai-codex", "github-copilot"];

fn bundled_models_dev() -> ModelsDevCatalog {
    antre_model_catalog::snapshot::bundled_models_dev().expect("bundled models.dev snapshot")
}

fn bundled_catalog() -> ModelCatalog {
    ModelCatalog::bundled().expect("bundled catalog")
}

fn offered(name: &str, entry: ProviderEntry) -> ProvidersConfig {
    let mut config = ProvidersConfig {
        offered: vec![name.into()],
        ..ProvidersConfig::default()
    };
    config.providers.insert(name.into(), entry);
    config
}

fn with_key() -> ProviderEntry {
    ProviderEntry {
        api_key: Some(SecretString::from("test-key")),
        ..ProviderEntry::default()
    }
}

fn ids(models: &[DiscoveredModel]) -> Vec<&str> {
    models.iter().map(|model| model.id.as_str()).collect()
}

fn hosted(provider: &'static str, hard_list: HardList) -> BuiltinModelList {
    BuiltinModelList {
        provider,
        policy: ListPolicy::Hosted,
        hard_list,
    }
}

#[test]
fn every_known_provider_has_a_model_list() {
    for name in KNOWN_PROVIDER_NAMES {
        assert!(
            builtin_model_list(name).is_some(),
            "{name} is a known provider without an entry in registry/model_list.rs"
        );
    }
    for name in builtin_provider_names() {
        assert!(KNOWN_PROVIDER_NAMES.contains(&name), "{name}");
        assert_eq!(
            builtin_model_list(name).map(|list| list.provider),
            Some(name)
        );
    }
}

#[test]
fn hosted_providers_list_from_models_dev_or_say_why() {
    for name in builtin_provider_names() {
        let Some(list) = builtin_model_list(name) else {
            continue;
        };
        let listed = !providers::listing_ids(name).is_empty();
        let exempt = UNLISTED_PROVIDERS
            .iter()
            .any(|(provider, _)| *provider == name);
        if list.policy == ListPolicy::Hosted {
            assert!(
                listed != exempt,
                "{name}: a hosted provider needs a models.dev listing entry \
                 (antre_model_catalog::providers::mapping) or an UNLISTED_PROVIDERS reason, not both"
            );
        } else {
            assert!(!exempt, "{name} is not hosted");
        }
    }
}

#[test]
fn bundled_snapshot_covers_every_listing_entry() {
    let models_dev = bundled_models_dev();
    let catalog = bundled_catalog();
    for name in builtin_provider_names() {
        for entry in providers::listing_ids(name) {
            let chat = models_dev
                .providers
                .get(*entry)
                .map(|models| {
                    models
                        .iter()
                        .filter(|model| model.kind_or_default() == ModelKind::Chat)
                        .count()
                })
                .unwrap_or_default();
            assert!(
                chat > 0,
                "{name}: models.dev entry {entry} has no chat models"
            );
        }
        if !providers::listing_ids(name).is_empty() {
            assert!(
                !catalog.models_of_kind(name, ModelKind::Chat).is_empty(),
                "{name} lists no chat model from the bundled catalog"
            );
        }
    }
}

/// Every hard-coded id must be served by the provider, per its models.dev
/// listing entries (each regional one), and still be active. This is the
/// check that `kimi-code` shipping Moonshot's `kimi-k3` would have failed.
#[test]
fn hard_list_ids_exist_at_the_provider_and_are_active() {
    let models_dev = bundled_models_dev();
    let catalog = bundled_catalog();
    let mut problems = Vec::new();
    for name in builtin_provider_names() {
        let Some(list) = builtin_model_list(name) else {
            continue;
        };
        let hard = list.hard_list.models();
        if hard.is_empty() {
            continue;
        }
        let mapping = providers::mapping(name);
        let entries = if mapping.listing.is_empty() {
            mapping.metadata
        } else {
            mapping.listing
        };
        assert!(
            !entries.is_empty(),
            "{name} has a hard list and no models.dev mapping"
        );
        for entry in entries {
            let served: HashSet<&str> = models_dev
                .providers
                .get(*entry)
                .into_iter()
                .flatten()
                .map(|model| model.id.as_str())
                .collect();
            for model in &hard {
                if !served.contains(model.id.as_str()) {
                    problems.push(format!("{name}::{} is not served by {entry}", model.id));
                }
            }
        }
        for model in &hard {
            if catalog
                .resolve(name, &model.id, None)
                .status()
                .is_deprecated()
            {
                problems.push(format!("{name}::{} is deprecated", model.id));
            }
        }
    }
    assert!(
        problems.is_empty(),
        "stale hard-coded ids:\n{}",
        problems.join("\n")
    );
}

/// With no network and no cached discovery, every provider that registers
/// with an API key must list what the catalog lists, never its hard list.
#[test]
fn registration_without_network_lists_catalog_models() {
    let mut checked = 0usize;
    for name in builtin_provider_names() {
        let Some(list) = builtin_model_list(name) else {
            continue;
        };
        if list.policy != ListPolicy::Hosted
            || OAUTH_ONLY.contains(&name)
            || providers::listing_ids(name).is_empty()
        {
            continue;
        }
        let def = OPENAI_COMPAT_PROVIDERS
            .iter()
            .find(|def| def.config_name == name);
        if def.is_some_and(|def| {
            def.resolve_base_url(&ProvidersConfig::default(), &HashMap::new())
                .is_none()
        }) {
            continue;
        }
        let config = offered(name, with_key());
        let registry = ProviderRegistry::from_config_with_static_catalogs(
            &config,
            &HashMap::new(),
            HashMap::new(),
        );
        let registered: HashSet<String> = registry
            .list_models()
            .iter()
            .filter(|model| model.provider == name)
            .map(|model| crate::model_id::raw_model_id(&model.id).to_string())
            .collect();
        let expected: HashSet<String> = catalog_chat_models(name, CATALOG_LIST_LIMIT)
            .into_iter()
            .map(|model| model.id)
            .collect();
        assert!(!expected.is_empty(), "{name}");
        assert_eq!(
            registered, expected,
            "{name} did not register the catalog's list"
        );
        checked += 1;
    }
    assert!(checked >= 30, "only {checked} providers checked");
}

#[cfg(feature = "provider-kimi-code")]
#[test]
fn kimi_code_lists_plan_ids_from_the_snapshot_offline() {
    let config = offered("kimi-code", with_key());
    let registry = ProviderRegistry::from_config_with_static_catalogs(
        &config,
        &HashMap::new(),
        HashMap::new(),
    );
    let ids: Vec<&str> = registry
        .list_models()
        .iter()
        .filter(|model| model.provider == "kimi-code")
        .map(|model| model.id.as_str())
        .collect();
    assert!(ids.contains(&"kimi-code::k3.1-pro"), "{ids:?}");
    assert!(ids.contains(&"kimi-code::k3.1-pro-highspeed"), "{ids:?}");
    assert!(!ids.iter().any(|id| id.contains("kimi-k3")), "{ids:?}");

    let pro = registry
        .list_models()
        .iter()
        .find(|model| model.id == "kimi-code::k3.1-pro")
        .expect("k3.1-pro");
    assert_eq!(pro.capabilities.context_window, 1_048_576);
    assert!(pro.capabilities.reasoning);
    assert!(pro.capabilities.vision);
    assert!(pro.recommended);

    // A session saved with the old Open Platform id moves to the plan's id.
    let provider = registry.get("kimi-code::kimi-k3").expect("replacement");
    assert_eq!(provider.id(), "kimi-code::k3.1-pro");
    assert!(registry.get("kimi-code::kimi-k1").is_none());
}

#[test]
fn moonshot_gets_k31_metadata_from_the_catalog() {
    let config = offered("moonshot", with_key());
    let registry = ProviderRegistry::from_config_with_static_catalogs(
        &config,
        &HashMap::new(),
        HashMap::new(),
    );
    let pro = registry
        .list_models()
        .iter()
        .find(|model| model.id == "moonshot::kimi-k3.1-pro")
        .expect("kimi-k3.1-pro");
    assert_eq!(pro.capabilities.context_window, 1_048_576);
    assert!(pro.capabilities.reasoning);
    let resolved = crate::registry::catalog_bridge::resolve("moonshot", "kimi-k3.1-pro", None);
    assert_eq!(resolved.known_context_window(), Some(1_048_576));
}

#[test]
fn china_plan_endpoint_selects_its_models_dev_entry() {
    let list = builtin_model_list("kimi-code").expect("kimi-code");
    let config = offered("kimi-code", with_key());
    let resolved = list.resolve(&config, Some("https://api.kimi.com/coding/v1"), None);
    assert_eq!(resolved.origin, ListOrigin::Catalog);
    assert!(ids(&resolved.models).contains(&"k3.1-pro"));
    // Other tests resolve kimi-code against the global endpoint in parallel,
    // so select and read under one write lock.
    let selected = |base_url: &str| {
        antre_model_catalog::global::write(|catalog| {
            catalog.select_listing_for_base_url("kimi-code", base_url);
            catalog.listing_provider("kimi-code")
        })
    };
    assert_eq!(
        selected("https://api.kimi.com/coding/v1"),
        Some("kimi-code-plan-cn".to_string())
    );
    assert_eq!(
        selected("https://api.kimi.ai/coding/v1"),
        Some("kimi-code-plan-global".to_string())
    );
}

#[test]
fn custom_provider_on_a_plan_endpoint_inherits_its_list() {
    let catalog = bundled_catalog();
    let entry = catalog
        .models_dev_provider_for_base_url("https://api.kimi.ai/coding/v1")
        .expect("plan endpoint");
    let mut catalog = catalog;
    catalog.set_provider_alias("custom-kimi", &entry);
    assert!(
        catalog
            .known_ids("custom-kimi")
            .contains(&"k3.1-pro".to_string())
    );
}

#[test]
fn fetch_models_false_lists_only_pins() {
    let list = builtin_model_list("kimi-code").expect("kimi-code");
    let config = offered("kimi-code", ProviderEntry {
        fetch_models: false,
        models: vec!["k3".into()],
        ..with_key()
    });
    let live = vec![DiscoveredModel::new("k3.1-pro", "Kimi K3.1 Pro")];
    let resolved = list.resolve(&config, None, Some(&live));
    assert_eq!(resolved.origin, ListOrigin::Config);
    assert_eq!(ids(&resolved.models), ["k3"]);
}

#[test]
fn pins_come_first_then_the_chain() {
    let list = builtin_model_list("kimi-code").expect("kimi-code");
    let config = offered("kimi-code", ProviderEntry {
        models: vec!["my-private-model".into()],
        ..with_key()
    });
    let resolved = list.resolve(&config, None, None);
    assert_eq!(resolved.origin, ListOrigin::Catalog);
    assert_eq!(resolved.models[0].id, "my-private-model");
    assert!(ids(&resolved.models).contains(&"k3.1-pro"));
}

#[test]
fn live_list_wins_and_keeps_ids_models_dev_does_not_know() {
    let list = builtin_model_list("kimi-code").expect("kimi-code");
    let config = offered("kimi-code", with_key());
    // The plan stopped serving k3.1-pro-highspeed and added an id models.dev
    // has not seen yet: live is what the account can use.
    let live = vec![
        DiscoveredModel::new("k3.1-pro", "Kimi K3.1 Pro"),
        DiscoveredModel::new("k4-preview", "Kimi K4 Preview"),
    ];
    let resolved = list.resolve(&config, None, Some(&live));
    assert_eq!(resolved.origin, ListOrigin::Live);
    assert_eq!(ids(&resolved.models), ["k3.1-pro", "k4-preview"]);
}

#[test]
fn empty_or_failed_live_answer_falls_back_to_the_catalog() {
    let list = builtin_model_list("mistral").expect("mistral");
    let config = offered("mistral", with_key());
    let empty = Vec::new();
    for live in [None, Some(&empty)] {
        let resolved = list.resolve(&config, None, live);
        assert_eq!(resolved.origin, ListOrigin::Catalog);
        assert!(!resolved.models.is_empty());
    }
}

#[test]
fn hard_list_is_the_last_resort_only() {
    let list = hosted(
        "provider-without-catalog",
        HardList::Pairs(&[("only-model", "Only Model")]),
    );
    let config = ProvidersConfig::default();
    let resolved = list.resolve(&config, None, None);
    assert_eq!(resolved.origin, ListOrigin::HardList);
    assert_eq!(ids(&resolved.models), ["only-model"]);

    let none = hosted("provider-without-catalog", HardList::None).resolve(&config, None, None);
    assert_eq!(none.origin, ListOrigin::Empty);
    assert!(none.models.is_empty());
}

#[test]
fn local_servers_and_deployments_never_get_published_lists() {
    let config = ProvidersConfig::default();
    let ollama = builtin_model_list("ollama").expect("ollama");
    assert_eq!(ollama.policy, ListPolicy::LocalServer);
    assert_eq!(
        ollama.resolve(&config, None, None).origin,
        ListOrigin::Empty
    );
    let lmstudio = builtin_model_list("lmstudio").expect("lmstudio");
    let live = vec![DiscoveredModel::new("qwen-local", "Qwen local")];
    assert_eq!(ids(&lmstudio.resolve(&config, None, Some(&live)).models), [
        "qwen-local"
    ]);

    let azure = builtin_model_list("azure").expect("azure");
    assert_eq!(azure.policy, ListPolicy::Deployments);
    let pinned = offered("azure", ProviderEntry {
        models: vec!["my-gpt-deployment".into()],
        ..with_key()
    });
    let resolved = azure.resolve(&pinned, None, None);
    assert_eq!(resolved.origin, ListOrigin::Config);
    assert_eq!(ids(&resolved.models), ["my-gpt-deployment"]);
}

#[test]
fn live_answer_keeps_hard_list_capabilities() {
    let openai = builtin_model_list("openai").expect("openai");
    let hard = openai.hard_list.models();
    let Some(with_caps) = hard.iter().find(|model| model.capabilities.is_some()) else {
        return;
    };
    let live = vec![DiscoveredModel::new(with_caps.id.clone(), "")];
    let resolved = openai.resolve(&ProvidersConfig::default(), None, Some(&live));
    assert_eq!(resolved.models[0].capabilities, with_caps.capabilities);
}
