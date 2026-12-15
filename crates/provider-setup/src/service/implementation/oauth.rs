//! OAuth flow management — `oauth_start`, `oauth_complete`, `oauth_status`,
//! and device-flow implementations. A flow logs in the provider's default
//! login, a new account (`newAccount`) or an existing one again (`account`).

use std::{collections::HashMap, sync::Arc};

use {
    antre_oauth::{OAuthTokens, TokenKey, TokenStore},
    serde_json::Value,
    tokio::sync::RwLock,
    tracing::info,
};

use {
    antre_agents::provider_accounts::clear_account_limit,
    antre_config::schema::ProvidersConfig,
    antre_oauth::{
        CallbackServer, OAuthFlow, callback_port, device_flow, load_oauth_config, login_hint,
        normalize_loopback_redirect,
    },
    antre_providers::ProviderRegistry,
    antre_service_traits::{ServiceError, ServiceResult},
};

use {
    super::{
        LiveProviderSetupService,
        support::{LoginOutcome, LoginOutcomes, PendingAccount, PendingOAuthFlow},
    },
    crate::{
        config_helpers::{config_with_saved_keys, set_provider_enabled_in_config},
        key_store::KeyStore,
        oauth::{
            build_provider_headers, build_verification_uri_complete, github_login,
            has_oauth_tokens, normalize_loaded_redirect_uri,
        },
        oauth_accounts::{OAuthLogin, listed_accounts, new_login_id},
    },
};

/// What a finished login needs, cloned into the task that waits for it.
#[derive(Clone)]
pub(super) struct LoginSink {
    token_store: TokenStore,
    key_store: KeyStore,
    registry: Arc<RwLock<ProviderRegistry>>,
    base_config: ProvidersConfig,
    env_overrides: HashMap<String, String>,
    cw_overrides: HashMap<String, u32>,
    outcomes: LoginOutcomes,
}

impl LoginSink {
    /// Remember how flow `flow_id` ended, for the UI polling it.
    async fn record(&self, flow_id: &str, result: &Result<(), String>) {
        let outcome = match result {
            Ok(()) => LoginOutcome::Done,
            Err(error) => LoginOutcome::Failed(error.clone()),
        };
        self.outcomes
            .write()
            .await
            .insert(flow_id.to_string(), outcome);
    }

