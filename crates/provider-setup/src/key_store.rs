//! `provider_keys.json`: the keys of voice and phone services. LLM
//! providers have their accounts in the database; entries of theirs still
//! waiting to be imported are left as they are.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use {
    serde_json::{Map, Value},
    tracing::warn,
};

use antre_providers::model_id::raw_model_id;

use crate::error::{Error, Result};

// ── Model normalization helpers ────────────────────────────────────────────

/// Like [`normalize_model_list`] for config entries: deduplicated by raw id
/// in first-seen order, and a full description wins over a bare id.
pub(crate) fn normalize_model_entries(
    models: impl IntoIterator<Item = antre_model_catalog::ModelEntry>,
) -> Vec<antre_model_catalog::ModelEntry> {
    use antre_model_catalog::ModelEntry;
    let mut out: Vec<ModelEntry> = Vec::new();
    for entry in models {
        let normalized = raw_model_id(entry.id().trim()).trim().to_string();
        if normalized.is_empty() {
            continue;
        }
        let entry = match entry {
            ModelEntry::Id(_) => ModelEntry::Id(normalized.clone()),
            ModelEntry::Spec(mut spec) => {
                spec.id.clone_from(&normalized);
                ModelEntry::Spec(spec)
            },
        };
        match out.iter_mut().find(|existing| existing.id() == normalized) {
            Some(existing) => {
                if existing.spec().is_none() && entry.spec().is_some() {
                    *existing = entry;
                }
            },
            None => out.push(entry),
        }
    }
    out
}

pub(crate) fn normalize_model_list(models: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out = Vec::new();
    for model in models {
        let trimmed = model.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Persist raw IDs so provider-local preferences don't collide with
        // another provider's namespace (e.g. "openai::gpt-5.2").
        let normalized = raw_model_id(trimmed).trim().to_string();
        if normalized.is_empty() {
            continue;
        }
        if out.iter().any(|existing: &String| existing == &normalized) {
            continue;
        }
        out.push(normalized);
    }
    out
}

pub(crate) fn parse_models_param(params: &Value) -> Vec<String> {
    let from_array = params
        .get("models")
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect::<Vec<String>>()
        })
        .unwrap_or_default();

    let mut models = normalize_model_list(from_array);
    if models.is_empty()
        && let Some(model) = params.get("model").and_then(Value::as_str)
    {
        models = normalize_model_list([model.to_string()]);
    }
    models
}

// ── ProviderConfig ─────────────────────────────────────────────────────────

/// What is stored for one service.
#[derive(Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    #[serde(
        default,
        alias = "model",
        deserialize_with = "deserialize_provider_models"
    )]
    pub models: Vec<String>,
}

impl std::fmt::Debug for ProviderConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProviderConfig")
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field("base_url", &self.base_url)
            .field("models", &self.models)
            .finish()
    }
}

fn deserialize_provider_models<'de, D>(
    deserializer: D,
) -> std::result::Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value: Value = serde::Deserialize::deserialize(deserializer)?;
    let normalized = match value {
        Value::Null => Vec::new(),
        Value::String(model) => vec![model],
        Value::Array(values) => values
            .into_iter()
            .filter_map(|value| value.as_str().map(ToString::to_string))
            .collect(),
        _ => {
            return Err(serde::de::Error::custom(
                "models must be a string or string array",
            ));
        },
    };

    Ok(normalize_model_list(normalized))
}

// ── KeyStore ───────────────────────────────────────────────────────────────

type Entries = Map<String, Value>;

#[derive(Debug, Clone)]
pub struct KeyStore {
    path: Arc<Mutex<PathBuf>>,
}

impl Default for KeyStore {
    fn default() -> Self {
        Self::new()
    }
}

/// An entry as stored now, or a bare key as older versions wrote it.
fn parse_entry(value: &Value) -> Option<ProviderConfig> {
    match value {
        Value::String(key) => Some(ProviderConfig {
            api_key: Some(key.clone()),
            ..ProviderConfig::default()
        }),
        other => serde_json::from_value(other.clone()).ok(),
    }
}

