//! McpRegistry: persisted configuration of MCP servers (add/remove/enable/disable).

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use {
    secrecy::{ExposeSecret, Secret},
    serde::{Deserialize, Serialize},
    tracing::{debug, info, warn},
};

use crate::error::{Context, Result};

/// MCP transport type shared with static configuration.
pub type TransportType = antre_config::schema::McpTransport;
/// Trust tier shared with static configuration.
pub type McpTrustTier = antre_config::schema::McpTrustTier;
/// Sampling limits shared with static configuration.
pub type McpSamplingConfig = antre_config::schema::McpSamplingConfig;

/// Manual OAuth override for MCP servers that don't support standard discovery.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpOAuthConfig {
    pub client_id: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        serialize_with = "antre_oauth::types::serialize_option_secret",
        deserialize_with = "antre_oauth::types::deserialize_option_secret"
    )]
    pub client_secret: Option<Secret<String>>,
    pub auth_url: String,
    pub token_url: String,
    #[serde(default)]
    pub scopes: Vec<String>,
}

/// Configuration for a single MCP server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerConfig {
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(
        default,
        skip_serializing_if = "HashMap::is_empty",
        serialize_with = "serialize_secret_string_map",
        deserialize_with = "deserialize_secret_string_map"
    )]
    pub env: HashMap<String, Secret<String>>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_timeout_secs: Option<u64>,
    #[serde(default)]
    pub transport: TransportType,
    /// URL for remote transport. Required when `transport` is `Sse` or `StreamableHttp`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        serialize_with = "antre_oauth::types::serialize_option_secret",
        deserialize_with = "antre_oauth::types::deserialize_option_secret"
    )]
    pub url: Option<Secret<String>>,
    /// Custom headers for remote HTTP/SSE transport.
    #[serde(
        default,
        skip_serializing_if = "HashMap::is_empty",
        serialize_with = "serialize_secret_string_map",
        deserialize_with = "deserialize_secret_string_map"
    )]
    pub headers: HashMap<String, Secret<String>>,
    /// Manual OAuth override (skip discovery/dynamic registration).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<McpOAuthConfig>,
    /// Custom display name for the server (shown in UI instead of technical ID).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    /// Trust tier: the tool approval policy, and gating of sampling,
    /// elicitation and roots.
    #[serde(default)]
    pub trust: McpTrustTier,
    /// Tools approved with "always allow" (names as the server lists them).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub always_allow: Vec<String>,
    /// Sampling permission and spend limits.
    #[serde(default)]
    pub sampling: McpSamplingConfig,
}

impl McpServerConfig {
    #[must_use]
    pub fn policy(&self) -> crate::host::ServerPolicy {
        crate::host::ServerPolicy {
            trust: self.trust,
            sampling: self.sampling.clone(),
        }
    }
}

fn default_true() -> bool {
    true
}

impl Default for McpServerConfig {
    fn default() -> Self {
        Self {
            command: String::new(),
            args: Vec::new(),
            env: HashMap::new(),
            enabled: true,
            request_timeout_secs: None,
            transport: TransportType::default(),
            url: None,
            headers: HashMap::new(),
            oauth: None,
            display_name: None,
            trust: McpTrustTier::default(),
            always_allow: Vec::new(),
            sampling: McpSamplingConfig::default(),
        }
    }
}

/// On-disk shape. Imports from older releases wrote servers at the top level
/// instead of under `[servers]`; those land in `stray`.
#[derive(Deserialize)]
struct RegistryFile {
    #[serde(default)]
    servers: HashMap<String, McpServerConfig>,
    #[serde(flatten)]
    stray: HashMap<String, serde_json::Value>,
}

/// Persisted registry of MCP server configurations.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct McpRegistry {
    #[serde(default)]
    pub servers: HashMap<String, McpServerConfig>,
    /// File path for persistence (not serialized).
    #[serde(skip)]
    path: Option<PathBuf>,
}

impl McpRegistry {
    /// Create a new empty registry.
    pub fn new() -> Self {
        Self::default()
    }

    /// Load `mcp-servers.toml`, or return empty if it doesn't exist. A legacy
    /// `mcp-servers.json` next to it is converted once.
    pub fn load(path: &Path) -> Result<Self> {
        let file: Option<RegistryFile> = antre_config::human_file::load(path)
            .map_err(|error| crate::error::Error::external("failed to load MCP registry", error))?;
        let Some(file) = file else {
            debug!(path = %path.display(), "MCP registry file not found, using empty");
            return Ok(Self {
                path: Some(path.to_path_buf()),
                ..Default::default()
            });
        };
        let mut servers = file.servers;
        for (name, value) in file.stray {
            if servers.contains_key(&name) {
                continue;
            }
            match serde_json::from_value::<McpServerConfig>(value) {
                Ok(server) if !server.command.is_empty() || server.url.is_some() => {
                    warn!(server = %name, "MCP server found outside [servers]; moving it there");
                    servers.insert(name, server);
                },
                _ => debug!(key = %name, "ignoring unknown key in MCP registry"),
            }
        }
        Ok(Self {
            servers,
            path: Some(path.to_path_buf()),
        })
    }

