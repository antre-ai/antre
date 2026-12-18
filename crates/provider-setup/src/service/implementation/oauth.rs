//! OAuth flow management — `oauth_start`, `oauth_complete`, `oauth_status`,
//! and device-flow implementations. A flow logs in a new account or an
//! existing one again.

use std::sync::Arc;

use {
    antre_accounts::{Credential, LoginRecord, Origin},
    antre_agents::provider_accounts::clear_account_limits,
    antre_config::schema::AccountUnavailable,
    antre_oauth::{
        CallbackServer, OAuthFlow, OAuthTokens, callback_port, device_flow, load_oauth_config,
        login_hint, normalize_loopback_redirect,
    },
    antre_service_traits::{ServiceError, ServiceResult},
    serde_json::Value,
    tracing::info,
};

use {
    super::{
        LiveProviderSetupService,
        support::{LoginOutcome, LoginOutcomes, PendingAccount, PendingOAuthFlow, account_error},
    },
    crate::{
        ProviderAccounts,
        oauth::{
            build_provider_headers, build_verification_uri_complete, github_login,
            normalize_loaded_redirect_uri,
        },
        provider_accounts::describe_error,
    },
};

/// What a finished login needs, cloned into the task that waits for it.
#[derive(Clone)]
pub(super) struct LoginSink {
    accounts: ProviderAccounts,
    outcomes: LoginOutcomes,
}

impl LoginSink {
    /// Remember how flow `flow_id` ended, for the UI polling it.
    async fn record(&self, flow_id: &str, result: &Result<String, String>) {
        let outcome = match result {
            Ok(account) => LoginOutcome::Done(account.clone()),
            Err(error) => LoginOutcome::Failed(error.clone()),
        };
        self.outcomes
            .write()
            .await
            .insert(flow_id.to_string(), outcome);
    }

    /// Store the login and rebuild the registry so that its models can be
    /// called. Returns the account's id.
    pub(super) async fn finish(
        &self,
        provider: &str,
        pending: &PendingAccount,
        tokens: OAuthTokens,
        client: &reqwest::Client,
    ) -> Result<String, String> {
        let login = match login_hint(&tokens) {
            Some(login) => Some(login),
            None if provider == "github-copilot" => {
                github_login(client, &tokens.access_token).await
            },
            None => None,
        };
        let account = self
            .accounts
            .store()
            .record_login(
                provider,
                LoginRecord {
                    account: pending.id.clone(),
                    label: pending.label.clone(),
                    login,
                    standby: false,
                },
                &tokens,
            )
            .await
            .map_err(|error| describe_error(&error))?;
        clear_account_limits(&account.id);
        prefetch_provider_api_metadata(provider, client, &account.id).await;
        self.accounts
            .set_enabled(provider, true)
            .await
            .map_err(|error| error.to_string())?;
        self.accounts.rebuild("login finished").await;
        self.accounts.announce_change().await;
        info!(provider, account = %account.slug, "OAuth login complete");
        Ok(account.id)
    }
}

fn str_param<'a>(params: &'a Value, name: &str) -> Option<&'a str> {
    params
        .get(name)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

impl LiveProviderSetupService {
    pub(super) fn login_sink(&self) -> LoginSink {
        LoginSink {
            accounts: self.accounts.clone(),
            outcomes: Arc::clone(&self.login_outcomes),
        }
    }

    /// The account a start request is for: `account` logs one in again,
    /// `newAccount` makes one labelled `label`. With neither, `None` when
    /// the provider has a working login already, else the login that lost
    /// its tokens, or a new one.
    pub(super) fn requested_account(
        &self,
        provider: &str,
        params: &Value,
    ) -> Result<Option<PendingAccount>, ServiceError> {
        let view = self.accounts.store().view();
        let logins = || {
            view.of(provider)
                .iter()
                .filter(|resolved| resolved.account.credential == Credential::Oauth)
        };
        if let Some(reference) = str_param(params, "account") {
            let account = logins()
                .map(|resolved| &resolved.account)
                .find(|account| account.id == reference || account.slug == reference)
                .ok_or_else(|| {
                    ServiceError::message(format!("unknown {provider} login: {reference}"))
                })?;
            if account.origin == Origin::External {
                return Err(ServiceError::message(format!(
                    "this login is read from {}; log in with the tool that made it",
                    account.reference.as_deref().unwrap_or("another tool")
                )));
            }
            return Ok(Some(PendingAccount {
                id: Some(account.id.clone()),
                label: None,
            }));
        }
        let wants_new = params
            .get("newAccount")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if wants_new {
            return Ok(Some(PendingAccount {
                id: None,
                label: str_param(params, "label").map(str::to_string),
            }));
        }
        if logins().any(|resolved| resolved.unavailable.is_none()) {
            return Ok(None);
        }
        let lost = logins().find(|resolved| {
            resolved.account.origin != Origin::External
                && resolved.unavailable == Some(AccountUnavailable::Missing)
        });
        Ok(Some(PendingAccount {
            id: lost.map(|resolved| resolved.account.id.clone()),
            label: None,
        }))
    }

