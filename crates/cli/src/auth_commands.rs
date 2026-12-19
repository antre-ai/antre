use {
    antre_accounts::{Account, AccountStore, AccountView, Credential, LoginRecord, Origin},
    antre_config::schema::AccountUnavailable,
    antre_oauth::{
        CallbackServer, OAuthFlow, OAuthTokens, callback_port, device_flow, load_oauth_config,
        login_hint, parse_callback_input,
    },
    anyhow::Result,
    clap::Subcommand,
};

use crate::accounts::{self, Accounts};

#[derive(Subcommand)]
pub enum AuthAction {
    /// Log in to a provider via OAuth.
    Login {
        /// Provider name (e.g. "openai-codex").
        #[arg(long)]
        provider: String,
        /// Log in this account again, instead of adding one.
        #[arg(long, conflicts_with = "label")]
        account: Option<String>,
        /// Add an account with this name.
        #[arg(long)]
        label: Option<String>,
    },
    /// List the accounts of every provider and whether they can be used.
    Status,
    /// Log out from a provider.
    Logout {
        /// Provider name (e.g. "openai-codex").
        #[arg(long)]
        provider: String,
        /// Log out of this account only.
        #[arg(long)]
        account: Option<String>,
    },
    /// Reset gateway authentication (remove password, sessions, passkeys, API keys).
    ResetPassword,
    /// Reset agent identity and user profile (triggers onboarding on next start).
    ResetIdentity,
    /// Create a new API key for authenticating with the gateway.
    CreateApiKey {
        /// Label for the API key (e.g. "CLI tool", "CI pipeline").
        #[arg(long)]
        label: String,
        /// Comma-separated list of scopes. If omitted, the key has full access.
        /// Valid scopes: operator.read, operator.write, operator.approvals, operator.pairing
        #[arg(long)]
        scopes: Option<String>,
    },
}

pub async fn handle_auth(action: AuthAction) -> Result<()> {
    match action {
        AuthAction::Login {
            provider,
            account,
            label,
        } => login(&provider, LoginTarget { account, label }).await,
        AuthAction::Status => status().await,
        AuthAction::Logout { provider, account } => logout(&provider, account.as_deref()).await,
        AuthAction::ResetPassword => reset_password().await,
        AuthAction::ResetIdentity => reset_identity(),
        AuthAction::CreateApiKey { label, scopes } => create_api_key(&label, scopes).await,
    }
}

/// Which account a login is for.
#[derive(Debug, Default)]
struct LoginTarget {
    account: Option<String>,
    label: Option<String>,
}

impl LoginTarget {
    /// The account to log in again. Without one named, it is the one the
    /// login belongs to, else one that lost its login; `None` adds one.
    fn existing(&self, view: &AccountView, provider: &str, login: Option<&str>) -> Option<String> {
        if self.account.is_some() || self.label.is_some() {
            return self.account.clone();
        }
        let logins: Vec<_> = view
            .of(provider)
            .iter()
            .filter(|resolved| {
                resolved.account.credential == Credential::Oauth
                    && resolved.account.origin != Origin::External
            })
            .collect();
        logins
            .iter()
            .find(|resolved| login.is_some() && resolved.account.login.as_deref() == login)
            .or_else(|| {
                logins
                    .iter()
                    .find(|resolved| resolved.unavailable == Some(AccountUnavailable::Missing))
            })
            .map(|resolved| resolved.account.id.clone())
    }
}

/// Open the accounts before the browser, so that nothing is asked in vain.
async fn open_for_login(provider: &str, target: &LoginTarget) -> Result<AccountStore> {
    let config = antre_config::discover_and_load();
    let config_dir = antre_config::config_dir()
        .ok_or_else(|| anyhow::anyhow!("could not determine config directory"))?;
    let store = Accounts::open_to_add(&config_dir, &antre_config::data_dir(), &config)
        .await?
        .store;
    if !store.can_write_secrets().await {
        anyhow::bail!(
            "the vault is locked, so a login cannot be saved; log in from Settings › Models and providers once it is unlocked"
        );
    }
    if let Some(account) = &target.account
        && store.view().find(provider, account).is_none()
    {
        anyhow::bail!(
            "{provider} has no account {account}; `antre auth status` lists them, --label adds one"
        );
    }
    Ok(store)
}

async fn save_login(
    store: &AccountStore,
    provider: &str,
    target: &LoginTarget,
    tokens: &OAuthTokens,
) -> Result<Account> {
    let login = login_hint(tokens);
    let account = target.existing(&store.view(), provider, login.as_deref());
    let record = LoginRecord {
        account,
        label: target.label.clone(),
        login,
        standby: false,
    };
    Ok(store.record_login(provider, record, tokens).await?)
}

