use std::sync::Arc;

use {
    async_trait::async_trait,
    secrecy::{ExposeSecret, SecretString},
    tracing::{info, warn},
};

use crate::auth;

use crate::server::CoreStartupProfile;

pub(super) fn gateway_credentials_allowed(
    profile: CoreStartupProfile,
    network: &antre_tools::sandbox::NetworkPolicy,
) -> bool {
    !profile.is_headless() && *network != antre_tools::sandbox::NetworkPolicy::Blocked
}

pub(super) struct CredentialEnvVarProvider {
    pub(super) store: Arc<auth::CredentialStore>,
    pub(super) gateway_url: Option<String>,
    pub(super) sandbox_api_key: Option<SecretString>,
}

#[async_trait]
impl antre_tools::exec::EnvVarProvider for CredentialEnvVarProvider {
    async fn get_env_vars(&self) -> Vec<(String, SecretString)> {
        let mut vars = match self.store.get_all_env_values().await {
            Ok(values) => values
                .into_iter()
                .filter(|(key, _)| !key.starts_with("__ANTRE_"))
                .map(|(key, value)| (key, SecretString::from(value)))
                .collect(),
            Err(error) => {
                warn!(error = %error, "failed to load runtime env overrides for tools");
                Vec::new()
            },
        };

        if let Some(ref url) = self.gateway_url {
            vars.push(("ANTRE_GATEWAY_URL".into(), SecretString::from(url.clone())));
        }
        if let Some(ref key) = self.sandbox_api_key {
            vars.push((
                "ANTRE_API_KEY".into(),
                SecretString::from(key.expose_secret().to_owned()),
            ));
        }

        vars
    }
}

/// Delete the internal variables legacy-brand releases left in the credential
/// store. They are never read, and decrypting them on every listing fails
/// while the vault is sealed.
pub(super) async fn remove_legacy_internal_env_vars(store: &auth::CredentialStore) {
    let prefix = antre_config::legacy_brand::LEGACY_INTERNAL_ENV_PREFIX;
    match store.delete_env_vars_with_prefix(prefix).await {
        Ok(keys) if !keys.is_empty() => {
            info!(
                ?keys,
                "removed internal environment variables left by legacy-brand releases"
            );
        },
        Ok(_) => {},
        Err(error) => warn!(%error, "failed to remove legacy internal environment variables"),
    }
}

pub(super) async fn ensure_sandbox_api_key(store: &auth::CredentialStore) -> Option<String> {
    if let Ok(vals) = store.get_all_env_values().await
        && let Some((_, key)) = vals.iter().find(|(k, _)| k == "__ANTRE_SANDBOX_API_KEY")
    {
        return Some(key.clone());
    }

    let scopes = vec!["operator.read".to_string(), "operator.write".to_string()];
    match store.create_api_key("sandbox-ctl", Some(&scopes)).await {
        Ok((_id, raw_key)) => {
            if let Err(e) = store.set_env_var("__ANTRE_SANDBOX_API_KEY", &raw_key).await {
                warn!(error = %e, "failed to persist sandbox API key");
            }
            info!("created sandbox-ctl API key for antre-ctl");
            Some(raw_key)
        },
        Err(e) => {
            warn!(error = %e, "failed to create sandbox API key");
            None
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headless_profiles_never_create_gateway_credentials() {
        assert!(!gateway_credentials_allowed(
            CoreStartupProfile::Headless,
            &antre_tools::sandbox::NetworkPolicy::Trusted,
        ));
        assert!(!gateway_credentials_allowed(
            CoreStartupProfile::Headless,
            &antre_tools::sandbox::NetworkPolicy::Bypass,
        ));
    }
}
