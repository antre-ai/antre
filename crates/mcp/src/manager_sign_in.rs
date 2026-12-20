//! OAuth sign-in to remote servers.

use crate::{
    auth::SharedAuthProvider,
    error::{Context, Result},
    manager::McpManager,
    registry::TransportType,
    remote::ResolvedRemoteConfig,
    types::McpManagerError,
};

impl McpManager {
    /// Start OAuth for an SSE server and return the browser authorization URL.
    pub async fn oauth_start_server(&self, name: &str, redirect_uri: &str) -> Result<String> {
        let config =
            {
                let inner = self.inner.read().await;
                inner.registry.get(name).cloned().ok_or_else(|| {
                    McpManagerError::ServerNotFound {
                        server: name.to_string(),
                    }
                })?
            };

        if !matches!(
            config.transport,
            TransportType::Sse | TransportType::StreamableHttp
        ) {
            return Err(McpManagerError::NotRemoteTransport {
                server: name.to_string(),
            }
            .into());
        }

        let env_overrides = {
            let inner = self.inner.read().await;
            inner.env_overrides.clone()
        };
        let remote = ResolvedRemoteConfig::from_server_config(&config, &env_overrides)?;

        let existing_auth = {
            let inner = self.inner.read().await;
            inner.auth_providers.get(name).cloned()
        };
        let has_existing_auth_provider = existing_auth.is_some();
        let auth_provider = existing_auth
            .unwrap_or_else(|| self.build_auth_provider(name, &remote, config.oauth.as_ref()));

        if !has_existing_auth_provider {
            let mut inner = self.inner.write().await;
            inner
                .auth_providers
                .insert(name.to_string(), auth_provider.clone());
        }

        auth_provider
            .start_oauth(redirect_uri, None)
            .await?
            .with_context(|| format!("MCP server '{name}' does not support OAuth"))
    }

    /// Complete an OAuth callback by matching state across MCP auth providers.
    ///
    /// Returns the server name whose OAuth flow was completed.
    pub async fn oauth_complete_callback(&self, state: &str, code: &str) -> Result<String> {
        let providers: Vec<(String, SharedAuthProvider)> = {
            let inner = self.inner.read().await;
            inner
                .auth_providers
                .iter()
                .map(|(name, provider)| (name.clone(), provider.clone()))
                .collect()
        };

        for (name, provider) in providers {
            if provider.complete_oauth(state, code).await? {
                self.restart_server(&name).await?;
                return Ok(name);
            }
        }

        Err(McpManagerError::OAuthStateNotFound.into())
    }

    /// Trigger re-authentication for an SSE server.
    pub async fn reauth_server(&self, name: &str, redirect_uri: &str) -> Result<String> {
        self.oauth_start_server(name, redirect_uri).await
    }
}