fn print_logged_in(provider: &str, account: &Account) {
    println!(
        "Successfully logged in to {provider} (account {})",
        account.slug
    );
    println!("{}", accounts::RESTART_HINT);
}

async fn login(provider: &str, target: LoginTarget) -> Result<()> {
    let config = load_oauth_config(provider)
        .ok_or_else(|| anyhow::anyhow!("unknown OAuth provider: {provider}"))?;
    let store = open_for_login(provider, &target).await?;

    if config.device_flow {
        return login_device_flow(provider, &config, &store, &target).await;
    }

    let port = callback_port(&config);
    let flow = OAuthFlow::new(config);
    let req = flow.start()?;

    println!("Opening browser for authentication...");
    if open::that(&req.url).is_err() {
        println!("Could not open browser. Please visit:\n{}", req.url);
    }

    println!("Waiting for callback on http://127.0.0.1:{port}/auth/callback ...");
    println!(
        "If this callback cannot be reached, you'll be prompted to paste the redirect URL manually."
    );
    let code = match CallbackServer::wait_for_code(port, req.state.clone(), "127.0.0.1").await {
        Ok(code) => code,
        Err(error) => {
            println!("Automatic OAuth callback failed: {error}");
            println!("Paste the full callback URL (or code#state), then press Enter:");
            read_pasted_callback_code(&req.state)?
        },
    };

    println!("Exchanging code for tokens...");
    let tokens = flow.exchange(&code, &req.pkce.verifier).await?;

    let account = save_login(&store, provider, &target, &tokens).await?;
    print_logged_in(provider, &account);
    Ok(())
}

async fn prefetch_provider_api_metadata(
    provider: &str,
    client: &reqwest::Client,
    store: &AccountStore,
    account_id: &str,
) {
    #[cfg(feature = "provider-github-copilot")]
    {
        if !is_github_copilot_provider(provider) {
            return;
        }
        antre_providers::set_account_store(store.clone());
        if let Err(error) =
            antre_providers::github_copilot::prefetch_api_token_metadata(client, account_id).await
        {
            eprintln!("Warning: failed to prefetch GitHub Copilot API endpoint metadata: {error}");
        }
    }
    #[cfg(not(feature = "provider-github-copilot"))]
    {
        let _ = (provider, client, store, account_id);
    }
}

#[cfg(feature = "provider-github-copilot")]
fn is_github_copilot_provider(provider: &str) -> bool {
    provider == "github-copilot"
}

fn read_pasted_callback_code(expected_state: &str) -> Result<String> {
    let mut input = String::new();
    std::io::stdin().read_line(&mut input)?;
    extract_pasted_callback_code(&input, expected_state)
}

fn extract_pasted_callback_code(input: &str, expected_state: &str) -> Result<String> {
    let parsed = parse_callback_input(input).map_err(|error| {
        anyhow::anyhow!(
            "invalid callback input; expected URL, query string, or code#state: {error}"
        )
    })?;

    if parsed.state != expected_state {
        anyhow::bail!("OAuth state mismatch in pasted callback");
    }

    Ok(parsed.code)
}

async fn login_device_flow(
    provider: &str,
    config: &antre_oauth::OAuthConfig,
    store: &AccountStore,
    target: &LoginTarget,
) -> Result<()> {
    let client = reqwest::Client::new();

    // Build extra headers for providers that need them (e.g. Kimi Code).
    let extra_headers = build_provider_headers(provider);
    let extra = extra_headers.as_ref();

    let device_resp = device_flow::request_device_code_with_headers(&client, config, extra).await?;

    // Prefer verification_uri_complete (auto-includes user code).
    let open_url = device_resp
        .verification_uri_complete
        .as_deref()
        .unwrap_or(&device_resp.verification_uri);

    println!("Opening browser for device authorization...");
    println!("Your code: {}", device_resp.user_code);
    if open::that(open_url).is_err() {
        println!("Could not open browser. Please visit:\n{open_url}");
    }

    println!("Waiting for authorization...");
    let tokens = device_flow::poll_for_token_with_headers(
        &client,
        config,
        &device_resp.device_code,
        device_resp.interval,
        extra,
    )
    .await?;

    let account = save_login(store, provider, target, &tokens).await?;
    prefetch_provider_api_metadata(provider, &client, store, &account.id).await;
    print_logged_in(provider, &account);
    Ok(())
}

