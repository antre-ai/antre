#![allow(clippy::unwrap_used, clippy::expect_used)]

//! No RPC answer, event, error or log line holds a secret.
//!
//! The scenario runs in a process of its own: it needs its own home,
//! variables and process-wide log output.

use {
    super::LiveProviderSetupService,
    crate::{
        ProviderAccounts, SetupBroadcaster,
        test_support::{VAULT_PASSWORD, locked_vault, pool, sources, start},
    },
    antre_accounts::{AccountLimitKind, LoginRecord},
    antre_agents::provider_accounts::{AccountLimit, restore_account_limits},
    antre_config::schema::{ExternalCredentialSource, ProviderEntry, ProvidersConfig},
    antre_oauth::OAuthTokens,
    antre_service_traits::{ProviderSetupService, ServiceResult},
    secrecy::SecretString,
    serde_json::{Value, json},
    std::{path::Path, process::Command, sync::Arc},
};

const CHILD_MARKER: &str = "ANTRE_SECRECY_SCENARIO_DIR";
const SCENARIO: &str = "scenario_of_every_rpc";
/// More than a key hint shows.
const LONG_PART: usize = 10;

const SECRETS: [&str; 19] = [
    "file",
    "process",
    "env-table",
    "claude-token",
    "imported-key",
    "imported-access",
    "imported-refresh",
    "codex-access",
    "codex-refresh",
    "login-access",
    "login-refresh",
    "ui-default",
    "ui-account",
    "ui-replaced",
    "custom",
    "checked",
    "refused",
    "login-code",
    "broken-file",
];

/// The part of a fake key that must never be seen, different for each name.
fn body(name: &str) -> String {
    let seed = SECRETS.iter().position(|known| *known == name).unwrap() + 3;
    (0..36)
        .scan(seed, |state, _| {
            *state = (*state * 1_103 + 12_345) % 65_521;
            Some(char::from(b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[*state % 32]))
        })
        .collect()
}

fn secret(name: &str) -> String {
    let prefix = match name {
        // Assembled so that secret scanners do not take it for a real one.
        "claude-token" => format!("sk-ant-{}-", "oat01"),
        _ => "sk-".to_string(),
    };
    format!("{prefix}{}", body(name))
}

struct PrintEvents;

#[async_trait::async_trait]
impl SetupBroadcaster for PrintEvents {
    async fn broadcast(&self, topic: &str, payload: Value) {
        println!("EVENT {topic} {payload}");
    }
}

fn print_answer(method: &str, answer: ServiceResult) -> Value {
    match answer {
        Ok(value) => {
            println!("ANSWER {method} {value}");
            value
        },
        Err(error) => {
            println!("ANSWER {method} error {error} {error:?}");
            Value::Null
        },
    }
}

fn file_config() -> ProvidersConfig {
    let entry = |name: &str| ProviderEntry {
        api_key: Some(SecretString::from(secret(name))),
        ..ProviderEntry::default()
    };
    ProvidersConfig {
        providers: [
            ("novita".to_string(), entry("file")),
            ("anthropic".to_string(), entry("claude-token")),
        ]
        .into(),
        external_credentials: vec![ExternalCredentialSource::CodexCli],
        ..ProvidersConfig::default()
    }
}

/// A server that quotes the credential it refuses.
async fn refusing_server() -> String {
    let app = axum::Router::new().fallback(|headers: axum::http::HeaderMap| async move {
        let sent = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string();
        (
            axum::http::StatusCode::UNAUTHORIZED,
            format!("{{\"error\":\"invalid credential {sent}\"}}"),
        )
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await });
    format!("http://{address}/v1")
}

async fn read_everything(svc: &LiveProviderSetupService) {
    print_answer("available", svc.available().await);
    print_answer("accounts.choices", svc.accounts_choices().await);
    print_answer("accounts.backups", svc.accounts_backups().await);
    for provider in [
        "novita",
        "anthropic",
        "deepseek",
        "nebius",
        "groq",
        "openai-codex",
        "kimi-code",
        "local-llm",
    ] {
        let params = json!({ "provider": provider });
        print_answer("accounts.list", svc.accounts_list(params.clone()).await);
        print_answer("oauth.status", svc.oauth_status(params).await);
    }
}

async fn serve(accounts: ProviderAccounts) -> LiveProviderSetupService {
    let svc = LiveProviderSetupService::new(accounts, None);
    svc.set_broadcaster(Arc::new(PrintEvents));
    svc
}

