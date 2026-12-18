//! The short-lived Copilot API token a GitHub login is exchanged for. It
//! lives in memory only: a restart costs one exchange per login.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use {
    antre_agents::provider_error::{ProviderError, ProviderFailure},
    antre_oauth::{OAuthTokens, TokenStore},
    secrecy::{ExposeSecret, SecretString},
    tracing::{debug, info},
};

use {
    super::{
        diagnostics::{CopilotTokenResponse, log_copilot_response},
        endpoints::endpoint_from_metadata,
        provider::PROVIDER_NAME,
    },
    crate::account_logins::Login,
};

const COPILOT_TOKEN_URL: &str = "https://api.github.com/copilot_internal/v2/token";
const COPILOT_API_BASE: &str = "https://api.individual.githubcopilot.com";

/// Exchange again this long before the token expires.
const EXPIRY_MARGIN_SECS: u64 = 60;

#[derive(Clone)]
pub(super) struct CopilotAuth {
    pub(super) token: SecretString,
    pub(super) base_url: String,
    pub(super) is_enterprise: bool,
}

struct CachedAuth {
    /// The GitHub token it was made from: a new login of the same account
    /// may belong to someone else.
    github_token: SecretString,
    auth: CopilotAuth,
    expires_at: u64,
}

/// By login id.
fn cache() -> &'static Mutex<HashMap<String, CachedAuth>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CachedAuth>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The default login may be in the user-global config dir when Antre's is
/// elsewhere.
fn user_global_tokens() -> Option<OAuthTokens> {
    let home = antre_config::user_global_config_dir_if_different()?;
    TokenStore::with_path(home.join("oauth_tokens.json")).load(PROVIDER_NAME)
}

pub(super) fn copilot_login(account: Option<&str>) -> Login {
    Login::new(PROVIDER_NAME, account, user_global_tokens)
}

/// The login of `account`, or the one Automatic starts with.
pub(super) fn login_of(account: Option<&str>) -> Login {
    match account {
        Some(_) => copilot_login(account),
        None => Login::automatic(PROVIDER_NAME, user_global_tokens),
    }
}

/// Check if we have stored GitHub tokens for Copilot.
pub fn has_stored_tokens() -> bool {
    has_stored_tokens_for(None)
}

/// Whether `account` has tokens; with `None`, whether any login does.
pub fn has_stored_tokens_for(account: Option<&str>) -> bool {
    login_of(account).tokens().is_some()
}

/// Exchange the account's GitHub token for a Copilot API token now, so that
/// the first request does not wait for it.
pub async fn prefetch_api_token_metadata(
    client: &reqwest::Client,
    account_id: &str,
) -> anyhow::Result<()> {
    let login = copilot_login(Some(account_id));
    forget_api_token(&login);
    copilot_auth(client, &login).await.map(|_| ())
}

pub(super) fn forget_api_token(login: &Login) {
    cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&login.id());
}

fn cached_auth(login_id: &str, github_token: &SecretString) -> Option<CopilotAuth> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let cache = cache().lock().unwrap_or_else(|e| e.into_inner());
    let cached = cache.get(login_id)?;
    (cached.github_token.expose_secret() == github_token.expose_secret()
        && now + EXPIRY_MARGIN_SECS < cached.expires_at)
        .then(|| cached.auth.clone())
}

pub(super) async fn copilot_auth(
    client: &reqwest::Client,
    login: &Login,
) -> anyhow::Result<CopilotAuth> {
    copilot_auth_at(client, login, COPILOT_TOKEN_URL).await
}

