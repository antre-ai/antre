//! Where OAuth providers read their tokens: the account store shared by the
//! whole process, or the token file for callers without one.

use std::{
    future::Future,
    sync::{Arc, Mutex, OnceLock, RwLock},
};

use {
    antre_accounts::AccountStore,
    antre_agents::provider_error::{ProviderError, ProviderFailure},
    antre_config::ACCOUNT_ID_PREFIX,
    antre_oauth::{OAuthTokens, TokenKey, TokenStore},
    secrecy::ExposeSecret,
};

fn shared() -> &'static RwLock<Option<AccountStore>> {
    static STORE: OnceLock<RwLock<Option<AccountStore>>> = OnceLock::new();
    STORE.get_or_init(|| RwLock::new(None))
}

/// Give the providers the store their logins are in. Called once at startup,
/// before the registry is built.
pub fn set_account_store(store: AccountStore) {
    *shared().write().unwrap_or_else(|e| e.into_inner()) = Some(store);
}

/// The process-wide store, when one was set.
#[must_use]
pub fn account_store() -> Option<AccountStore> {
    shared().read().unwrap_or_else(|e| e.into_inner()).clone()
}

#[derive(Clone)]
enum Source {
    Account {
        id: String,
        /// The process-wide store when `None`.
        store: Option<AccountStore>,
    },
    File {
        store: TokenStore,
        key: TokenKey,
    },
}

/// One login of an OAuth provider.
#[derive(Clone)]
pub(crate) struct Login {
    provider: &'static str,
    source: Source,
    /// Where the default login may also be when the token file has none.
    elsewhere: fn() -> Option<OAuthTokens>,
}

impl Login {
    /// The login of `account`: an account id of the store, or the slug of a
    /// login in the token file, the default one when `None`.
    pub(crate) fn new(
        provider: &'static str,
        account: Option<&str>,
        elsewhere: fn() -> Option<OAuthTokens>,
    ) -> Self {
        let source = match account.filter(|id| id.starts_with(ACCOUNT_ID_PREFIX)) {
            Some(id) => Source::Account {
                id: id.to_string(),
                store: None,
            },
            None => Source::File {
                store: TokenStore::new(),
                key: TokenKey::new(provider, account),
            },
        };
        Self {
            provider,
            source,
            elsewhere,
        }
    }

    /// The login Automatic starts with, for callers that know no account.
    pub(crate) fn automatic(
        provider: &'static str,
        elsewhere: fn() -> Option<OAuthTokens>,
    ) -> Self {
        let source = match account_store() {
            Some(store) => {
                let view = store.view();
                let id = view
                    .automatic(provider)
                    .first()
                    .map(|resolved| resolved.account.id.clone())
                    .unwrap_or_default();
                Source::Account {
                    id,
                    store: Some(store),
                }
            },
            None => {
                let store = TokenStore::new();
                let key = store
                    .load_any(provider)
                    .map_or_else(|| TokenKey::default_for(provider), |(key, _)| key);
                Source::File { store, key }
            },
        };
        Self {
            provider,
            source,
            elsewhere,
        }
    }

    /// Read the account from `account_store` instead of the process-wide one.
    pub(crate) fn set_account_store(&mut self, account_store: AccountStore) {
        if let Source::Account { store, .. } = &mut self.source {
            *store = Some(account_store);
        }
    }

    #[cfg(test)]
    pub(crate) fn in_file(
        provider: &'static str,
        store: TokenStore,
        account: Option<&str>,
    ) -> Self {
        Self {
            provider,
            source: Source::File {
                store,
                key: TokenKey::new(provider, account),
            },
            elsewhere: || None,
        }
    }

    /// Names the login in logs, and keys what is cached for it.
    pub(crate) fn id(&self) -> String {
        match &self.source {
            Source::Account { id, .. } => id.clone(),
            Source::File { key, .. } => format!("{}/{}", self.provider, key.account_id()),
        }
    }

    /// The stored tokens, fresh or not.
    pub(crate) fn tokens(&self) -> Option<OAuthTokens> {
        let tokens = self.stored_tokens()?;
        self.remember(&tokens);
        Some(tokens)
    }

    /// Keep `tokens` out of what the provider repeats.
    fn remember(&self, tokens: &OAuthTokens) {
        remember_tokens(&self.id(), tokens);
    }

    fn stored_tokens(&self) -> Option<OAuthTokens> {
        match &self.source {
            Source::Account { id, store } => {
                let store = store.clone().or_else(account_store)?;
                store.view().login_tokens(id).map(|(tokens, _)| tokens)
            },
            Source::File { store, key } => store
                .load(&key.storage_key())
                .or_else(|| key.is_default().then(self.elsewhere).flatten()),
        }
    }

    /// The failure of a call made without tokens.
    pub(crate) fn missing(&self) -> anyhow::Error {
        let provider = self.provider;
        match &self.source {
            Source::Account { .. } => self.refused(format!(
                "not logged in to {provider}: log in again in Settings › Models and providers"
            )),
            Source::File { key, .. } => anyhow::anyhow!(
                "not logged in to {provider} (account {}) — log in again in Settings › Models and providers, or run `antre auth login --provider {provider}`",
                key.account_id()
            ),
        }
    }