async fn change_everything(svc: &LiveProviderSetupService) {
    let refusing = refusing_server().await;
    for params in [
        json!({ "provider": "groq", "apiKey": secret("ui-default") }),
        json!({ "provider": "nobody", "apiKey": secret("ui-default") }),
        json!({ "provider": "groq", "apiKey": secret("ui-default"), "baseUrl": "nope" }),
    ] {
        print_answer("save_key", svc.save_key(params).await);
    }
    for params in [
        json!({ "provider": "groq", "label": "Work", "apiKey": secret("ui-account") }),
        json!({ "provider": "groq", "id": "work", "apiKey": secret("ui-replaced") }),
        json!({ "provider": "groq", "id": "nobody", "apiKey": secret("ui-replaced") }),
        json!({ "provider": "novita", "id": "default", "apiKey": secret("ui-account") }),
        json!({ "provider": "openai-codex", "apiKey": secret("ui-account") }),
    ] {
        print_answer("accounts.save", svc.accounts_save(params).await);
    }
    let id = svc
        .accounts
        .store()
        .view()
        .find("groq", "work")
        .unwrap()
        .account
        .id
        .clone();
    let now = time::OffsetDateTime::now_utc();
    restore_account_limits(vec![AccountLimit {
        account_id: id,
        kind: AccountLimitKind::Auth,
        until: now + time::Duration::hours(1),
        reset_known: false,
        reported_at: now,
        message: format!("incorrect key {}", secret("ui-replaced")),
    }]);
    for params in [
        json!({ "provider": "groq", "ids": ["work", "default"] }),
        json!({ "provider": "groq", "ids": ["nobody"] }),
    ] {
        print_answer("accounts.reorder", svc.accounts_reorder(params).await);
    }
    for automatic in ["first", "rotate", "no"] {
        let params = json!({ "provider": "groq", "automatic": automatic });
        print_answer("accounts.automatic", svc.accounts_automatic(params).await);
    }
    for params in [
        json!({ "provider": "custom-x", "apiKey": secret("refused"), "baseUrl": refusing }),
        json!({ "provider": "anthropic", "apiKey": secret("claude-token") }),
        json!({ "provider": "nobody", "apiKey": secret("checked") }),
        json!({ "provider": "groq", "apiKey": secret("checked"), "baseUrl": "nope" }),
    ] {
        print_answer("validate_key", svc.validate_key(params).await);
    }
    for params in [
        json!({ "apiKey": secret("custom"), "baseUrl": refusing, "model": "m" }),
        json!({ "apiKey": secret("custom"), "baseUrl": "nope" }),
    ] {
        print_answer("add_custom", svc.add_custom(params).await);
    }
    let model = json!({ "provider": "groq", "model": "m" });
    print_answer("save_model", svc.save_model(model).await);
    let models = json!({ "provider": "groq", "models": ["m", "n"] });
    print_answer("save_models", svc.save_models(models).await);

    for source in ["codex-cli", "other"] {
        let params = json!({ "source": source });
        print_answer("import_external", svc.import_external(params).await);
    }
    let start = json!({ "provider": "openai-codex", "newAccount": true, "label": "New" });
    print_answer("oauth.start", svc.oauth_start(start).await);
    for params in [
        json!({ "code": secret("login-code"), "state": "unknown" }),
        json!({ "callback": format!("http://localhost/?code={}", secret("login-code")) }),
        json!({ "code": secret("login-code") }),
    ] {
        print_answer("oauth.complete", svc.oauth_complete(params).await);
    }
    read_everything(svc).await;

    for id in ["work", "nobody"] {
        let params = json!({ "provider": "groq", "id": id });
        print_answer("accounts.remove", svc.accounts_remove(params).await);
    }
    let params = json!({ "provider": "novita", "id": "default" });
    print_answer("accounts.remove", svc.accounts_remove(params).await);
    for provider in ["groq", "novita", "nobody"] {
        let params = json!({ "provider": provider });
        print_answer("remove_key", svc.remove_key(params).await);
    }
    print_answer(
        "accounts.delete_backups",
        svc.accounts_delete_backups().await,
    );
}

fn tokens(access: &str, refresh: &str) -> Value {
    json!({
        "access_token": secret(access),
        "refresh_token": secret(refresh),
        "expires_at": null,
    })
}