    /// Start a device-flow OAuth for providers like GitHub Copilot.
    /// Returns `{ "userCode": "...", "verificationUri": "..." }` for the UI to display.
    async fn oauth_start_device_flow(
        &self,
        provider_name: String,
        oauth_config: antre_oauth::OAuthConfig,
        account: PendingAccount,
    ) -> ServiceResult {
        let client = reqwest::Client::new();
        let extra_headers = build_provider_headers(&provider_name);
        let device_resp = device_flow::request_device_code_with_headers(
            &client,
            &oauth_config,
            extra_headers.as_ref(),
        )
        .await
        .map_err(ServiceError::message)?;

        let user_code = device_resp.user_code.clone();
        let verification_uri = device_resp.verification_uri.clone();
        let verification_uri_complete = build_verification_uri_complete(
            &provider_name,
            &verification_uri,
            &user_code,
            device_resp.verification_uri_complete.clone(),
        );
        let device_code = device_resp.device_code.clone();
        let interval = device_resp.interval;
        let account_id = account.id.clone();
        let flow_id = format!("device:{user_code}");

        let sink = self.login_sink();
        let task_flow_id = flow_id.clone();
        tokio::spawn(async move {
            let result = match device_flow::poll_for_token_with_headers(
                &client,
                &oauth_config,
                &device_code,
                interval,
                extra_headers.as_ref(),
            )
            .await
            {
                Ok(tokens) => sink.finish(&provider_name, &account, tokens, &client).await,
                Err(e) => Err(e.to_string()),
            };
            if let Err(error) = &result {
                tracing::error!(provider = %provider_name, %error, "device-flow OAuth login failed");
            }
            sink.record(&task_flow_id, &result).await;
        });

        Ok(serde_json::json!({
            "deviceFlow": true,
            "userCode": user_code,
            "verificationUri": verification_uri,
            "verificationUriComplete": verification_uri_complete,
            "account": account_id,
            "flow": flow_id,
        }))
    }

    pub(super) async fn oauth_start_inner(&self, params: Value) -> ServiceResult {
        let provider_name = str_param(&params, "provider")
            .ok_or_else(|| "missing 'provider' parameter".to_string())?
            .to_string();

        // RFC 8252 S7.3/S8.3: loopback redirect URIs must use `http`.
        let redirect_uri = str_param(&params, "redirectUri").map(normalize_loopback_redirect);

        let mut oauth_config = load_oauth_config(&provider_name)
            .ok_or_else(|| format!("no OAuth config for provider: {provider_name}"))?;

        normalize_loaded_redirect_uri(&mut oauth_config);
        let requested = self.requested_account(&provider_name, &params)?;

        // The user asked for this provider, so it is turned on.
        self.accounts
            .set_enabled(&provider_name, true)
            .await
            .map_err(ServiceError::message)?;

        // Checked before the user logs in: the tokens could not be kept.
        if requested.is_some() && !self.accounts.store().can_write_secrets().await {
            return Err(account_error(antre_accounts::Error::VaultLocked));
        }

        let Some(account) = requested else {
            self.accounts_changed("already logged in").await;
            info!(provider = %provider_name, "login skipped, the provider has one already");
            return Ok(serde_json::json!({
                "alreadyAuthenticated": true,
            }));
        };

        if oauth_config.device_flow {
            return self
                .oauth_start_device_flow(provider_name, oauth_config, account)
                .await;
        }

        let has_registered_redirect = !oauth_config.redirect_uri.is_empty();
        let use_server_callback = redirect_uri.is_some() && !has_registered_redirect;
        if !has_registered_redirect && let Some(uri) = redirect_uri {
            oauth_config.redirect_uri = uri;
        }

        let port = callback_port(&oauth_config);
        let oauth_config_for_pending = oauth_config.clone();
        let flow = OAuthFlow::new(oauth_config);
        let auth_req = flow.start().map_err(ServiceError::message)?;

        let auth_url = auth_req.url.clone();
        let verifier = auth_req.pkce.verifier.clone();
        let expected_state = auth_req.state.clone();
        let account_id = account.id.clone();

        let pending = PendingOAuthFlow {
            provider_name: provider_name.clone(),
            oauth_config: oauth_config_for_pending,
            verifier: verifier.clone(),
            account: account.clone(),
        };
        self.pending_oauth
            .write()
            .await
            .insert(expected_state.clone(), pending);

        if use_server_callback {
            return Ok(serde_json::json!({
                "authUrl": auth_url,
                "account": account_id,
                "flow": expected_state,
            }));
        }

        // Spawn background task to wait for the callback and exchange the code
        let sink = self.login_sink();
        let bind_addr = self.callback_bind_addr.clone();
        let pending_oauth = Arc::clone(&self.pending_oauth);
        let callback_state = expected_state.clone();
        let flow_id = expected_state.clone();
        tokio::spawn(async move {
            match CallbackServer::wait_for_code(port, callback_state, &bind_addr).await {
                Ok(code) => {
                    let state_is_pending = pending_oauth
                        .write()
                        .await
                        .remove(&expected_state)
                        .is_some();
                    if !state_is_pending {
                        tracing::debug!(
                            provider = %provider_name,
                            "OAuth callback received after flow was already completed manually"
                        );
                        return;
                    }

                    let result = match flow.exchange(&code, &verifier).await {
                        Ok(tokens) => {
                            let client = reqwest::Client::new();
                            sink.finish(&provider_name, &account, tokens, &client).await
                        },
                        Err(e) => Err(e.to_string()),
                    };
                    if let Err(error) = &result {
                        tracing::error!(provider = %provider_name, %error, "OAuth login failed");
                    }
                    sink.record(&expected_state, &result).await;
                },
                Err(e) => {
                    // Ignore callback timeout/noise after successful manual completion.
                    if pending_oauth.read().await.get(&expected_state).is_none() {
                        tracing::debug!(
                            provider = %provider_name,
                            error = %e,
                            "OAuth callback wait ended after flow was completed elsewhere"
                        );
                        return;
                    }
                    tracing::error!(
                        provider = %provider_name,
                        error = %e,
                        "OAuth callback failed"
                    );
                },
            }
        });

        Ok(serde_json::json!({
            "authUrl": auth_url,
            "account": account_id,
            "flow": flow_id,
        }))
    }

