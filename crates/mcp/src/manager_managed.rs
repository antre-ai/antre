//! Servers the host starts for itself (Claude Code plugin mods): they run and
//! list like configured servers but are never written to `mcp-servers.toml`.

use crate::{
    error::{Context, Result},
    manager::McpManager,
    registry::McpServerConfig,
};

impl McpManager {
    /// Start `name` with `config` without adding it to the registry. A name
    /// already configured in the registry is refused, so a managed server
    /// never shadows one the user set up. A config that is not `enabled` is
    /// listed without being started, so it can be enabled later.
    pub async fn start_managed(&self, name: &str, config: McpServerConfig) -> Result<()> {
        {
            let mut inner = self.inner.write().await;
            if inner.registry.get(name).is_some() {
                return Err(crate::error::Error::message(format!(
                    "MCP server '{name}' is already configured"
                )));
            }
            inner.managed.insert(name.to_string(), config.clone());
        }
        if !config.enabled {
            return Ok(());
        }
        let started = self
            .start_server(name, &config)
            .await
            .with_context(|| format!("starting managed MCP server '{name}'"));
        if started.is_err() {
            let mut inner = self.inner.write().await;
            inner.managed.remove(name);
            inner.start_errors.remove(name);
        }
        started
    }

    /// Whether the host started `name`, rather than the registry.
    pub async fn is_managed(&self, name: &str) -> bool {
        self.inner.read().await.managed.contains_key(name)
    }

    /// Mark a managed server on or off and return its config. `None` when
    /// `name` is not managed. The host keeps the choice across restarts.
    pub(crate) async fn set_managed_enabled(
        &self,
        name: &str,
        enabled: bool,
    ) -> Option<McpServerConfig> {
        let mut inner = self.inner.write().await;
        let config = inner.managed.get_mut(name)?;
        config.enabled = enabled;
        Some(config.clone())
    }

    /// Stop a managed server and forget it. Unknown names are ignored.
    pub async fn stop_managed(&self, name: &str) {
        if self.inner.write().await.managed.remove(name).is_some() {
            self.stop_server(name).await;
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use crate::{
        manager::McpManager,
        registry::{McpRegistry, McpServerConfig},
    };

    fn manager_with(configured: &[&str]) -> (tempfile::TempDir, McpManager) {
        let dir = tempfile::tempdir().unwrap();
        let mut registry = McpRegistry::load(&dir.path().join("mcp-servers.toml")).unwrap();
        for name in configured {
            registry
                .add((*name).to_string(), McpServerConfig {
                    command: "true".into(),
                    enabled: false,
                    ..Default::default()
                })
                .unwrap();
        }
        (dir, McpManager::new(registry))
    }

    #[tokio::test]
    async fn configured_names_are_refused() {
        let (_dir, manager) = manager_with(&["mine"]);
        let error = manager
            .start_managed("mine", McpServerConfig::default())
            .await
            .unwrap_err();
        assert!(error.to_string().contains("already configured"), "{error}");
        let statuses = manager.status_all().await;
        assert_eq!(statuses.len(), 1);
        assert!(!statuses[0].managed);
    }

    #[tokio::test]
    async fn a_disabled_managed_server_is_listed_and_can_be_enabled() {
        let (dir, manager) = manager_with(&[]);
        let name = "plugin_p_db";
        manager
            .start_managed(name, McpServerConfig {
                command: "/nonexistent/antre-mcp-test-binary".into(),
                enabled: false,
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(manager.is_managed(name).await);
        let status = manager.status(name).await.unwrap();
        assert!(status.managed && !status.enabled);

        // The command does not exist: the failure shows a start was tried.
        assert!(manager.enable_server(name).await.is_err());
        assert!(manager.status(name).await.unwrap().enabled);

        assert!(manager.disable_server(name).await.unwrap());
        assert!(!manager.status(name).await.unwrap().enabled);
        assert!(!dir.path().join("mcp-servers.toml").exists());
        assert!(!manager.is_managed("other").await);
    }

    #[tokio::test]
    async fn failed_starts_leave_nothing_behind() {
        let (dir, manager) = manager_with(&[]);
        let result = manager
            .start_managed("plugin_p_broken", McpServerConfig {
                command: "/nonexistent/antre-mcp-test-binary".into(),
                ..Default::default()
            })
            .await;
        assert!(result.is_err());
        assert!(manager.status_all().await.is_empty());
        manager.stop_managed("plugin_p_broken").await;
        let saved =
            std::fs::read_to_string(dir.path().join("mcp-servers.toml")).unwrap_or_default();
        assert!(!saved.contains("plugin_p_broken"));
    }
}
