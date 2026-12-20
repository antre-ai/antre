use std::{collections::HashMap, path::PathBuf};

use tracing::{debug, info, warn};

use crate::{
    Error, Result,
    account::{DEFAULT_ACCOUNT_ID, TokenKey},
    config_dir::antre_config_dir,
    types::OAuthTokens,
};

/// File-based token storage at `~/.config/antre/oauth_tokens.json`.
#[derive(Debug, Clone)]
pub struct TokenStore {
    path: PathBuf,
}

impl TokenStore {
    pub fn new() -> Self {
        let path = antre_config_dir().join("oauth_tokens.json");
        Self { path }
    }

    /// Create a token store at a specific path (useful for testing).
    pub fn with_path(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn load(&self, provider: &str) -> Option<OAuthTokens> {
        let path = self.path.display().to_string();
        let data = match std::fs::read_to_string(&self.path) {
            Ok(d) => d,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                debug!(path = %path, provider, "token file not found");
                return None;
            },
            Err(e) => {
                warn!(
                    path = %path,
                    provider,
                    error = %e,
                    "token file read failed"
                );
                return None;
            },
        };

        let map: HashMap<String, OAuthTokens> = match serde_json::from_str(&data) {
            Ok(m) => m,
            Err(e) => {
                warn!(
                    provider,
                    error = %Error::unreadable(&self.path, &e),
                    "token file parse failed"
                );
                return None;
            },
        };

        match map.get(provider).cloned() {
            Some(tokens) => {
                debug!(path = %path, provider, "OAuth tokens loaded");
                Some(tokens)
            },
            None => {
                debug!(path = %path, provider, "provider not found in token store");
                None
            },
        }
    }

    pub fn save(&self, provider: &str, tokens: &OAuthTokens) -> Result<()> {
        let path = self.path.display().to_string();
        info!(path = %path, provider, "saving OAuth tokens");

        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }

        let mut map: HashMap<String, OAuthTokens> = std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|d| serde_json::from_str(&d).ok())
            .unwrap_or_default();

        map.insert(provider.to_string(), tokens.clone());

        let data = serde_json::to_string_pretty(&map)?;
        std::fs::write(&self.path, &data)?;

        // Set file permissions to 0600 on Unix
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.path, std::fs::Permissions::from_mode(0o600))?;
        }

        info!(path = %path, provider, "OAuth tokens saved");
        Ok(())
    }

    pub fn delete(&self, provider: &str) -> Result<()> {
        let path = self.path.display().to_string();
        info!(path = %path, provider, "deleting OAuth tokens");

        let data = match std::fs::read_to_string(&self.path) {
            Ok(d) => d,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.into()),
        };

        let mut map: HashMap<String, OAuthTokens> =
            serde_json::from_str(&data).map_err(|error| Error::unreadable(&self.path, &error))?;
        if map.remove(provider).is_none() {
            return Ok(());
        }

        let data = serde_json::to_string_pretty(&map)?;
        std::fs::write(&self.path, &data)?;
        Ok(())
    }

    pub fn list(&self) -> Vec<String> {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|d| serde_json::from_str::<HashMap<String, OAuthTokens>>(&d).ok())
            .map(|m| m.into_keys().collect())
            .unwrap_or_default()
    }

    /// Ids of the accounts of `provider` that have tokens, the default
    /// login first, then the others sorted.
    pub fn accounts(&self, provider: &str) -> Vec<String> {
        let mut ids: Vec<String> = self
            .list()
            .iter()
            .map(|key| TokenKey::parse(key))
            .filter(|key| key.provider() == provider)
            .map(|key| key.account_id().to_string())
            .collect();
        ids.sort_by(|a, b| {
            (a != DEFAULT_ACCOUNT_ID)
                .cmp(&(b != DEFAULT_ACCOUNT_ID))
                .then_with(|| a.cmp(b))
        });
        ids
    }

    /// Tokens of the default login of `provider`, else of its first other
    /// account. For calls that only need some login, like model discovery.
    pub fn load_any(&self, provider: &str) -> Option<(TokenKey, OAuthTokens)> {
        self.accounts(provider).into_iter().find_map(|id| {
            let key = TokenKey::new(provider, Some(&id));
            self.load(&key.storage_key()).map(|tokens| (key, tokens))
        })
    }
}

impl Default for TokenStore {
    fn default() -> Self {
        Self::new()
    }
}
