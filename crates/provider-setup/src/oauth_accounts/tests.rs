use {
    super::*,
    antre_oauth::OAuthTokens,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    secrecy::{ExposeSecret, SecretString},
};

struct Stores {
    _dir: tempfile::TempDir,
    keys: KeyStore,
    tokens: TokenStore,
}

fn stores() -> Stores {
    let dir = tempfile::tempdir().unwrap();
    let keys = KeyStore::with_path(dir.path().join("provider_keys.json"));
    let tokens = TokenStore::with_path(dir.path().join("oauth_tokens.json"));
    Stores {
        _dir: dir,
        keys,
        tokens,
    }
}

fn jwt_with_email(email: &str) -> String {
    let claims = serde_json::json!({ "email": email }).to_string();
    format!("e30.{}.sig", URL_SAFE_NO_PAD.encode(claims))
}

fn tokens(access: &str) -> OAuthTokens {
    OAuthTokens {
        access_token: SecretString::from(access.to_string()),
        refresh_token: None,
        id_token: None,
        account_id: None,
        expires_at: None,
    }
}

fn ids(accounts: &[StoredAccount]) -> Vec<&str> {
    accounts.iter().map(|a| a.id.as_str()).collect()
}

#[test]
fn a_legacy_login_is_listed_as_default_without_being_written() {
    let s = stores();
    assert!(listed_accounts(&s.keys, &s.tokens, "openai-codex").is_empty());
    s.tokens
        .save("openai-codex", &tokens(&jwt_with_email("ada@example.com")))
        .unwrap();

    let listed = listed_accounts(&s.keys, &s.tokens, "openai-codex");
    assert_eq!(ids(&listed), vec!["default"]);
    assert!(listed[0].oauth);
    assert_eq!(listed[0].login.as_deref(), Some("ada@example.com"));
    assert!(s.keys.accounts("openai-codex").is_empty());
}

#[test]
fn a_second_login_keeps_the_default_one_first() {
    let s = stores();
    s.tokens.save("openai-codex", &tokens("legacy")).unwrap();
    let id = new_login_id(&s.keys, &s.tokens, "openai-codex", Some("Work"), &[]);
    assert_eq!(id, "work");
    s.tokens
        .save(
            &TokenKey::new("openai-codex", Some(&id)).storage_key(),
            &tokens("w"),
        )
        .unwrap();

    let saved = s
        .keys
        .record_oauth_login("openai-codex", &s.tokens, OAuthLogin {
            id: id.clone(),
            label: Some("Work".into()),
            login: Some("bob@example.com".into()),
        })
        .unwrap();
    assert!(saved.oauth);
    assert_eq!(saved.label.as_deref(), Some("Work"));

    let listed = s.keys.accounts("openai-codex");
    assert_eq!(ids(&listed), vec!["default", "work"]);
    assert!(listed.iter().all(|a| a.oauth && a.api_key.is_none()));
    // A login written as an account stays a plain account in the file.
    assert!(
        s.keys
            .load_config("openai-codex")
            .unwrap()
            .api_key
            .is_none()
    );
}

#[test]
fn new_login_ids_avoid_default_taken_and_in_progress_ids() {
    let s = stores();
    s.tokens
        .save(
            &TokenKey::new("kimi-code", Some("work")).storage_key(),
            &tokens("w"),
        )
        .unwrap();
    assert_eq!(
        new_login_id(&s.keys, &s.tokens, "kimi-code", Some("Default"), &[]),
        "default-2"
    );
    assert_eq!(
        new_login_id(&s.keys, &s.tokens, "kimi-code", Some("Work"), &[
            "work-2".into()
        ]),
        "work-3"
    );
    assert_eq!(
        new_login_id(&s.keys, &s.tokens, "kimi-code", None, &[]),
        "account"
    );
}

#[test]
fn a_login_never_turns_a_key_account_into_oauth() {
    let s = stores();
    // Kimi Code: a legacy API key is the `default` account.
    s.keys.save("kimi-code", "sk-legacy").unwrap();
    s.tokens.save("kimi-code", &tokens("legacy-oauth")).unwrap();

    let error = s
        .keys
        .record_oauth_login("kimi-code", &s.tokens, OAuthLogin {
            id: "default".into(),
            ..Default::default()
        })
        .unwrap_err();
    assert!(error.to_string().contains("API key"), "{error}");

    s.keys
        .record_oauth_login("kimi-code", &s.tokens, OAuthLogin {
            id: "perso".into(),
            ..Default::default()
        })
        .unwrap();
    let listed = s.keys.accounts("kimi-code");
    assert_eq!(ids(&listed), vec!["default", "perso"]);
    assert!(!listed[0].oauth && listed[1].oauth);
    assert_eq!(
        s.keys.load_config("kimi-code").unwrap().api_key.as_deref(),
        Some("sk-legacy")
    );
}

#[test]
fn listing_the_default_login_happens_once_and_only_with_tokens() {
    let s = stores();
    s.keys
        .list_default_login("github-copilot", &s.tokens)
        .unwrap();
    assert!(s.keys.accounts("github-copilot").is_empty());

    s.tokens.save("github-copilot", &tokens("gho")).unwrap();
    s.keys
        .list_default_login("github-copilot", &s.tokens)
        .unwrap();
    s.keys
        .list_default_login("github-copilot", &s.tokens)
        .unwrap();
    assert_eq!(ids(&s.keys.accounts("github-copilot")), vec!["default"]);

    s.keys.clear_accounts("github-copilot").unwrap();
    assert!(s.keys.accounts("github-copilot").is_empty());
}

#[test]
fn deleting_a_copilot_login_drops_its_cached_api_token_only() {
    let s = stores();
    for key in [
        "github-copilot",
        "github-copilot-api",
        "github-copilot#work",
        "github-copilot-api#work",
    ] {
        s.tokens.save(key, &tokens(key)).unwrap();
    }
    delete_login_tokens(&s.tokens, "github-copilot", "work");
    let mut left = s.tokens.list();
    left.sort();
    assert_eq!(left, vec!["github-copilot", "github-copilot-api"]);
    assert_eq!(
        s.tokens
            .load("github-copilot")
            .unwrap()
            .access_token
            .expose_secret(),
        "github-copilot"
    );
}