/// Build provider-specific extra headers for the device flow.
fn build_provider_headers(provider: &str) -> Option<reqwest::header::HeaderMap> {
    match provider {
        "kimi-code" => Some(antre_oauth::kimi_headers()),
        _ => None,
    }
}

async fn status() -> Result<()> {
    let config = antre_config::discover_and_load();
    let opened = Accounts::read(&antre_config::data_dir(), &config).await?;
    let view = opened.current(&config).await?;
    let limits = accounts::limits(&opened.store).await;
    for line in status_lines(&view, &limits) {
        println!("{line}");
    }
    if let Some(config_dir) = antre_config::config_dir()
        && !accounts::waiting_files(&config_dir).is_empty()
    {
        println!("Keys saved by an earlier version are added when the server starts.");
    }
    Ok(())
}

fn status_lines(
    view: &AccountView,
    limits: &std::collections::HashMap<String, antre_accounts::StoredLimit>,
) -> Vec<String> {
    let mut lines = Vec::new();
    let mut provider = None;
    for resolved in view.all() {
        if provider != Some(&resolved.account.provider) {
            provider = Some(&resolved.account.provider);
            lines.push(resolved.account.provider.clone());
        }
        lines.push(format!("  {}", accounts::describe(resolved, limits)));
    }
    if lines.is_empty() {
        lines.push("No provider accounts.".into());
    }
    lines
}

async fn logout(provider: &str, account: Option<&str>) -> Result<()> {
    let config = antre_config::discover_and_load();
    let config_dir = antre_config::config_dir()
        .ok_or_else(|| anyhow::anyhow!("could not determine config directory"))?;
    let store = Accounts::open_to_add(&config_dir, &antre_config::data_dir(), &config)
        .await?
        .store;
    for label in log_out_of(&store, provider, account).await? {
        println!("Logged out from {provider} (account {label})");
    }
    println!("{}", accounts::RESTART_HINT);
    Ok(())
}

/// Forget the tokens of one login, or of every login of a provider.
async fn log_out_of(
    store: &AccountStore,
    provider: &str,
    account: Option<&str>,
) -> Result<Vec<String>> {
    let view = store.view();
    let logins: Vec<&Account> = view
        .of(provider)
        .iter()
        .map(|resolved| &resolved.account)
        .filter(|found| account.is_none_or(|name| found.id == name || found.slug == name))
        .filter(|found| found.credential == Credential::Oauth && found.protection.is_some())
        .collect();
    if logins.is_empty() {
        match account {
            Some(name) => anyhow::bail!("{provider} has no login named {name}"),
            None => anyhow::bail!("{provider} has no login"),
        }
    }
    let mut names = Vec::new();
    for login in logins {
        store.log_out(&login.id).await?;
        names.push(login.slug.clone());
    }
    Ok(names)
}

fn reset_identity() -> Result<()> {
    antre_config::loader::update_config(|cfg| {
        cfg.identity = Default::default();
        cfg.user = Default::default();
    })?;
    println!("Identity and user profile cleared. Onboarding will be required on next load.");
    Ok(())
}

async fn reset_password() -> Result<()> {
    let data_dir = antre_config::data_dir();
    let db_path = data_dir.join("antre.db");
    if !db_path.exists() {
        println!("No database found at {}", db_path.display());
        return Ok(());
    }

    antre_gateway::auth::CredentialStore::reset_from_db_path(&db_path).await?;
    for line in reset_password_success_lines() {
        println!("{line}");
    }
    Ok(())
}

fn reset_password_success_lines() -> [&'static str; 2] {
    [
        "Authentication reset. Password, sessions, passkeys, and API keys removed.",
        "Authentication is now off. To turn it on again, set a password or a passkey in Settings › Authentication.",
    ]
}