    /// Store the tokens under the account's key, record the account, and
    /// rebuild the registry so its models use the new login.
    pub(super) async fn finish(
        &self,
        provider: &str,
        account: Option<&PendingAccount>,
        tokens: OAuthTokens,
        client: &reqwest::Client,
    ) -> Result<(), String> {
        let key = TokenKey::new(provider, account.map(|a| a.id.as_str()));
        self.token_store
            .save(&key.storage_key(), &tokens)
            .map_err(|error| format!("cannot save {provider} tokens: {error}"))?;
        prefetch_provider_api_metadata(provider, client, &self.token_store, &key).await;
        if let Some(account) = account {
            let login = match login_hint(&tokens) {
                Some(login) => Some(login),
                None if provider == "github-copilot" => {
                    github_login(client, &tokens.access_token).await
                },
                None => None,
            };
            self.key_store
                .record_oauth_login(provider, &self.token_store, OAuthLogin {
                    id: account.id.clone(),
                    label: account.label.clone(),
                    login,
                })
                .map_err(|error| error.to_string())?;
            clear_account_limit(provider, &account.id);
        }

        let mut config = config_with_saved_keys(&self.base_config, &self.key_store, &[]);
        ensure_provider_enabled(&mut config, provider);
        let new_registry = ProviderRegistry::from_env_with_config_and_overrides(
            &config,
            &self.env_overrides,
            self.cw_overrides.clone(),
        );
        let provider_summary = new_registry.provider_summary();
        let model_count = new_registry.list_models().len();
        *self.registry.write().await = new_registry;
        info!(
            provider,
            account = key.account_id(),
            provider_summary = %provider_summary,
            models = model_count,
            "OAuth login complete, rebuilt provider registry"
        );
        Ok(())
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
            token_store: self.token_store.clone(),
            key_store: self.key_store.clone(),
            registry: Arc::clone(&self.registry),
            base_config: self.config_snapshot(),
            env_overrides: self.env_overrides.clone(),
            cw_overrides: self.global_cw_overrides.clone(),
            outcomes: Arc::clone(&self.login_outcomes),
        }
    }

    /// The account a start request names: `account` logs an existing one in
    /// again, `newAccount` makes a new one labelled `label`.
    pub(super) async fn requested_account(
        &self,
        provider: &str,
        params: &Value,
    ) -> Result<Option<PendingAccount>, ServiceError> {
        if let Some(id) = str_param(params, "account") {
            let listed = listed_accounts(&self.key_store, &self.token_store, provider)
                .iter()
                .any(|account| account.id == id && account.oauth);
            if !listed {
                return Err(ServiceError::message(format!(
                    "unknown {provider} login: {id}"
                )));
            }
            return Ok(Some(PendingAccount {
                id: id.to_string(),
                label: None,
            }));
        }
        if !params
            .get("newAccount")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return Ok(None);
        }
        let label = str_param(params, "label").map(str::to_string);
        let in_progress: Vec<String> = self
            .pending_oauth
            .read()
            .await
            .values()
            .filter(|flow| flow.provider_name == provider)
            .filter_map(|flow| flow.account.as_ref().map(|a| a.id.clone()))
            .collect();
        let id = new_login_id(
            &self.key_store,
            &self.token_store,
            provider,
            label.as_deref(),
            &in_progress,
        );
        Ok(Some(PendingAccount { id, label }))
    }

    /// Start a device-flow OAuth for providers like GitHub Copilot.
    /// Returns `{ "userCode": "...", "verificationUri": "..." }` for the UI to display.
    async fn oauth_start_device_flow(
        &self,
        provider_name: String,
        oauth_config: antre_oauth::OAuthConfig,
        account: Option<PendingAccount>,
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
        let account_id = account.as_ref().map(|a| a.id.clone());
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
                Ok(tokens) => {
                    sink.finish(&provider_name, account.as_ref(), tokens, &client)
                        .await
                },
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
        let account = self.requested_account(&provider_name, &params).await?;

        // User explicitly initiated OAuth for this provider; ensure it is enabled.
        set_provider_enabled_in_config(&provider_name, true)?;
        self.set_provider_enabled_in_memory(&provider_name, true);

        // A provider that already has a login skips a fresh flow, unless the
        // request is for an account.
        if account.is_none() && has_oauth_tokens(&provider_name, &self.token_store) {
            let client = reqwest::Client::new();
            prefetch_provider_api_metadata(
                &provider_name,
                &client,
                &self.token_store,
                &TokenKey::default_for(provider_name.as_str()),
            )
            .await;
            let mut effective = self.effective_config();
            ensure_provider_enabled(&mut effective, &provider_name);
            let new_registry = self.build_registry(&effective);
            let provider_summary = new_registry.provider_summary();
            let model_count = new_registry.list_models().len();
            let mut reg = self.registry.write().await;
            *reg = new_registry;
            info!(
                provider = %provider_name,
                provider_summary = %provider_summary,
                models = model_count,
                "oauth start skipped because provider already has tokens; rebuilt provider registry"
            );
            return Ok(serde_json::json!({
                "alreadyAuthenticated": true,
            }));
        }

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
        let account_id = account.as_ref().map(|a| a.id.clone());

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
                            sink.finish(&provider_name, account.as_ref(), tokens, &client)
                                .await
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

        set_provider_enabled_in_config(&pending.provider_name, true)?;
        self.set_provider_enabled_in_memory(&pending.provider_name, true);
        let client = reqwest::Client::new();
        let result = sink
            .finish(
                &pending.provider_name,
                pending.account.as_ref(),
                tokens,
                &client,
            )
            .await;
        sink.record(&state, &result).await;
        result.map_err(ServiceError::message)?;

        Ok(serde_json::json!({
            "ok": true,
            "provider": pending.provider_name,
            "account": pending.account.map(|account| account.id),
        }))
    }

    pub(super) async fn oauth_status_inner(&self, params: Value) -> ServiceResult {
        let provider_name = str_param(&params, "provider")
            .ok_or_else(|| "missing 'provider' parameter".to_string())?;

        if let Some(flow) = str_param(&params, "flow") {
            let outcome = self.login_outcomes.write().await.remove(flow);
            return Ok(serde_json::json!({
                "provider": provider_name,
                "authenticated": outcome == Some(LoginOutcome::Done),
                "done": outcome.is_some(),
                "error": match outcome {
                    Some(LoginOutcome::Failed(error)) => Some(error),
                    _ => None,
                },
            }));
        }
        let has_tokens = match str_param(&params, "account") {
            Some(account) => self
                .token_store
                .load(&TokenKey::new(provider_name, Some(account)).storage_key())
                .is_some(),
            None => has_oauth_tokens(provider_name, &self.token_store),
        };
        Ok(serde_json::json!({
            "provider": provider_name,
            "authenticated": has_tokens,
        }))
    }
}

async fn prefetch_provider_api_metadata(
    provider_name: &str,
    client: &reqwest::Client,
    token_store: &TokenStore,
    key: &TokenKey,
) {
    #[cfg(feature = "provider-github-copilot")]
    {
        if !is_github_copilot_provider(provider_name) {
            return;
        }
        if let Err(error) =
            antre_providers::github_copilot::prefetch_api_token_metadata(client, token_store, key)
                .await
        {
            tracing::warn!(
                provider = %provider_name,
                error = %error,
                "failed to prefetch provider API token metadata after OAuth"
            );
        }
    }
    #[cfg(not(feature = "provider-github-copilot"))]
    {
        let _ = (provider_name, client, token_store, key);
    }
}

#[cfg(feature = "provider-github-copilot")]
fn is_github_copilot_provider(provider_name: &str) -> bool {
    provider_name == "github-copilot"
}

pub(super) fn ensure_provider_enabled(config: &mut ProvidersConfig, provider: &str) {
    config
        .providers
        .entry(provider.to_string())
        .or_default()
        .enabled = true;
}