    /// Save to the registry file.
    pub fn save(&self) -> Result<()> {
        let path = self.path.as_ref().context("no path set for MCP registry")?;
        antre_config::human_file::save(path, self)
            .map_err(|error| crate::error::Error::external("failed to save MCP registry", error))?;
        info!(path = %path.display(), "saved MCP registry");
        Ok(())
    }

    /// Add or update a server configuration.
    pub fn add(&mut self, name: String, config: McpServerConfig) -> Result<()> {
        info!(server = %name, command = %config.command, "adding MCP server");
        self.servers.insert(name, config);
        self.save()
    }

    /// Remove a server configuration.
    pub fn remove(&mut self, name: &str) -> Result<bool> {
        let removed = self.servers.remove(name).is_some();
        if removed {
            info!(server = %name, "removed MCP server");
            self.save()?;
        }
        Ok(removed)
    }

    /// Enable a server.
    pub fn enable(&mut self, name: &str) -> Result<bool> {
        if let Some(cfg) = self.servers.get_mut(name) {
            cfg.enabled = true;
            self.save()?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Disable a server.
    pub fn disable(&mut self, name: &str) -> Result<bool> {
        if let Some(cfg) = self.servers.get_mut(name) {
            cfg.enabled = false;
            self.save()?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// List all server names.
    pub fn list(&self) -> Vec<&str> {
        self.servers.keys().map(String::as_str).collect()
    }

    /// Get a server config by name.
    pub fn get(&self, name: &str) -> Option<&McpServerConfig> {
        self.servers.get(name)
    }

    /// Get all enabled server configs.
    pub fn enabled_servers(&self) -> Vec<(&str, &McpServerConfig)> {
        self.servers
            .iter()
            .filter(|(_, cfg)| cfg.enabled)
            .map(|(name, cfg)| (name.as_str(), cfg))
            .collect()
    }
}

fn serialize_secret_string_map<S: serde::Serializer>(
    values: &HashMap<String, Secret<String>>,
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    let plain: HashMap<&str, &str> = values
        .iter()
        .map(|(key, value)| (key.as_str(), value.expose_secret().as_str()))
        .collect();
    plain.serialize(serializer)
}

fn deserialize_secret_string_map<'de, D>(
    deserializer: D,
) -> std::result::Result<HashMap<String, Secret<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let plain: HashMap<String, String> = HashMap::deserialize(deserializer)?;
    Ok(plain
        .into_iter()
        .map(|(key, value)| (key, Secret::new(value)))
        .collect())
}

#[cfg(test)]
mod tests {
    use {super::*, secrecy::ExposeSecret};

    #[test]
    fn test_transport_type_deserialization() {
        let json = r#"["stdio", "sse", "streamable-http", "streamable_http", "http"]"#;
        let transports: Vec<TransportType> = serde_json::from_str(json).unwrap();
        assert_eq!(transports, vec![
            TransportType::Stdio,
            TransportType::Sse,
            TransportType::StreamableHttp,
            TransportType::StreamableHttp,
            TransportType::StreamableHttp,
        ]);
    }

    #[test]
    fn test_registry_add_remove() {
        let mut reg = McpRegistry::new();
        reg.servers.insert("test".into(), McpServerConfig {
            command: "echo".into(),
            ..Default::default()
        });
        assert_eq!(reg.list().len(), 1);
        assert!(reg.get("test").is_some());

        reg.servers.remove("test");
        assert!(reg.get("test").is_none());
    }

    #[test]
    fn test_registry_enable_disable() {
        let mut reg = McpRegistry::new();
        reg.servers.insert("srv".into(), McpServerConfig {
            command: "test".into(),
            ..Default::default()
        });

        assert_eq!(reg.enabled_servers().len(), 1);

        reg.servers.get_mut("srv").unwrap().enabled = false;
        assert_eq!(reg.enabled_servers().len(), 0);
    }

    #[test]
    fn test_registry_serialization() {
        let mut reg = McpRegistry::new();
        reg.servers.insert("fs".into(), McpServerConfig {
            command: "mcp-server-filesystem".into(),
            args: vec!["/tmp".into()],
            request_timeout_secs: Some(45),
            ..Default::default()
        });

        let json = serde_json::to_string(&reg).unwrap();
        let parsed: McpRegistry = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.servers.len(), 1);
        assert_eq!(parsed.servers["fs"].command, "mcp-server-filesystem");
        assert_eq!(parsed.servers["fs"].args, vec!["/tmp"]);
        assert_eq!(parsed.servers["fs"].request_timeout_secs, Some(45));
    }

    #[test]
    fn test_load_nonexistent_returns_empty() {
        let reg = McpRegistry::load(Path::new("/nonexistent/path/mcp-servers.toml")).unwrap();
        assert!(reg.servers.is_empty());
    }

    #[test]
    fn test_load_and_save_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mcp-servers.toml");

        let mut reg = McpRegistry::load(&path).unwrap();
        reg.servers.insert("test".into(), McpServerConfig {
            command: "echo".into(),
            args: vec!["hello".into()],
            env: HashMap::from([("FOO".into(), Secret::new("bar".into()))]),
            ..Default::default()
        });
        reg.save().unwrap();

        let loaded = McpRegistry::load(&path).unwrap();
        assert_eq!(loaded.servers.len(), 1);
        assert_eq!(loaded.servers["test"].env["FOO"].expose_secret(), "bar");
    }

