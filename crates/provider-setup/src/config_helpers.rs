//! Configuration merging, auto-detection, and directory helpers.

use std::collections::BTreeSet;

use {
    antre_config::schema::ProvidersConfig,
    secrecy::{ExposeSecret, SecretString},
};

use crate::key_store::normalize_model_entries;

// ── Provider name helpers ──────────────────────────────────────────────────

pub(crate) fn normalize_provider_name(value: &str) -> String {
    antre_config::normalize_provider_name(value).unwrap_or_default()
}

pub(crate) fn set_provider_enabled_in_config(
    provider: &str,
    enabled: bool,
) -> antre_service_traits::ServiceResult<()> {
    antre_config::update_config(|cfg| {
        let entry = cfg
            .providers
            .providers
            .entry(provider.to_string())
            .or_default();
        entry.enabled = enabled;
    })
    .map_err(antre_service_traits::ServiceError::message)?;
    Ok(())
}

// ── Offered provider ordering ──────────────────────────────────────────────

pub(crate) fn ui_offered_provider_order(config: &ProvidersConfig) -> Vec<String> {
    let mut ordered = Vec::new();
    for name in &config.offered {
        let normalized = normalize_provider_name(name);
        if normalized.is_empty()
            || ordered
                .iter()
                .any(|existing: &String| existing == &normalized)
        {
            continue;
        }
        ordered.push(normalized);
    }
    ordered
}

pub(crate) fn ui_offered_provider_set(offered_order: &[String]) -> Option<BTreeSet<String>> {
    let offered: BTreeSet<String> = offered_order.iter().cloned().collect();
    (!offered.is_empty()).then_some(offered)
}

// ── Shared configuration ───────────────────────────────────────────────────

/// `base` with the keys, endpoints and models of the user's own
/// `antre.toml`, when this server has another configuration directory.
#[must_use]
pub fn with_shared_config(base: ProvidersConfig) -> ProvidersConfig {
    match shared_config() {
        Some(shared) => merge_shared(base, shared),
        None => base,
    }
}

fn shared_config() -> Option<ProvidersConfig> {
    let dir = antre_config::user_global_config_dir_if_different()?;
    let path = antre_config::find_user_global_config_file()?;
    if !path.starts_with(&dir) {
        return None;
    }
    antre_config::loader::load_config(&path)
        .ok()
        .map(|config| config.providers)
}

fn merge_shared(mut base: ProvidersConfig, shared: ProvidersConfig) -> ProvidersConfig {
    let filled = |key: &Option<SecretString>| {
        key.as_ref()
            .is_some_and(|key| !key.expose_secret().is_empty())
    };
    for (name, entry) in shared.providers {
        let own = base.providers.entry(name).or_default();
        if !filled(&own.api_key) && filled(&entry.api_key) {
            own.api_key = entry.api_key;
        }
        if own.base_url.is_none() {
            own.base_url = entry.base_url.filter(|url| !url.trim().is_empty());
        }
        if own.models.is_empty() && !entry.models.is_empty() {
            own.models = normalize_model_entries(entry.models);
        }
    }
    base
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, antre_config::schema::ProviderEntry};

    fn config(entries: Vec<(&str, ProviderEntry)>) -> ProvidersConfig {
        ProvidersConfig {
            providers: entries
                .into_iter()
                .map(|(name, entry)| (name.to_string(), entry))
                .collect(),
            ..ProvidersConfig::default()
        }
    }

    #[test]
    fn the_servers_own_values_win_over_the_shared_ones() {
        let base = config(vec![("openai", ProviderEntry {
            api_key: Some(SecretString::from("sk-own")),
            ..ProviderEntry::default()
        })]);
        let shared = config(vec![
            ("openai", ProviderEntry {
                api_key: Some(SecretString::from("sk-shared")),
                base_url: Some("https://shared.example/v1".into()),
                models: vec!["gpt-5".into()],
                ..ProviderEntry::default()
            }),
            ("zai", ProviderEntry {
                api_key: Some(SecretString::from("sk-zai")),
                ..ProviderEntry::default()
            }),
        ]);
        let merged = merge_shared(base, shared);
        let key = |name: &str| {
            let entry = merged.get(name).unwrap();
            entry.api_key.as_ref().unwrap().expose_secret().to_string()
        };
        assert_eq!(key("openai"), "sk-own");
        assert_eq!(key("zai"), "sk-zai");
        let openai = merged.get("openai").unwrap();
        assert_eq!(
            openai.base_url.as_deref(),
            Some("https://shared.example/v1")
        );
        assert_eq!(openai.models, vec!["gpt-5"]);
    }
}
