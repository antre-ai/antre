//! `providers.import_external`: copy another tool's login here, only when
//! the user asks for it.

use {
    antre_accounts::{Credential, LoginRecord, Origin},
    antre_agents::provider_accounts::clear_account_limits,
    antre_config::schema::ExternalCredentialSource,
    antre_oauth::{OAuthTokens, login_hint},
    antre_service_traits::{ServiceError, ServiceResult},
    serde_json::Value,
    tracing::info,
};

use {
    super::{LiveProviderSetupService, support::account_error},
    crate::{
        environment::{CODEX_CLI_LABEL, CODEX_PROVIDER},
        oauth::{codex_cli_auth_path, read_codex_cli_tokens},
    },
};

impl LiveProviderSetupService {
    pub(super) async fn import_external_inner(&self, params: Value) -> ServiceResult {
        let source: ExternalCredentialSource = params
            .get("source")
            .cloned()
            .ok_or_else(|| "missing 'source' parameter".to_string())
            .and_then(|value| {
                serde_json::from_value(value)
                    .map_err(|_| "unknown credential source (expected \"codex-cli\")".to_string())
            })?;
        let (provider, label, path) = match source {
            ExternalCredentialSource::CodexCli => (
                CODEX_PROVIDER,
                CODEX_CLI_LABEL,
                codex_cli_auth_path()
                    .ok_or_else(|| ServiceError::message("home directory not found"))?,
            ),
        };
        let tokens = read_codex_cli_tokens(&path).map_err(ServiceError::message)?;
        self.import_login(provider, label, &tokens).await?;
        info!(
            provider,
            source = %path.display(),
            "imported external credentials at the user's request"
        );
        Ok(serde_json::json!({ "provider": provider, "imported": true }))
    }

    /// Store a login made elsewhere. The same person's earlier login is
    /// replaced rather than listed twice.
    pub(super) async fn import_login(
        &self,
        provider: &str,
        label: &str,
        tokens: &OAuthTokens,
    ) -> Result<(), ServiceError> {
        let store = self.accounts.store();
        let login = login_hint(tokens);
        let known = store.view().of(provider).iter().find_map(|resolved| {
            let account = &resolved.account;
            let same = match &login {
                Some(_) => account.login == login,
                None => account.label.as_deref() == Some(label),
            };
            (account.origin == Origin::Ui && account.credential == Credential::Oauth && same)
                .then(|| account.id.clone())
        });
        let record = LoginRecord {
            label: known.is_none().then(|| label.to_string()),
            account: known,
            login,
            standby: false,
        };
        let account = store
            .record_login(provider, record, tokens)
            .await
            .map_err(account_error)?;
        clear_account_limits(&account.id);
        self.accounts
            .set_enabled(provider, true)
            .await
            .map_err(ServiceError::message)?;
        self.accounts_changed("login imported").await;
        Ok(())
    }
}
