//! The models hidden from the picker: those the user disabled, and those a
//! provider, or some of its accounts, said it does not have.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
};

use {
    antre_agents::model::AccountRef,
    antre_providers::model_id::split_reasoning_suffix,
    serde::{Deserialize, Serialize},
};

use crate::{error, types::now_ms};

/// Persistent store for disabled model IDs.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DisabledModelsStore {
    #[serde(default)]
    pub disabled: HashSet<String>,
    /// Models the provider does not have, whatever the account.
    #[serde(default)]
    pub unsupported: HashMap<String, UnsupportedModelInfo>,
    /// Models some accounts do not have, by model then account id.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub unsupported_accounts: HashMap<String, BTreeMap<String, UnsupportedModelInfo>>,
}

/// Metadata for a model that failed at runtime due to provider support/account limits.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnsupportedModelInfo {
    pub detail: String,
    pub provider: Option<String>,
    pub updated_at_ms: u64,
}

impl DisabledModelsStore {
    fn config_path() -> Option<PathBuf> {
        antre_config::config_dir().map(|dir| dir.join("disabled-models.json"))
    }

    /// Load disabled models from config file.
    pub fn load() -> Self {
        Self::config_path()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default()
    }

    /// Save disabled models to config file.
    pub fn save(&self) -> error::Result<()> {
        let path = Self::config_path().ok_or(error::Error::NoConfigDirectory)?;
        let content = serde_json::to_string_pretty(self)?;
        std::fs::write(path, content)?;
        Ok(())
    }

    /// Disable a model by ID.
    pub fn disable(&mut self, model_id: &str) -> bool {
        self.disabled.insert(model_id.to_string())
    }

    /// Enable a model by ID (remove from disabled set).
    pub fn enable(&mut self, model_id: &str) -> bool {
        self.disabled.remove(model_id)
    }

    /// Check if a model is disabled.
    pub fn is_disabled(&self, model_id: &str) -> bool {
        self.disabled.contains(model_id)
    }

    /// Mark a model as unsupported with a human-readable reason: for the
    /// account with the id `account`, or for the whole provider.
    pub fn mark_unsupported(
        &mut self,
        model_id: &str,
        account: Option<&str>,
        detail: &str,
        provider: Option<&str>,
    ) -> bool {
        // Account/provider support applies to the base model, not a reasoning level.
        let model_id = split_reasoning_suffix(model_id).0;
        let next = UnsupportedModelInfo {
            detail: detail.to_string(),
            provider: provider.map(ToString::to_string),
            updated_at_ms: now_ms(),
        };
        let existing = match account {
            Some(account) => self
                .unsupported_accounts
                .get(model_id)
                .and_then(|accounts| accounts.get(account)),
            None => self.unsupported.get(model_id),
        };
        if existing.is_some_and(|existing| {
            existing.detail == next.detail && existing.provider == next.provider
        }) {
            return false;
        }
        match account {
            Some(account) => {
                self.unsupported_accounts
                    .entry(model_id.to_string())
                    .or_default()
                    .insert(account.to_string(), next);
            },
            None => {
                self.unsupported.insert(model_id.to_string(), next);
            },
        }
        true
    }

    /// Clear unsupported status when a model succeeds again, on the account
    /// with the id `account`. Without one, on every account.
    pub fn clear_unsupported(&mut self, model_id: &str, account: Option<&str>) -> bool {
        let model_id = split_reasoning_suffix(model_id).0;
        let provider_wide = self.unsupported.remove(model_id).is_some();
        let by_account = match account {
            Some(account) => self
                .unsupported_accounts
                .get_mut(model_id)
                .is_some_and(|accounts| accounts.remove(account).is_some()),
            None => self.unsupported_accounts.remove(model_id).is_some(),
        };
        self.unsupported_accounts
            .retain(|_, accounts| !accounts.is_empty());
        provider_wide || by_account
    }

    /// Why none of `accounts`, all those of its provider, has the model.
    pub fn unsupported_info(
        &self,
        model_id: &str,
        accounts: &[AccountRef],
    ) -> Option<&UnsupportedModelInfo> {
        let model_id = split_reasoning_suffix(model_id).0;
        if let Some(info) = self.unsupported.get(model_id) {
            return Some(info);
        }
        let flagged = self.unsupported_accounts.get(model_id)?;
        accounts
            .iter()
            .map(|account| flagged.get(&account.id))
            .collect::<Option<Vec<_>>>()?
            .into_iter()
            .max_by_key(|info| info.updated_at_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reasoning_variant_unsupported_tracks_and_clears_namespaced_base() -> anyhow::Result<()> {
        let mut store = DisabledModelsStore::default();
        let base = "openai::o3";
        let high = "openai::o3@reasoning-high";
        let low = "openai::o3@reasoning-low";
        let other = "other-provider::o3";
        assert!(store.mark_unsupported(high, None, "not available", Some("openai")));
        assert!(store.unsupported.contains_key(base));
        assert!(!store.unsupported.contains_key(high));
        for id in [base, high, low] {
            let info = store
                .unsupported_info(id, &[])
                .ok_or_else(|| anyhow::anyhow!("missing flag for {id}"))?;
            assert_eq!(info.detail, "not available");
            assert_eq!(info.provider.as_deref(), Some("openai"));
        }
        assert!(store.unsupported_info(other, &[]).is_none());
        assert!(!store.mark_unsupported(low, None, "not available", Some("openai")));

        // Persist only the base key; a success at any reasoning level clears it.
        let mut restored: DisabledModelsStore =
            serde_json::from_str(&serde_json::to_string(&store)?)?;
        assert!(restored.mark_unsupported(other, None, "unrelated", Some("other-provider")));
        assert!(restored.clear_unsupported(low, None));
        for id in [base, high, low] {
            assert!(restored.unsupported_info(id, &[]).is_none());
        }
        assert!(restored.unsupported_info(other, &[]).is_some());
        assert!(!restored.clear_unsupported(high, None));
        assert!(restored.mark_unsupported(high, None, "not available", Some("openai")));
        assert!(restored.clear_unsupported(base, None));
        Ok(())
    }

    #[test]
    fn one_account_without_the_model_does_not_hide_it() -> anyhow::Result<()> {
        let account = |slug: &str| AccountRef {
            id: format!("acc_{slug}"),
            slug: slug.into(),
            label: slug.into(),
        };
        let accounts = [account("work"), account("home")];
        let model = "kimi-code::k3";
        let mut store: DisabledModelsStore =
            serde_json::from_str(r#"{"disabled": [], "unsupported": {}}"#)?;

        assert!(store.mark_unsupported(model, Some("acc_work"), "not in plan", Some("kimi-code")));
        assert!(!store.mark_unsupported(model, Some("acc_work"), "not in plan", Some("kimi-code")));
        assert!(store.unsupported_info(model, &accounts).is_none());
        assert!(store.unsupported_info(model, &accounts[..1]).is_some());
        assert!(store.mark_unsupported(model, Some("acc_home"), "not in plan", Some("kimi-code")));
        assert!(store.unsupported_info(model, &accounts).is_some());

        assert!(store.clear_unsupported(model, Some("acc_home")));
        assert!(!store.clear_unsupported(model, Some("acc_home")));
        assert!(store.unsupported_info(model, &accounts).is_none());
        assert!(store.clear_unsupported(model, None));
        assert!(store.unsupported_info(model, &accounts[..1]).is_none());
        Ok(())
    }
}
