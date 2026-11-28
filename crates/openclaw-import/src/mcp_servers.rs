//! Import MCP server configuration from OpenClaw.
//!
//! Merges OpenClaw's `mcp-servers.json` into Antre's `mcp-servers.toml`,
//! skipping servers with duplicate names.

use std::{collections::HashMap, path::Path};

use crate::{
    detect::OpenClawDetection,
    report::{CategoryReport, ImportCategory, ImportStatus},
    types::OpenClawMcpServer,
};

/// Import MCP servers from OpenClaw into the Antre MCP registry.
///
/// `dest_mcp_path` is the path to Antre's `mcp-servers.toml`.
pub fn import_mcp_servers(detection: &OpenClawDetection, dest_mcp_path: &Path) -> CategoryReport {
    let src_path = detection.home_dir.join("mcp-servers.json");
    if !src_path.is_file() {
        return CategoryReport::skipped(ImportCategory::McpServers);
    }

    let src_servers = match load_mcp_servers(&src_path) {
        Ok(s) => s,
        Err(e) => {
            return CategoryReport::failed(
                ImportCategory::McpServers,
                format!("failed to parse OpenClaw mcp-servers.json: {e}"),
            );
        },
    };

    if src_servers.is_empty() {
        return CategoryReport::skipped(ImportCategory::McpServers);
    }

    let antre_import_core::mcp::MergeCounts { imported, skipped } =
        match antre_import_core::mcp::merge_registry_entries(src_servers, dest_mcp_path) {
            Ok(counts) => counts,
            Err(message) => return CategoryReport::failed(ImportCategory::McpServers, message),
        };

    let status = if imported == 0 {
        ImportStatus::Skipped
    } else {
        ImportStatus::Success
    };

    CategoryReport {
        category: ImportCategory::McpServers,
        status,
        items_imported: imported,
        items_updated: 0,
        items_skipped: skipped,
        warnings: Vec::new(),
        errors: Vec::new(),
    }
}

fn load_mcp_servers(path: &Path) -> crate::error::Result<HashMap<String, OpenClawMcpServer>> {
    let content = std::fs::read_to_string(path)?;
    let servers: HashMap<String, OpenClawMcpServer> = serde_json::from_str(&content)?;
    Ok(servers)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn make_detection(home: &Path) -> OpenClawDetection {
        OpenClawDetection {
            home_dir: home.to_path_buf(),
            has_config: false,
            has_credentials: false,
            has_mcp_servers: true,
            workspace_dir: home.join("workspace"),
            has_memory: false,
            has_skills: false,
            agent_ids: Vec::new(),
            session_count: 0,
            unsupported_channels: Vec::new(),
            has_workspace_files: false,
            workspace_files_found: Vec::new(),
        }
    }

    #[test]
    fn import_new_mcp_servers() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let dest = tmp.path().join("antre").join("mcp-servers.toml");

        std::fs::write(
            home.join("mcp-servers.json"),
            r#"{"my-server":{"command":"my-server","args":["--port","3000"],"env":{},"enabled":true}}"#,
        )
        .unwrap();

        let detection = make_detection(home);
        let report = import_mcp_servers(&detection, &dest);

        assert_eq!(report.status, ImportStatus::Success);
        assert_eq!(report.items_imported, 1);
        assert!(dest.is_file());

        let content = std::fs::read_to_string(&dest).unwrap();
        let loaded: toml::Table = toml::from_str(&content).unwrap();
        let loaded = loaded["servers"].as_table().unwrap();
        assert!(loaded.contains_key("my-server"));
    }

    #[test]
    fn import_merges_with_existing() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let dest_dir = tmp.path().join("antre");
        std::fs::create_dir_all(&dest_dir).unwrap();
        let dest = dest_dir.join("mcp-servers.toml");

        // Existing Antre servers
        std::fs::write(&dest, "[servers.existing-server]\ncommand = \"existing\"\n").unwrap();

        // OpenClaw servers
        std::fs::write(
            home.join("mcp-servers.json"),
            r#"{"new-server":{"command":"new","args":[],"env":{},"enabled":true}}"#,
        )
        .unwrap();

        let detection = make_detection(home);
        let report = import_mcp_servers(&detection, &dest);

        assert_eq!(report.items_imported, 1);

        let content = std::fs::read_to_string(&dest).unwrap();
        let loaded: toml::Table = toml::from_str(&content).unwrap();
        let loaded = loaded["servers"].as_table().unwrap();
        assert!(loaded.contains_key("existing-server"));
        assert!(loaded.contains_key("new-server"));
    }

    #[test]
    fn import_skips_duplicates() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let dest_dir = tmp.path().join("antre");
        std::fs::create_dir_all(&dest_dir).unwrap();
        let dest = dest_dir.join("mcp-servers.toml");

        std::fs::write(&dest, "[servers.same-name]\ncommand = \"existing\"\n").unwrap();

        std::fs::write(
            home.join("mcp-servers.json"),
            r#"{"same-name":{"command":"different","args":[],"env":{},"enabled":true}}"#,
        )
        .unwrap();

        let detection = make_detection(home);
        let report = import_mcp_servers(&detection, &dest);

        assert_eq!(report.items_imported, 0);
        assert_eq!(report.items_skipped, 1);
    }

    #[test]
    fn no_mcp_file_returns_skipped() {
        let tmp = tempfile::tempdir().unwrap();
        let detection = make_detection(tmp.path());
        let report = import_mcp_servers(&detection, &tmp.path().join("dest.toml"));
        assert_eq!(report.status, ImportStatus::Skipped);
    }
}