fn read_entries(path: &Path) -> Result<Entries> {
    let content = match std::fs::read_to_string(path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Entries::new()),
        Err(error) => {
            return Err(Error::external(
                format!("cannot read {}", path.display()),
                error,
            ));
        },
    };
    // The parser's own message may quote a key.
    serde_json::from_str(&content)
        .map_err(|_| Error::message(format!("{} is not valid JSON", path.display())))
}

fn write_entries(path: &Path, entries: &Entries) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            Error::external(format!("cannot create {}", parent.display()), error)
        })?;
    }
    let data = serde_json::to_string_pretty(entries)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    // Renamed into place, so readers never see half a file.
    let temp_path = path.with_extension(format!("json.tmp.{nanos}"));
    write_private(&temp_path, &data)
        .and_then(|()| std::fs::rename(&temp_path, path))
        .map_err(|error| {
            let _ = std::fs::remove_file(&temp_path);
            Error::external(format!("cannot write {}", path.display()), error)
        })
}

fn write_private(path: &Path, data: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(data.as_bytes())
}

impl KeyStore {
    pub fn new() -> Self {
        Self::with_path(
            antre_config::config_dir()
                .unwrap_or_else(|| PathBuf::from(".config/antre"))
                .join("provider_keys.json"),
        )
    }