    fn refused(&self, message: String) -> anyhow::Error {
        ProviderFailure::new(ProviderError::Auth, self.provider, message).into()
    }

    /// The failure of tokens that expired and cannot be renewed.
    pub(crate) fn expired(provider: &str) -> anyhow::Error {
        ProviderFailure::new(
            ProviderError::Auth,
            provider,
            format!("{provider} token expired and no refresh token available"),
        )
        .into()
    }

    /// Tokens `is_fresh` accepts, renewed with `refresh` when needed.
    pub(crate) async fn fresh_tokens<Refresh, Refreshing>(
        &self,
        is_fresh: fn(&OAuthTokens) -> bool,
        refresh: Refresh,
    ) -> anyhow::Result<OAuthTokens>
    where
        Refresh: FnOnce(OAuthTokens) -> Refreshing + Send,
        Refreshing: Future<Output = anyhow::Result<OAuthTokens>> + Send,
    {
        let tokens = self
            .renewed_tokens(is_fresh, refresh)
            .await
            .map_err(crate::redact::redact_error)?;
        self.remember(&tokens);
        Ok(tokens)
    }

    async fn renewed_tokens<Refresh, Refreshing>(
        &self,
        is_fresh: fn(&OAuthTokens) -> bool,
        refresh: Refresh,
    ) -> anyhow::Result<OAuthTokens>
    where
        Refresh: FnOnce(OAuthTokens) -> Refreshing + Send,
        Refreshing: Future<Output = anyhow::Result<OAuthTokens>> + Send,
    {
        let (id, store) = match &self.source {
            Source::File { store, key } => {
                let tokens = self.tokens().ok_or_else(|| self.missing())?;
                if is_fresh(&tokens) {
                    return Ok(tokens);
                }
                let renewed = refresh(tokens).await?;
                store.save(&key.storage_key(), &renewed)?;
                return Ok(renewed);
            },
            Source::Account { id, store } => (id, store.clone().or_else(account_store)),
        };
        let store = store.ok_or_else(|| self.missing())?;
        // The store only carries the text of a refresh error; its cause
        // decides whether another account is worth trying.
        let refresh_error = Arc::new(Mutex::new(None));
        let noted = Arc::clone(&refresh_error);
        let login = self.id();
        let renewed = store
            .fresh_tokens(id, is_fresh, move |tokens| {
                remember_tokens(&login, &tokens);
                let renewing = refresh(tokens);
                async move {
                    renewing.await.map_err(|error| {
                        let text = crate::redact::redact(&error.to_string());
                        *noted.lock().unwrap_or_else(|e| e.into_inner()) = Some(error);
                        text
                    })
                }
            })
            .await;
        let Err(error) = renewed else {
            return Ok(renewed?);
        };
        let cause = refresh_error
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        Err(match (cause, error) {
            (Some(cause), _) => self.refresh_failure(cause),
            (None, antre_accounts::Error::UnknownAccount(_)) => self.missing(),
            (
                None,
                error @ (antre_accounts::Error::Invalid(_) | antre_accounts::Error::VaultLocked),
            ) => self.refused(error.to_string()),
            (None, error) => error.into(),
        })
    }

    fn refresh_failure(&self, error: anyhow::Error) -> anyhow::Error {
        if ProviderFailure::find(&error).is_some() {
            return error;
        }
        let http = match error.downcast_ref::<antre_oauth::Error>() {
            Some(antre_oauth::Error::Reqwest(http)) => Some(http),
            _ => error.downcast_ref::<reqwest::Error>(),
        };
        let Some(http) = http else {
            return error;
        };
        let cause = match http.status() {
            Some(status) if status.is_client_error() => ProviderError::Auth,
            Some(status) => ProviderError::Server {
                status: status.as_u16(),
            },
            None => ProviderError::Network,
        };
        ProviderFailure::new(
            cause,
            self.provider,
            format!("could not renew the {} login: {http}", self.provider),
        )
        .into()
    }
}

fn remember_tokens(login: &str, tokens: &OAuthTokens) {
    let secrets = [
        Some(&tokens.access_token),
        tokens.refresh_token.as_ref(),
        tokens.id_token.as_ref(),
    ];
    for secret in secrets.into_iter().flatten() {
        crate::redact::remember_token(login, secret.expose_secret());
    }
}

/// How a stream reports that it could not get its tokens.
pub(crate) fn login_error_event(error: &anyhow::Error) -> antre_agents::model::StreamEvent {
    match ProviderFailure::find(error) {
        Some(failure) => antre_agents::model::StreamEvent::Failure(failure.clone()),
        None => antre_agents::model::StreamEvent::Error(error.to_string()),
    }
}

/// Run a model list request on its own thread and runtime, because the
/// registry is built by code that must not block the caller's runtime.
pub(crate) fn discover_in_background<Fetching>(
    fetching: Fetching,
) -> std::sync::mpsc::Receiver<anyhow::Result<Vec<crate::DiscoveredModel>>>
where
    Fetching: Future<Output = anyhow::Result<Vec<crate::DiscoveredModel>>> + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let result = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(anyhow::Error::from)
            .and_then(|runtime| runtime.block_on(fetching));
        let _ = tx.send(result);
    });
    rx
}

#[cfg(test)]
pub(crate) mod tests;