    #[test]
    fn test_registry_roundtrips_secret_remote_values() {
        let mut reg = McpRegistry::new();
        reg.servers.insert("remote".into(), McpServerConfig {
            transport: TransportType::Sse,
            url: Some(Secret::new(
                "https://example.com/mcp?api_key=secret-value".to_string(),
            )),
            headers: HashMap::from([(
                "x-api-key".to_string(),
                Secret::new("header-secret".to_string()),
            )]),
            ..Default::default()
        });

        let json = serde_json::to_string(&reg).unwrap();
        let parsed: McpRegistry = serde_json::from_str(&json).unwrap();
        let server = &parsed.servers["remote"];
        assert_eq!(
            server
                .url
                .as_ref()
                .map(ExposeSecret::expose_secret)
                .map(String::as_str),
            Some("https://example.com/mcp?api_key=secret-value")
        );
        assert_eq!(server.headers["x-api-key"].expose_secret(), "header-secret");
    }

    #[test]
    fn test_registry_roundtrips_oauth_client_secret() {
        let mut reg = McpRegistry::new();
        reg.servers.insert("remote".into(), McpServerConfig {
            oauth: Some(McpOAuthConfig {
                client_id: "client".to_string(),
                client_secret: Some(Secret::new("secret".to_string())),
                auth_url: "https://auth.example.com/authorize".to_string(),
                token_url: "https://auth.example.com/token".to_string(),
                scopes: Vec::new(),
            }),
            ..Default::default()
        });

        let json = serde_json::to_string(&reg).unwrap();
        let parsed: McpRegistry = serde_json::from_str(&json).unwrap();
        let secret = parsed.servers["remote"]
            .oauth
            .as_ref()
            .and_then(|oauth| oauth.client_secret.as_ref())
            .map(ExposeSecret::expose_secret);
        assert_eq!(secret.map(String::as_str), Some("secret"));
    }

    #[test]
    fn legacy_json_is_migrated_and_stray_servers_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mcp-servers.toml");
        std::fs::write(
            dir.path().join("mcp-servers.json"),
            r#"{
                "servers": {"fs": {"command": "npx", "args": ["fs"], "env": {"TOKEN": "t"}}},
                "imported": {"command": "uvx", "enabled": false},
                "noise": 3
            }"#,
        )
        .unwrap();

        let mut reg = McpRegistry::load(&path).unwrap();
        assert_eq!(reg.servers["fs"].env["TOKEN"].expose_secret(), "t");
        assert!(!reg.servers["imported"].enabled);
        assert!(!reg.servers.contains_key("noise"));
        assert!(path.exists());
        assert!(dir.path().join("mcp-servers.json.bak").exists());

        reg.disable("fs").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("[servers.imported]"), "{text}");
        let reloaded = McpRegistry::load(&path).unwrap();
        assert_eq!(reloaded.servers.len(), 2);
        assert!(!reloaded.servers["fs"].enabled);
    }

    #[test]
    fn saved_registry_is_toml() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mcp-servers.toml");
        let mut reg = McpRegistry::load(&path).unwrap();
        reg.add("remote".into(), McpServerConfig {
            transport: TransportType::StreamableHttp,
            url: Some(Secret::new("https://example.com/mcp".into())),
            ..Default::default()
        })
        .unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let parsed: toml::Table = toml::from_str(&text).unwrap();
        assert!(parsed["servers"]["remote"]["url"].as_str().is_some());
    }
}