    pub(super) async fn oauth_complete_inner(&self, params: Value) -> ServiceResult {
        let parsed_callback = str_param(&params, "callback")
            .map(antre_oauth::parse_callback_input)
            .transpose()
            .map_err(ServiceError::message)?;

        let code = str_param(&params, "code")
            .map(ToOwned::to_owned)
            .or_else(|| parsed_callback.as_ref().map(|parsed| parsed.code.clone()))
            .ok_or_else(|| "missing 'code' parameter".to_string())?;
        let state = str_param(&params, "state")
            .map(ToOwned::to_owned)
            .or_else(|| parsed_callback.as_ref().map(|parsed| parsed.state.clone()))
            .ok_or_else(|| "missing 'state' parameter".to_string())?;
        let requested_provider = str_param(&params, "provider");

        let pending = {
            let mut pending_oauth = self.pending_oauth.write().await;
            let pending = pending_oauth
                .get(&state)
                .cloned()
                .ok_or_else(|| "unknown or expired OAuth state".to_string())?;

            if let Some(provider) = requested_provider
                && provider != pending.provider_name
            {
                return Err(ServiceError::message(format!(
                    "provider mismatch for OAuth state: expected '{}', got '{}'",
                    pending.provider_name, provider
                )));
            }

            pending_oauth
                .remove(&state)
                .ok_or_else(|| "unknown or expired OAuth state".to_string())?
        };

        let sink = self.login_sink();
        let flow = OAuthFlow::new(pending.oauth_config);
        let tokens = match flow.exchange(&code, &pending.verifier).await {
            Ok(tokens) => tokens,
            Err(error) => {
                let message = error.to_string();
                sink.record(&state, &Err(message.clone())).await;
                return Err(ServiceError::message(message));
            },
        };

        let client = reqwest::Client::new();
        let result = sink
            .finish(&pending.provider_name, &pending.account, tokens, &client)
            .await;
        sink.record(&state, &result).await;
        let account = result.map_err(ServiceError::message)?;

        Ok(serde_json::json!({
            "ok": true,
            "provider": pending.provider_name,
            "account": account,
        }))
    }

    pub(super) async fn oauth_status_inner(&self, params: Value) -> ServiceResult {
        let provider_name = str_param(&params, "provider")
            .ok_or_else(|| "missing 'provider' parameter".to_string())?;

        if let Some(flow) = str_param(&params, "flow") {
            let outcome = self.login_outcomes.write().await.remove(flow);
            let done = outcome.is_some();
            let (account, error) = match outcome {
                Some(LoginOutcome::Done(account)) => (Some(account), None),
                Some(LoginOutcome::Failed(error)) => (None, Some(error)),
                None => (None, None),
            };
            return Ok(serde_json::json!({
                "provider": provider_name,
                "authenticated": account.is_some(),
                "done": done,
                "account": account,
                "error": error,
            }));
        }
        let view = self.accounts.store().view();
        let wanted = str_param(&params, "account");
        let authenticated = view.of(provider_name).iter().any(|resolved| {
            let account = &resolved.account;
            account.credential == Credential::Oauth
                && resolved.unavailable.is_none()
                && wanted.is_none_or(|wanted| account.id == wanted || account.slug == wanted)
        });
        Ok(serde_json::json!({
            "provider": provider_name,
            "authenticated": authenticated,
        }))
    }
}

/// Fetch what the provider needs besides the login, so that the first call
/// does not wait for it.
async fn prefetch_provider_api_metadata(
    provider: &str,
    client: &reqwest::Client,
    account_id: &str,
) {
    #[cfg(feature = "provider-github-copilot")]
    if provider == "github-copilot"
        && let Err(error) =
            antre_providers::github_copilot::prefetch_api_token_metadata(client, account_id).await
    {
        tracing::warn!(provider, %error, "failed to prefetch provider API token metadata");
    }
    #[cfg(not(feature = "provider-github-copilot"))]
    let _ = (provider, client, account_id);
}
