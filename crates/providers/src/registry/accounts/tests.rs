use {super::*, antre_config::schema::ProviderEntry, secrecy::SecretString};

fn account(id: &str, key: Option<&str>) -> ProviderAccount {
    ProviderAccount {
        id: id.into(),
        label: Some(format!("Label {id}")),
        api_key: key.map(|k| SecretString::from(k.to_string())),
        ..Default::default()
    }
}

fn ids(accounts: &[ProviderAccount]) -> Vec<&str> {
    accounts.iter().map(|a| a.id.as_str()).collect()
}

#[test]
fn effective_accounts_skip_accounts_without_credentials() {
    let entry = ProviderEntry {
        accounts: vec![
            account("a", Some("sk-a")),
            account("b", None),
            account("", Some("x")),
        ],
        ..Default::default()
    };
    assert_eq!(ids(&effective_accounts(&entry)), vec!["a"]);
    assert!(effective_accounts(&ProviderEntry::default()).is_empty());
}

#[test]
fn own_key_becomes_the_primary_account_unless_repeated() {
    let mut entry = ProviderEntry {
        api_key: Some(SecretString::from("sk-toml".to_string())),
        accounts: vec![account("a", Some("sk-a")), account("b", Some("sk-b"))],
        ..Default::default()
    };
    assert_eq!(ids(&effective_accounts(&entry)), vec![
        PRIMARY_ACCOUNT_ID,
        "a",
        "b"
    ]);
    entry.api_key = Some(SecretString::from(" sk-b ".to_string()));
    assert_eq!(ids(&effective_accounts(&entry)), vec!["a", "b"]);
}

#[test]
fn account_config_keeps_only_the_provider_with_the_account_credential() {
    let mut config = ProvidersConfig {
        allow_claude_subscription_tokens: true,
        ..Default::default()
    };
    let entry = ProviderEntry {
        api_key: Some(SecretString::from("sk-main".to_string())),
        base_url: Some("https://main.example".into()),
        accounts: vec![account("a", Some("sk-a"))],
        ..Default::default()
    };
    config.providers.insert("openai".into(), entry.clone());
    config
        .providers
        .insert("anthropic".into(), ProviderEntry::default());

    let mut with_url = account("a", Some("sk-a"));
    with_url.base_url = Some("https://a.example".into());
    let overlay = account_config(&config, "openai", &entry, &with_url);
    assert_eq!(overlay.offered, vec!["openai".to_string()]);
    assert!(overlay.allow_claude_subscription_tokens);
    assert_eq!(overlay.providers.len(), 1);
    let only = &overlay.providers["openai"];
    assert_eq!(
        only.api_key.as_ref().map(|k| k.expose_secret().to_string()),
        Some("sk-a".into())
    );
    assert_eq!(only.base_url.as_deref(), Some("https://a.example"));
    assert!(only.accounts.is_empty());

    let overlay = account_config(&config, "openai", &entry, &account("a", Some("sk-a")));
    assert_eq!(
        overlay.providers["openai"].base_url.as_deref(),
        Some("https://main.example")
    );
}

fn deepseek_config(entry: ProviderEntry) -> ProvidersConfig {
    let mut config = ProvidersConfig {
        offered: vec!["deepseek".into()],
        ..Default::default()
    };
    config.providers.insert("deepseek".into(), ProviderEntry {
        models: vec!["deepseek-chat".into()],
        fetch_models: false,
        base_url: Some("http://127.0.0.1:9".into()),
        ..entry
    });
    config
}

#[test]
fn accounts_alone_register_the_provider_models() {
    let config = deepseek_config(ProviderEntry {
        accounts: vec![account("a", Some("sk-a")), account("b", Some("sk-b"))],
        ..Default::default()
    });
    let registry = ProviderRegistry::from_config_with_static_catalogs(
        &config,
        &HashMap::new(),
        HashMap::new(),
    );
    let provider = registry.get("deepseek::deepseek-chat");
    assert!(provider.is_some(), "accounts must configure the provider");
    assert_eq!(
        provider.map(|p| p.id().to_string()),
        Some("deepseek::deepseek-chat".into())
    );
}

#[test]
fn disabled_provider_accounts_are_ignored() {
    let mut config = deepseek_config(ProviderEntry {
        accounts: vec![account("a", Some("sk-a"))],
        ..Default::default()
    });
    if let Some(entry) = config.providers.get_mut("deepseek") {
        entry.enabled = false;
    }
    let registry = ProviderRegistry::from_config_with_static_catalogs(
        &config,
        &HashMap::new(),
        HashMap::new(),
    );
    assert!(registry.get("deepseek::deepseek-chat").is_none());
}

fn oauth_account(id: &str) -> ProviderAccount {
    ProviderAccount {
        id: id.into(),
        oauth: true,
        ..Default::default()
    }
}