async fn copilot_auth_at(
    client: &reqwest::Client,
    login: &Login,
    token_url: &str,
) -> anyhow::Result<CopilotAuth> {
    let github_token = login.tokens().ok_or_else(|| login.missing())?.access_token;
    let login_id = login.id();
    if let Some(auth) = cached_auth(&login_id, &github_token) {
        debug!(
            token_source = "cache",
            account = login_id,
            "using cached github-copilot API token"
        );
        return Ok(auth);
    }

    let resp = client
        .get(token_url)
        .header(
            "Authorization",
            format!("token {}", github_token.expose_secret()),
        )
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            "antre/0.1.0 (GitHub Copilot compatible client)",
        )
        .send()
        .await?;

    log_copilot_response(&resp, "token_exchange", Some(token_url), None);
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        let message = crate::redact::redact(&format!("Copilot token exchange failed: {body}"));
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(ProviderFailure::new(ProviderError::Auth, PROVIDER_NAME, message).into());
        }
        anyhow::bail!(message);
    }

    let response_body = resp.text().await?;
    let exchanged: CopilotTokenResponse =
        serde_json::from_str(&response_body).map_err(|error| {
            anyhow::anyhow!(
                "failed to parse Copilot token exchange response: {error} (response_bytes={})",
                response_body.len()
            )
        })?;
    let endpoint_api = exchanged
        .endpoints
        .as_ref()
        .and_then(|endpoints| endpoints.api.as_deref());
    let endpoint = endpoint_from_metadata(endpoint_api, exchanged.proxy_ep.as_deref());
    let endpoint_metadata_valid = endpoint.is_some();
    debug!(
        token_source = "exchange",
        endpoint_api = ?endpoint_api,
        proxy_ep = ?exchanged.proxy_ep,
        endpoint_metadata_valid,
        expires_at = exchanged.expires_at,
        sku = ?exchanged.sku,
        "received github-copilot API token metadata"
    );
    let (base_url, is_enterprise) = endpoint.map_or_else(
        || (COPILOT_API_BASE.to_string(), false),
        |endpoint| (endpoint.base_url, endpoint.is_enterprise),
    );
    crate::redact::remember_token(&login_id, exchanged.token.expose_secret());
    let auth = CopilotAuth {
        token: exchanged.token,
        base_url,
        is_enterprise,
    };
    info!(
        token_source = "exchange",
        account = login_id,
        endpoint = %auth.base_url,
        enterprise = auth.is_enterprise,
        endpoint_metadata_valid,
        "github-copilot authentication resolved"
    );
    cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(login_id, CachedAuth {
            github_token,
            auth: auth.clone(),
            expires_at: exchanged.expires_at,
        });
    Ok(auth)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::account_logins::tests::logins};

    #[tokio::test]
    async fn each_account_exchanges_its_own_token_once() {
        let mut server = mockito::Server::new_async().await;
        let expires_at = 4_000_000_000u64;
        let mut exchanges = Vec::new();
        for name in ["one", "two"] {
            exchanges.push(
                server
                    .mock("GET", "/token")
                    .match_header("authorization", format!("token gh-{name}").as_str())
                    .with_body(format!(
                        r#"{{"token":"api-{name}","expires_at":{expires_at}}}"#
                    ))
                    .expect(1)
                    .create_async()
                    .await,
            );
        }
        let (store, ids) = logins(PROVIDER_NAME, &[
            ("one", "gh-one", None),
            ("two", "gh-two", None),
        ])
        .await;
        let url = format!("{}/token", server.url());
        let client = reqwest::Client::new();
        for _ in 0..2 {
            for (id, name) in ids.iter().zip(["one", "two"]) {
                let mut login = copilot_login(Some(id));
                login.set_account_store(store.clone());
                let auth = copilot_auth_at(&client, &login, &url).await.unwrap();
                assert_eq!(auth.token.expose_secret(), &format!("api-{name}"));
                assert_eq!(auth.base_url, COPILOT_API_BASE);
            }
        }
        for exchange in exchanges {
            exchange.assert_async().await;
        }
    }

    #[test]
    fn a_token_is_not_reused_for_another_github_login() {
        let token = |text: &str| SecretString::from(text.to_string());
        cache()
            .lock()
            .unwrap()
            .insert("acc_relogin".into(), CachedAuth {
                github_token: token("gh-old"),
                auth: CopilotAuth {
                    token: token("api-old"),
                    base_url: COPILOT_API_BASE.into(),
                    is_enterprise: false,
                },
                expires_at: u64::MAX,
            });
        assert!(cached_auth("acc_relogin", &token("gh-old")).is_some());
        assert!(cached_auth("acc_relogin", &token("gh-new")).is_none());
    }
}