async fn create_api_key(label: &str, scopes_str: Option<String>) -> Result<()> {
    let data_dir = antre_config::data_dir();
    let db_path = data_dir.join("antre.db");
    if !db_path.exists() {
        anyhow::bail!(
            "No database found at {}. Start the gateway first to initialize it.",
            db_path.display()
        );
    }

    // Parse and validate scopes
    let scopes: Option<Vec<String>> = if let Some(ref s) = scopes_str {
        let parsed: Vec<String> = s.split(',').map(|s| s.trim().to_string()).collect();
        for scope in &parsed {
            if !antre_gateway::auth::VALID_SCOPES.contains(&scope.as_str()) {
                anyhow::bail!(
                    "Invalid scope: {scope}\nValid scopes: {}",
                    antre_gateway::auth::VALID_SCOPES.join(", ")
                );
            }
        }
        Some(parsed)
    } else {
        None
    };

    // Connect to database and create the key
    let db_url = format!("sqlite:{}", db_path.display());
    let pool = sqlx::SqlitePool::connect(&db_url).await?;
    let config = antre_config::discover_and_load();
    let store = antre_gateway::auth::CredentialStore::with_config(pool, &config.auth).await?;

    let (id, raw_key) = store.create_api_key(label, scopes.as_deref()).await?;

    println!("API key created successfully!");
    println!();
    println!("  ID:     {id}");
    println!("  Label:  {label}");
    if let Some(ref s) = scopes {
        println!("  Scopes: {}", s.join(", "));
    } else {
        println!("  Scopes: Full access (all scopes)");
    }
    println!();
    println!("Key (save this now, it won't be shown again):");
    println!();
    println!("  {raw_key}");
    println!();

    Ok(())
}

#[cfg(test)]
mod tests {
    use {super::*, std::collections::HashMap};

    async fn store(dir: &tempfile::TempDir) -> AccountStore {
        match Accounts::open(dir.path(), &antre_config::AntreConfig::default()).await {
            Ok(accounts) => accounts.store,
            Err(error) => panic!("{error:#}"),
        }
    }

    fn tokens(access: &str) -> OAuthTokens {
        OAuthTokens {
            access_token: access.to_string().into(),
            refresh_token: None,
            id_token: None,
            account_id: None,
            expires_at: None,
        }
    }

    #[tokio::test]
    async fn logins_add_up_and_a_lost_one_comes_back() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let store = store(&dir).await;
        let first = save_login(
            &store,
            "openai-codex",
            &LoginTarget::default(),
            &tokens("a"),
        )
        .await?;
        let work = LoginTarget {
            label: Some("Work".into()),
            ..LoginTarget::default()
        };
        let second = save_login(&store, "openai-codex", &work, &tokens("b")).await?;
        assert_ne!(first.id, second.id);

        let again = LoginTarget {
            account: Some("work".into()),
            ..LoginTarget::default()
        };
        let renewed = save_login(&store, "openai-codex", &again, &tokens("c")).await?;
        assert_eq!(renewed.id, second.id);

        assert_eq!(log_out_of(&store, "openai-codex", Some("work")).await?, [
            "work"
        ]);
        let lines = status_lines(&store.view(), &HashMap::new()).join("\n");
        assert!(lines.contains("logged out"), "{lines}");
        assert!(lines.starts_with("openai-codex\n"), "{lines}");

        let back = save_login(
            &store,
            "openai-codex",
            &LoginTarget::default(),
            &tokens("d"),
        )
        .await?;
        assert_eq!(back.id, second.id);
        Ok(())
    }

    #[tokio::test]
    async fn logging_out_needs_a_login() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let store = store(&dir).await;
        assert!(log_out_of(&store, "openai-codex", None).await.is_err());
        save_login(
            &store,
            "openai-codex",
            &LoginTarget::default(),
            &tokens("a"),
        )
        .await?;
        assert!(
            log_out_of(&store, "openai-codex", Some("other"))
                .await
                .is_err()
        );
        assert_eq!(log_out_of(&store, "openai-codex", None).await?.len(), 1);
        Ok(())
    }

    #[test]
    fn reset_password_message_describes_disabled_auth_state() {
        let lines = reset_password_success_lines();
        assert_eq!(
            lines[0],
            "Authentication reset. Password, sessions, passkeys, and API keys removed."
        );
        assert_eq!(
            lines[1],
            "Authentication is now off. To turn it on again, set a password or a passkey in Settings › Authentication."
        );
    }

    #[test]
    fn pasted_callback_code_state_mismatch_is_rejected() {
        let result = extract_pasted_callback_code(
            "http://localhost:1455/auth/callback?code=abc&state=state-a",
            "state-b",
        );
        let err = match result {
            Ok(code) => panic!("state mismatch should fail, got code: {code}"),
            Err(error) => error,
        };

        assert!(err.to_string().contains("state mismatch"));
    }

    #[test]
    fn pasted_callback_code_extracts_code_when_state_matches() {
        let result = extract_pasted_callback_code("abc123#state-ok", "state-ok");
        let code = match result {
            Ok(code) => code,
            Err(error) => panic!("matching state should succeed: {error}"),
        };
        assert_eq!(code, "abc123");
    }
}