#[tokio::test]
async fn scenario_of_every_rpc() {
    // Run by the test below, in a process of its own.
    let Some(dir) = std::env::var_os(CHILD_MARKER) else {
        return;
    };
    let dir = Path::new(&dir);
    antre_config::set_config_dir(dir.to_path_buf());
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(std::io::stderr)
        .init();

    let codex = dir.join(".codex");
    std::fs::create_dir(&codex).unwrap();
    let codex_login = json!({ "tokens": {
        "access_token": secret("codex-access"), "refresh_token": secret("codex-refresh"),
    }});
    std::fs::write(codex.join("auth.json"), codex_login.to_string()).unwrap();
    let keys = json!({ "groq": { "apiKey": secret("imported-key") } });
    std::fs::write(dir.join("provider_keys.json"), keys.to_string()).unwrap();
    let logins = json!({ "kimi-code": tokens("imported-access", "imported-refresh") });
    std::fs::write(dir.join("oauth_tokens.json"), logins.to_string()).unwrap();

    let pool = pool().await;
    let vault = locked_vault(&pool).await;
    let env_key = secret("env-table");
    let from = || sources(file_config(), &[("NEBIUS_API_KEY", &env_key)]);
    let accounts = start(&pool, dir, Some(Arc::clone(&vault)), true, from()).await;
    let svc = serve(accounts.clone()).await;
    assert!(accounts.pending_import().is_some());
    read_everything(&svc).await;
    let params = json!({ "provider": "groq", "apiKey": secret("ui-default") });
    print_answer("save_key while locked", svc.save_key(params).await);

    vault.unseal(VAULT_PASSWORD).await.unwrap();
    accounts.vault_unsealed(true, from()).await;
    assert!(accounts.pending_import().is_none());
    let login: OAuthTokens =
        serde_json::from_value(tokens("login-access", "login-refresh")).unwrap();
    accounts
        .store()
        .record_login("openai-codex", LoginRecord::default(), &login)
        .await
        .unwrap();
    for provider in [
        "novita",
        "deepseek",
        "nebius",
        "groq",
        "kimi-code",
        "openai-codex",
    ] {
        let usable = accounts.store().view().automatic(provider).len();
        assert!(usable > 0, "{provider} is part of the scenario");
    }
    read_everything(&svc).await;
    change_everything(&svc).await;

    let broken = dir.join("broken");
    std::fs::create_dir(&broken).unwrap();
    let half = format!("{{\"groq\":{{\"apiKey\":\"{}\"", secret("broken-file"));
    std::fs::write(broken.join("provider_keys.json"), half).unwrap();
    let wrong_type = format!("{{\"groq\":[\"{}\"]}}", secret("broken-file"));
    std::fs::write(broken.join("oauth_tokens.json"), wrong_type).unwrap();
    let accounts = start(
        &crate::test_support::pool().await,
        &broken,
        None,
        false,
        from(),
    )
    .await;
    assert!(accounts.pending_import().is_some());
    read_everything(&serve(accounts).await).await;
    println!("SCENARIO DONE");
}

#[test]
fn no_rpc_answer_event_or_log_holds_a_secret() {
    let dir = tempfile::tempdir().unwrap();
    let output = Command::new(std::env::current_exe().unwrap())
        .args([SCENARIO, "--nocapture", "--test-threads=1"])
        .env(CHILD_MARKER, dir.path())
        .env("HOME", dir.path())
        .env("DEEPSEEK_API_KEY", secret("process"))
        .output()
        .unwrap();
    let mut seen = String::from_utf8_lossy(&output.stdout).into_owned();
    seen.push_str(&String::from_utf8_lossy(&output.stderr));
    let leaks: Vec<String> = SECRETS
        .iter()
        .filter_map(|name| {
            let body = body(name);
            let part = (0..=body.len() - LONG_PART)
                .map(|from| &body[from..from + LONG_PART])
                .find(|part| seen.contains(part))?;
            let line = seen.lines().find(|line| line.contains(part))?;
            Some(format!("{name}: {line}"))
        })
        .collect();
    assert!(leaks.is_empty(), "{leaks:#?}");

    let tail: Vec<&str> = seen.lines().rev().take(20).collect();
    assert!(output.status.success(), "{tail:#?}");
    assert!(seen.contains("SCENARIO DONE"), "{tail:#?}");
    for expected in [
        "provider registry rebuilt",
        "EVENT providers.accounts.changed",
        "EVENT providers.validate.progress",
        "ANSWER validate_key {\"valid\":false,\"error\":\"Failed to discover models",
        "ANSWER oauth.start {",
        "incorrect key [REDACTED]",
    ] {
        assert!(seen.contains(expected), "{expected}");
    }
}
