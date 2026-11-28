//! Shared MCP server import utilities.
//!
//! Provides a common merge function used by all import sources to write
//! MCP server entries into Antre's `mcp-servers.toml`.

use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
};

use {
    serde::{Deserialize, Serialize},
    tracing::debug,
};

use crate::report::{CategoryReport, ImportCategory, ImportStatus};

/// A source-agnostic MCP server entry for import.
///
/// This is the common denominator across Claude Code, OpenClaw, and Hermes
/// MCP server formats. Fields are optional except `command` (for stdio) or
/// `url` (for SSE/HTTP transports).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ImportMcpServer {
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Transport type string: "stdio", "sse", or "streamable-http".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transport: Option<String>,
    /// URL for SSE/HTTP transports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Custom headers for remote transports.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub headers: HashMap<String, String>,
}

fn default_true() -> bool {
    true
}

/// `mcp-servers.toml` as the importer sees it: servers stay untyped so an
/// import never drops fields it does not know. Top-level entries come from
/// imports of older releases, which did not nest them under `[servers]`.
#[derive(Default, Serialize, Deserialize)]
struct RegistryFile {
    #[serde(default)]
    servers: BTreeMap<String, toml::Value>,
    #[serde(flatten)]
    rest: BTreeMap<String, toml::Value>,
}

/// How many entries a merge added and how many it left alone.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MergeCounts {
    pub imported: usize,
    pub skipped: usize,
}

/// Add `entries` to `mcp-servers.toml` under `[servers]`, skipping names that
/// already exist. A legacy `mcp-servers.json` next to it is converted first.
pub fn merge_registry_entries<S: Serialize>(
    entries: impl IntoIterator<Item = (String, S)>,
    dest_path: &Path,
) -> Result<MergeCounts, String> {
    let mut registry = antre_config::human_file::load::<RegistryFile>(dest_path)
        .map_err(|e| format!("existing MCP server file is malformed: {e}"))?
        .unwrap_or_default();

    let mut counts = MergeCounts::default();
    for (name, server) in entries {
        if registry.servers.contains_key(&name) || registry.rest.contains_key(&name) {
            debug!(name, "MCP server already exists, skipping");
            counts.skipped += 1;
            continue;
        }
        let value = toml::Value::try_from(&server)
            .map_err(|e| format!("failed to serialize MCP server {name}: {e}"))?;
        debug!(name, "importing MCP server");
        registry.servers.insert(name, value);
        counts.imported += 1;
    }

    if counts.imported > 0 {
        antre_config::human_file::save(dest_path, &registry)
            .map_err(|e| format!("failed to write {}: {e}", dest_path.display()))?;
    }
    Ok(counts)
}

/// Merge a set of MCP servers into Antre's `mcp-servers.toml`.
///
/// Skips servers whose name already exists in the destination file.
/// Creates parent directories and the file if they don't exist.
pub fn merge_mcp_servers(
    servers: &HashMap<String, ImportMcpServer>,
    dest_path: &Path,
) -> CategoryReport {
    if servers.is_empty() {
        return CategoryReport::skipped(ImportCategory::McpServers);
    }
    let counts = match merge_registry_entries(
        servers.iter().map(|(name, server)| (name.clone(), server)),
        dest_path,
    ) {
        Ok(counts) => counts,
        Err(message) => return CategoryReport::failed(ImportCategory::McpServers, message),
    };

    let status = if counts.imported == 0 {
        ImportStatus::Skipped
    } else {
        ImportStatus::Success
    };

    CategoryReport {
        category: ImportCategory::McpServers,
        status,
        items_imported: counts.imported,
        items_updated: 0,
        items_skipped: counts.skipped,
        warnings: Vec::new(),
        errors: Vec::new(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn merge_into_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");

        let mut servers = HashMap::new();
        servers.insert("test".to_string(), ImportMcpServer {
            command: "test-server".to_string(),
            args: vec!["--port".to_string(), "3000".to_string()],
            ..Default::default()
        });

        let report = merge_mcp_servers(&servers, &dest);
        assert_eq!(report.status, ImportStatus::Success);
        assert_eq!(report.items_imported, 1);
        assert!(dest.is_file());
    }

    #[test]
    fn merge_skips_duplicates() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");

        std::fs::write(&dest, "[servers.existing]\ncommand = \"old\"\n").unwrap();

        let mut servers = HashMap::new();
        servers.insert("existing".to_string(), ImportMcpServer {
            command: "new".to_string(),
            ..Default::default()
        });

        let report = merge_mcp_servers(&servers, &dest);
        assert_eq!(report.items_imported, 0);
        assert_eq!(report.items_skipped, 1);
    }

    #[test]
    fn merge_adds_new_preserves_existing() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");

        std::fs::write(&dest, "[servers.old]\ncommand = \"old\"\n").unwrap();

        let mut servers = HashMap::new();
        servers.insert("new".to_string(), ImportMcpServer {
            command: "new-server".to_string(),
            ..Default::default()
        });

        let report = merge_mcp_servers(&servers, &dest);
        assert_eq!(report.items_imported, 1);

        let content = std::fs::read_to_string(&dest).unwrap();
        let loaded: toml::Table = toml::from_str(&content).unwrap();
        assert!(loaded["servers"].get("old").is_some());
        assert_eq!(
            loaded["servers"]["new"]["command"].as_str(),
            Some("new-server")
        );
    }

    #[test]
    fn empty_servers_returns_skipped() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");
        let report = merge_mcp_servers(&HashMap::new(), &dest);
        assert_eq!(report.status, ImportStatus::Skipped);
    }

    #[test]
    fn malformed_existing_file_returns_failed() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");
        std::fs::write(&dest, "not valid toml {{{").unwrap();

        let mut servers = HashMap::new();
        servers.insert("new".to_string(), ImportMcpServer {
            command: "new-server".to_string(),
            ..Default::default()
        });

        let report = merge_mcp_servers(&servers, &dest);
        assert_eq!(report.status, ImportStatus::Failed);
        assert!(!report.errors.is_empty());
        // Original file should not be overwritten
        let content = std::fs::read_to_string(&dest).unwrap();
        assert_eq!(content, "not valid toml {{{");
    }

    #[test]
    fn legacy_flat_json_is_migrated_and_counts_as_existing() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("mcp-servers.toml");
        std::fs::write(
            tmp.path().join("mcp-servers.json"),
            r#"{"old":{"command":"old","args":[],"env":{},"enabled":true}}"#,
        )
        .unwrap();

        let servers = HashMap::from([
            ("old".to_string(), ImportMcpServer {
                command: "again".to_string(),
                ..Default::default()
            }),
            ("new".to_string(), ImportMcpServer {
                command: "new-server".to_string(),
                url: Some("https://example.com".to_string()),
                ..Default::default()
            }),
        ]);
        let report = merge_mcp_servers(&servers, &dest);
        assert_eq!(report.items_imported, 1);
        assert_eq!(report.items_skipped, 1);
        assert!(tmp.path().join("mcp-servers.json.bak").exists());
        let loaded: toml::Table = toml::from_str(&std::fs::read_to_string(&dest).unwrap()).unwrap();
        assert_eq!(loaded["old"]["command"].as_str(), Some("old"));
        assert_eq!(
            loaded["servers"]["new"]["url"].as_str(),
            Some("https://example.com")
        );
    }
}