    pub(crate) fn with_path(path: PathBuf) -> Self {
        Self {
            path: Arc::new(Mutex::new(path)),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, PathBuf> {
        self.path.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn load_all_configs(&self) -> HashMap<String, ProviderConfig> {
        let path = self.lock();
        let entries = read_entries(&path).unwrap_or_else(|error| {
            warn!(%error, "key store ignored");
            Entries::new()
        });
        entries
            .iter()
            .filter_map(|(name, value)| Some((name.clone(), parse_entry(value)?)))
            .collect()
    }

    /// Load a service's API key.
    pub fn load(&self, provider: &str) -> Option<String> {
        self.load_config(provider)?.api_key
    }

    /// Load everything stored for a service.
    pub fn load_config(&self, provider: &str) -> Option<ProviderConfig> {
        self.load_all_configs().remove(provider)
    }

    /// Forget a service.
    pub fn remove(&self, provider: &str) -> Result<()> {
        let path = self.lock();
        let mut entries = read_entries(&path)?;
        if entries.remove(provider).is_none() {
            return Ok(());
        }
        write_entries(&path, &entries)
    }

    /// Change what is stored for a service; `None` keeps the current value.
    /// Fails without writing when the file is not readable, as its other
    /// entries would be lost.
    pub fn save_config(
        &self,
        provider: &str,
        api_key: Option<String>,
        base_url: Option<String>,
        models: Option<Vec<String>>,
    ) -> Result<()> {
        let path = self.lock();
        let mut entries = read_entries(&path)?;
        let mut entry = match entries.remove(provider) {
            Some(Value::Object(entry)) => entry,
            Some(Value::String(key)) => Map::from_iter([("apiKey".into(), Value::String(key))]),
            _ => Map::new(),
        };
        if let Some(key) = api_key {
            entry.insert("apiKey".into(), key.into());
        }
        match base_url {
            Some(url) if url.is_empty() => {
                entry.remove("baseUrl");
            },
            Some(url) => {
                entry.insert("baseUrl".into(), url.into());
            },
            None => {},
        }
        if let Some(models) = models {
            entry.remove("model");
            entry.insert("models".into(), normalize_model_list(models).into());
        }
        entries.insert(provider.to_string(), Value::Object(entry));
        write_entries(&path, &entries)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_store_save_and_load() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));
        assert!(store.load("anthropic").is_none());
        store
            .save_config("anthropic", Some("sk-test-123".into()), None, None)
            .unwrap();
        assert_eq!(store.load("anthropic").unwrap(), "sk-test-123");
        // Overwrite
        store
            .save_config("anthropic", Some("sk-new".into()), None, None)
            .unwrap();
        assert_eq!(store.load("anthropic").unwrap(), "sk-new");
        // Multiple providers
        store
            .save_config("openai", Some("sk-openai".into()), None, None)
            .unwrap();
        assert_eq!(store.load("openai").unwrap(), "sk-openai");
        assert_eq!(store.load("anthropic").unwrap(), "sk-new");
        let all = store.load_all_configs();
        assert_eq!(all.len(), 2);
    }

    #[test]
    fn key_store_invalid_json_returns_empty_map() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keys.json");
        std::fs::write(&path, "{ invalid json").unwrap();

        let store = KeyStore::with_path(path.clone());
        assert!(store.load_all_configs().is_empty());
        // Writing would drop whatever the file still holds.
        assert!(
            store
                .save_config("voice-x", Some("key".into()), None, None)
                .is_err()
        );
        assert!(store.remove("voice-x").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ invalid json");
    }

    #[test]
    fn entries_waiting_for_the_import_are_left_as_they_are() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keys.json");
        let waiting = serde_json::json!({
            "apiKey": "sk-first",
            "accounts": [{ "id": "a", "apiKey": "sk-first" }, { "id": "b", "apiKey": "sk-b" }],
        });
        let file = serde_json::json!({ "openai": waiting, "groq": "gsk-old" });
        std::fs::write(&path, file.to_string()).unwrap();

        let store = KeyStore::with_path(path.clone());
        store
            .save_config("voice-x", Some("key".into()), None, None)
            .unwrap();
        store.remove("voice-none").unwrap();

        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["openai"], waiting);
        assert_eq!(written["groq"], "gsk-old");
        assert_eq!(store.load("voice-x").as_deref(), Some("key"));
        assert!(!format!("{:?}", store.load_config("openai")).contains("sk-first"));
    }

    #[test]
    fn key_store_remove() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));
        store
            .save_config("anthropic", Some("sk-test".into()), None, None)
            .unwrap();
        store
            .save_config("openai", Some("sk-openai".into()), None, None)
            .unwrap();
        assert!(store.load("anthropic").is_some());
        store.remove("anthropic").unwrap();
        assert!(store.load("anthropic").is_none());
        // Other keys unaffected
        assert_eq!(store.load("openai").unwrap(), "sk-openai");
        // Removing non-existent key is fine
        store.remove("nonexistent").unwrap();
    }

    #[test]
    fn key_store_save_config_with_all_fields() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));

        // Save full config
        store
            .save_config(
                "openai",
                Some("sk-openai".into()),
                Some("https://custom.api.com/v1".into()),
                Some(vec!["gpt-4o".into()]),
            )
            .unwrap();

        let config = store.load_config("openai").unwrap();
        assert_eq!(config.api_key.as_deref(), Some("sk-openai"));
        assert_eq!(
            config.base_url.as_deref(),
            Some("https://custom.api.com/v1")
        );
        assert_eq!(config.models, vec!["gpt-4o"]);
    }

    #[test]
    fn key_store_save_config_preserves_existing_fields() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));

        // Save initial config with all fields
        store
            .save_config(
                "openai",
                Some("sk-openai".into()),
                Some("https://custom.api.com/v1".into()),
                Some(vec!["gpt-4o".into()]),
            )
            .unwrap();

        // Update only models, preserve others
        store
            .save_config("openai", None, None, Some(vec!["gpt-4o-mini".into()]))
            .unwrap();

        let config = store.load_config("openai").unwrap();
        assert_eq!(config.api_key.as_deref(), Some("sk-openai")); // preserved
        assert_eq!(
            config.base_url.as_deref(),
            Some("https://custom.api.com/v1")
        ); // preserved
        assert_eq!(config.models, vec!["gpt-4o-mini"]); // updated
    }

    #[test]
    fn key_store_save_config_preserves_other_providers() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));

        store
            .save_config(
                "anthropic",
                Some("sk-anthropic".into()),
                Some("https://api.anthropic.com".into()),
                Some(vec!["claude-sonnet-4".into()]),
            )
            .unwrap();

        store
            .save_config(
                "openai",
                Some("sk-openai".into()),
                Some("https://api.openai.com/v1".into()),
                Some(vec!["gpt-4o".into()]),
            )
            .unwrap();

        // Update only OpenAI models, Anthropic should remain unchanged.
        store
            .save_config("openai", None, None, Some(vec!["gpt-5".into()]))
            .unwrap();

        let anthropic = store.load_config("anthropic").unwrap();
        assert_eq!(anthropic.api_key.as_deref(), Some("sk-anthropic"));
        assert_eq!(
            anthropic.base_url.as_deref(),
            Some("https://api.anthropic.com")
        );
        assert_eq!(anthropic.models, vec!["claude-sonnet-4"]);

        let openai = store.load_config("openai").unwrap();
        assert_eq!(openai.api_key.as_deref(), Some("sk-openai"));
        assert_eq!(
            openai.base_url.as_deref(),
            Some("https://api.openai.com/v1")
        );
        assert_eq!(openai.models, vec!["gpt-5"]);
    }

    #[test]
    fn key_store_concurrent_writes_do_not_drop_provider_entries() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));

        let mut handles = Vec::new();
        for (provider, key, models) in [
            ("openai", "sk-openai", vec!["gpt-5".to_string()]),
            ("anthropic", "sk-anthropic", vec![
                "claude-sonnet-4".to_string(),
            ]),
        ] {
            let store = store.clone();
            handles.push(std::thread::spawn(move || {
                for _ in 0..100 {
                    store
                        .save_config(provider, Some(key.to_string()), None, Some(models.clone()))
                        .unwrap();
                }
            }));
        }

        for handle in handles {
            handle.join().unwrap();
        }

        let all = store.load_all_configs();
        assert!(all.contains_key("openai"));
        assert!(all.contains_key("anthropic"));
    }

    #[test]
    fn key_store_save_config_clears_empty_values() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::with_path(dir.path().join("keys.json"));

        // Save initial config
        store
            .save_config(
                "openai",
                Some("sk-openai".into()),
                Some("https://custom.api.com/v1".into()),
                Some(vec!["gpt-4o".into()]),
            )
            .unwrap();

        // Clear base_url by setting empty string
        store
            .save_config("openai", None, Some(String::new()), None)
            .unwrap();

        let config = store.load_config("openai").unwrap();
        assert_eq!(config.api_key.as_deref(), Some("sk-openai")); // preserved
        assert!(config.base_url.is_none()); // cleared
        assert_eq!(config.models, vec!["gpt-4o"]); // preserved
    }

    #[test]
    fn key_store_migrates_old_format() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keys.json");

        // Write old format: simple string values
        let old_data = serde_json::json!({
            "anthropic": "sk-old-key",
            "openai": "sk-openai-old"
        });
        std::fs::write(&path, serde_json::to_string(&old_data).unwrap()).unwrap();

        let store = KeyStore::with_path(path);

        // Should migrate and read correctly
        let config = store.load_config("anthropic").unwrap();
        assert_eq!(config.api_key.as_deref(), Some("sk-old-key"));
        assert!(config.base_url.is_none());
        assert!(config.models.is_empty());

        // load() should still work
        assert_eq!(store.load("openai").unwrap(), "sk-openai-old");
    }

    #[test]
    fn normalize_model_list_strips_provider_namespace() {
        let models = normalize_model_list(vec![
            "openai::gpt-5.2".into(),
            "custom-openrouter-ai::gpt-5.2".into(),
            "gpt-5.2".into(),
            "  anthropic/claude-sonnet-4-5  ".into(),
        ]);
        assert_eq!(models, vec!["gpt-5.2", "anthropic/claude-sonnet-4-5"]);
    }
}

#[cfg(test)]
mod model_entry_tests {
    use {
        super::normalize_model_entries,
        antre_model_catalog::{ModelEntry, ModelSpec},
    };

    #[test]
    fn entries_dedupe_by_raw_id_and_keep_descriptions() {
        let spec = ModelEntry::Spec(Box::new(ModelSpec {
            context_window: Some(8_192),
            ..ModelSpec::new("glm-5.3")
        }));
        let merged = normalize_model_entries(vec![
            ModelEntry::from("zai::glm-5.3"),
            ModelEntry::from(" "),
            spec,
            ModelEntry::from("kimi-k3"),
            ModelEntry::from("kimi-k3"),
        ]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].id(), "glm-5.3");
        assert_eq!(merged[0].spec().and_then(|s| s.context_window), Some(8_192));
        assert_eq!(merged[1], "kimi-k3");
    }
}