#[test]
fn oauth_logins_are_accounts_next_to_a_key() {
    let entry = ProviderEntry {
        api_key: Some(SecretString::from("sk-kimi".to_string())),
        accounts: vec![oauth_account("default"), oauth_account("work")],
        ..Default::default()
    };
    assert_eq!(ids(&effective_accounts(&entry)), vec![
        PRIMARY_ACCOUNT_ID,
        "default",
        "work"
    ]);
    let oauth_only = ProviderEntry {
        accounts: vec![oauth_account("default"), oauth_account("work")],
        ..Default::default()
    };
    assert_eq!(ids(&effective_accounts(&oauth_only)), vec![
        "default", "work"
    ]);
}

#[test]
fn an_oauth_account_copy_names_its_login_and_drops_keys() {
    let entry = ProviderEntry {
        api_key: Some(SecretString::from("sk-kimi".to_string())),
        accounts: vec![oauth_account("work")],
        ..Default::default()
    };
    let mut config = ProvidersConfig::default();
    config.providers.insert("kimi-code".into(), entry.clone());

    let overlay = account_config(&config, "kimi-code", &entry, &oauth_account("work"));
    let only = &overlay.providers["kimi-code"];
    assert_eq!(only.oauth_account.as_deref(), Some("work"));
    assert!(only.api_key.is_none() && only.setup_token.is_none());

    let key_account = account("k", Some("sk-k"));
    let overlay = account_config(&config, "kimi-code", &entry, &key_account);
    assert!(overlay.providers["kimi-code"].oauth_account.is_none());
}

#[test]
fn an_account_never_borrows_a_credential_from_the_environment() {
    let work = ProviderAccount {
        id: "work".into(),
        setup_token: Some(SecretString::from("sk-ant-oat01-work".to_string())),
        ..Default::default()
    };
    let entry = ProviderEntry {
        accounts: vec![work.clone()],
        ..Default::default()
    };
    let env = HashMap::from([("ANTHROPIC_API_KEY".to_string(), "sk-env".to_string())]);
    let auth = |allowed: bool| {
        let config = ProvidersConfig {
            allow_claude_subscription_tokens: allowed,
            ..Default::default()
        };
        let overlay = account_config(&config, "anthropic", &entry, &work);
        crate::config_helpers::resolve_anthropic_auth(&overlay, &env)
    };
    assert!(auth(true).is_some_and(|auth| auth.is_subscription_token()));
    assert!(auth(false).is_none());
}

#[test]
fn the_next_account_asks_for_models_with_its_own_credential() {
    let resolved = |id: &str, key: &str| ProviderAccount {
        uid: Some(format!("acc_{id}")),
        ..account(id, Some(key))
    };
    let mut locked = resolved("locked", "sk-locked");
    locked.unavailable = Some(AccountUnavailable::Locked);
    let mut config = deepseek_config(ProviderEntry {
        accounts: vec![locked, resolved("a", "sk-a"), resolved("b", "sk-b")],
        ..Default::default()
    });
    config.accounts_resolved = true;
    let env = HashMap::from([("DEEPSEEK_API_KEY".to_string(), "sk-env".to_string())]);
    let entry = &config.providers["deepseek"];
    let keys: Vec<String> = discovery_accounts(&config, entry)
        .iter()
        .map(|account| {
            // What a discovery started from the account's copy would send.
            let copy = lead_config(&account_config(&config, "deepseek", entry, account));
            crate::config_helpers::resolve_api_key(&copy, "deepseek", "DEEPSEEK_API_KEY", &env)
                .map(|key| key.expose_secret().to_string())
                .unwrap_or_default()
        })
        .collect();
    assert_eq!(keys, ["sk-a", "sk-b"]);
}

#[test]
fn each_retry_starts_with_the_next_account_and_keeps_the_others() {
    let mut config = deepseek_config(ProviderEntry {
        accounts: vec![account("a", Some("sk-a")), account("b", Some("sk-b"))],
        automatic: Some(AutomaticAccount::First),
        ..Default::default()
    });
    for resolved in [false, true] {
        config.accounts_resolved = resolved;
        for (round, order) in [(0, ["a", "b"]), (1, ["b", "a"]), (2, ["a", "b"])] {
            let turned = discovery_round(&config, &config.providers["deepseek"], round);
            let mut retry = config.clone();
            retry.providers.insert("deepseek".into(), turned);
            let asked: Vec<String> = discovery_accounts(&retry, &retry.providers["deepseek"])
                .into_iter()
                .map(|account| account.id)
                .collect();
            assert_eq!(asked, order, "resolved: {resolved}, round {round}");
            let lead = lead_config(&retry);
            assert_eq!(
                lead.providers["deepseek"]
                    .api_key
                    .as_ref()
                    .map(|key| key.expose_secret().to_string()),
                Some(format!("sk-{}", order[0]))
            );
        }
    }
}
