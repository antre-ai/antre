//! Calls on the accounts of a resolved config, through the real registration
//! and HTTP code: which account answers, and which never does.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{collections::HashMap, sync::Arc};

use {
    antre_agents::{
        model::{AccountRef, ChatMessage, LlmProvider},
        provider_accounts::account_limits_of,
        provider_error::{ProviderError, ProviderFailure},
    },
    antre_config::schema::{
        AccountUnavailable, AutomaticAccount, FailoverConfig, ModelChoice, ProviderAccount,
        ProviderAlias, ProviderEntry, ProvidersConfig, RemovedProviderAccount,
    },
    antre_providers::ProviderRegistry,
    secrecy::SecretString,
};

/// An account whose id, key and label all follow from `name`. Limits are
/// process-wide by id, so each test uses names of its own.
fn account(name: &str) -> ProviderAccount {
    ProviderAccount {
        id: name.into(),
        uid: Some(format!("acc_{name}")),
        label: Some(format!("The {name}")),
        api_key: Some(SecretString::from(format!("sk-{name}"))),
        ..Default::default()
    }
}

fn standby(name: &str) -> ProviderAccount {
    ProviderAccount {
        standby: true,
        ..account(name)
    }
}

fn unavailable(name: &str, why: AccountUnavailable) -> ProviderAccount {
    ProviderAccount {
        api_key: None,
        unavailable: Some(why),
        ..account(name)
    }
}

fn reference(name: &str) -> AccountRef {
    AccountRef {
        id: format!("acc_{name}"),
        slug: name.into(),
        label: format!("The {name}"),
    }
}

fn entry(base_url: &str, accounts: Vec<ProviderAccount>) -> ProviderEntry {
    ProviderEntry {
        base_url: Some(base_url.into()),
        models: vec!["model-a".into(), "model-b".into()],
        fetch_models: false,
        accounts,
        ..Default::default()
    }
}

fn config(providers: Vec<(&str, ProviderEntry)>) -> ProvidersConfig {
    ProvidersConfig {
        offered: providers
            .iter()
            .map(|(name, _)| (*name).to_string())
            .collect(),
        providers: providers
            .into_iter()
            .map(|(name, entry)| (name.to_string(), entry))
            .collect(),
        accounts_resolved: true,
        ..Default::default()
    }
}

fn registry_with_env(config: &ProvidersConfig, env: &[(&str, &str)]) -> ProviderRegistry {
    let env: HashMap<String, String> = env
        .iter()
        .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
        .collect();
    ProviderRegistry::from_config_with_static_catalogs(config, &env, HashMap::new())
}

fn registry(config: &ProvidersConfig) -> ProviderRegistry {
    registry_with_env(config, &[])
}

/// A server where the key of each name answers, or is rate limited.
async fn server(answers: &[&str], limited: &[&str]) -> mockito::ServerGuard {
    let mut server = mockito::Server::new_async().await;
    for name in answers {
        server
            .mock("POST", "/chat/completions")
            .match_header("authorization", format!("Bearer sk-{name}").as_str())
            .with_header("content-type", "application/json")
            .with_body(
                serde_json::json!({
                    "choices": [{
                        "index": 0,
                        "message": { "role": "assistant", "content": name },
                        "finish_reason": "stop"
                    }],
                    "usage": { "prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2 }
                })
                .to_string(),
            )
            .create_async()
            .await;
    }
    for name in limited {
        server
            .mock("POST", "/chat/completions")
            .match_header("authorization", format!("Bearer sk-{name}").as_str())
            .with_status(429)
            .with_header("retry-after", "120")
            .with_body(r#"{"error":{"message":"rate limited","type":"rate_limit_error"}}"#)
            .create_async()
            .await;
    }
    server
}

async fn answer(provider: &Arc<dyn LlmProvider>) -> anyhow::Result<String> {
    let reply = provider.complete(&[ChatMessage::user("hi")], &[]).await?;
    Ok(reply.text.unwrap_or_default())
}

async fn failure(provider: &Arc<dyn LlmProvider>) -> ProviderFailure {
    let error = answer(provider).await.unwrap_err();
    ProviderFailure::find(&error)
        .unwrap_or_else(|| panic!("untyped: {error}"))
        .clone()
}

#[tokio::test]
async fn a_pinned_account_is_never_replaced() {
    let server = server(&["pin-a"], &["pin-b"]).await;
    let config = config(vec![(
        "deepseek",
        entry(&server.url(), vec![account("pin-a"), account("pin-b")]),
    )]);
    let registry = registry(&config);
    let model = "deepseek::model-a";
    assert_eq!(
        answer(&registry.get(model).unwrap()).await.unwrap(),
        "pin-a"
    );

    for named in ["pin-b", "acc_pin-b"] {
        let pinned = registry.get_with_account(model, Some(named)).unwrap();
        assert_eq!(pinned.account(), Some(reference("pin-b")));
        let refused = failure(&pinned).await;
        assert!(refused.error.is_temporary_limit(), "{refused:?}");
        assert_eq!(refused.account, Some(reference("pin-b")));
        assert!(!refused.message.contains("sk-pin-b"), "{refused:?}");
    }
    // The other account and Automatic are not touched by that limit.
    assert!(account_limits_of("acc_pin-a").is_empty());
    assert_eq!(
        answer(&registry.get(model).unwrap()).await.unwrap(),
        "pin-a"
    );
}

#[tokio::test]
async fn failover_leaves_a_limited_pinned_account_for_another_provider() {
    let server = server(&["fo-a", "fo-other"], &["fo-b"]).await;
    let config = config(vec![
        (
            "deepseek",
            entry(&server.url(), vec![account("fo-a"), account("fo-b")]),
        ),
        ("zai", entry(&server.url(), vec![account("fo-other")])),
    ]);
    let registry = registry(&config);
    let model = "deepseek::model-a";
    let primary = registry.get_with_account(model, Some("fo-b")).unwrap();
    let listed = FailoverConfig {
        fallback_models: vec!["deepseek::model-b".into(), "zai::model-a".into()],
        ..FailoverConfig::default()
    };
    for failover in [FailoverConfig::default(), listed] {
        let chain = registry.failover_chain(Arc::clone(&primary), model, Some("fo-b"), &failover);
        assert_eq!(answer(&chain).await.unwrap(), "fo-other");
    }

    // An entry that names its account goes there.
    let named = FailoverConfig {
        fallback_models: vec![ModelChoice {
            model: "deepseek::model-b".into(),
            account: Some("fo-a".into()),
        }],
        ..FailoverConfig::default()
    };
    let chain = registry.failover_chain(Arc::clone(&primary), model, Some("fo-b"), &named);
    assert_eq!(answer(&chain).await.unwrap(), "fo-a");

    let off = FailoverConfig {
        enabled: false,
        ..FailoverConfig::default()
    };
    let alone = registry.failover_chain(primary, model, Some("fo-b"), &off);
    assert_eq!(failure(&alone).await.account, Some(reference("fo-b")));
}

#[tokio::test]
async fn a_standby_account_serves_only_without_a_usable_regular_one() {
    let server = server(&["sb-standby", "sb2-standby"], &["sb-main"]).await;
    let model = "deepseek::model-a";
    let limited = registry(&config(vec![(
        "deepseek",
        entry(&server.url(), vec![
            standby("sb-standby"),
            account("sb-main"),
        ]),
    )]));
    let refused = failure(&limited.get(model).unwrap()).await;
    assert_eq!(refused.account, Some(reference("sb-main")));
    // It can still be chosen.
    let pinned = limited.get_with_account(model, Some("sb-standby")).unwrap();
    assert_eq!(answer(&pinned).await.unwrap(), "sb-standby");

    let without_regular = registry(&config(vec![(
        "deepseek",
        entry(&server.url(), vec![
            unavailable("sb2-main", AccountUnavailable::Disabled),
            standby("sb2-standby"),
        ]),
    )]));
    let provider = without_regular.get(model).unwrap();
    assert_eq!(answer(&provider).await.unwrap(), "sb2-standby");
}

#[tokio::test]
async fn automatic_first_does_not_rotate() {
    let server = server(&["first-b"], &["first-a"]).await;
    let mut deepseek = entry(&server.url(), vec![account("first-a"), account("first-b")]);
    deepseek.automatic = Some(AutomaticAccount::First);
    let registry = registry(&config(vec![("deepseek", deepseek)]));
    let model = "deepseek::model-a";
    let automatic = registry.get(model).unwrap();
    assert_eq!(automatic.account(), Some(reference("first-a")));
    assert_eq!(
        failure(&automatic).await.account,
        Some(reference("first-a"))
    );
    let second = registry.get_with_account(model, Some("first-b")).unwrap();
    assert_eq!(answer(&second).await.unwrap(), "first-b");
}

#[tokio::test]
async fn an_account_never_falls_back_to_the_environment() {
    let server = server(&["env"], &[]).await;
    let env = [
        ("DEEPSEEK_API_KEY", "sk-env"),
        ("ANTHROPIC_API_KEY", "sk-env"),
        ("ANTHROPIC_OAUTH_TOKEN", "sk-ant-oat01-env"),
        ("GEMINI_API_KEY", "sk-env"),
        ("GOOGLE_API_KEY", "sk-env"),
    ];
    let ignored = ProviderAccount {
        setup_token: Some(SecretString::from("sk-ant-oat01-ignored".to_string())),
        ..unavailable("env-ignored", AccountUnavailable::Ignored)
    };
    let registry = registry_with_env(
        &config(vec![
            (
                "deepseek",
                entry(&server.url(), vec![unavailable(
                    "env-gone",
                    AccountUnavailable::Missing,
                )]),
            ),
            ("anthropic", entry(&server.url(), vec![ignored])),
            ("gemini", entry(&server.url(), Vec::new())),
        ]),
        &env,
    );
    assert!(
        registry.list_models().is_empty(),
        "{:?}",
        registry.list_models()
    );

    for (model, name) in [
        ("deepseek::model-a", "env-gone"),
        ("anthropic::model-a", "env-ignored"),
    ] {
        let automatic = failure(&registry.get(model).unwrap()).await;
        assert_eq!(
            (automatic.error, automatic.account),
            (ProviderError::Auth, None)
        );
        let pinned = registry.get_with_account(model, Some(name)).unwrap();
        let refused = failure(&pinned).await;
        assert_eq!(refused.error, ProviderError::Auth);
        assert_eq!(refused.account, Some(reference(name)));
        assert!(refused.message.contains(&format!("The {name}")));
    }
}

#[tokio::test]
async fn an_account_without_credential_sends_no_key() {
    let mut server = mockito::Server::new_async().await;
    let served = server
        .mock("POST", "/chat/completions")
        .match_header("authorization", mockito::Matcher::Missing)
        .with_header("content-type", "application/json")
        .with_body(r#"{"choices":[{"message":{"role":"assistant","content":"open"}}]}"#)
        .create_async()
        .await;
    let keyless = ProviderAccount {
        api_key: None,
        base_url: Some(server.url()),
        ..account("keyless")
    };
    let registry = registry_with_env(
        &config(vec![(
            "deepseek",
            entry("http://127.0.0.1:1", vec![keyless]),
        )]),
        &[("DEEPSEEK_API_KEY", "sk-env")],
    );
    let provider = registry.get("deepseek::model-a").unwrap();
    assert_eq!(answer(&provider).await.unwrap(), "open");
    served.assert_async().await;
}

#[tokio::test]
async fn an_old_provider_id_opens_on_its_account_and_renamed_models() {
    let server = server(&["al-a", "al-b", "al-live"], &[]).await;
    let mut config = config(vec![
        (
            "deepseek",
            entry(&server.url(), vec![account("al-a"), account("al-b")]),
        ),
        (
            "custom-live",
            entry(&server.url(), vec![account("al-live")]),
        ),
    ]);
    let alias = ProviderAlias {
        provider: "deepseek".into(),
        account: Some("acc_al-b".into()),
        models: HashMap::from([("old-name".to_string(), "model-b".to_string())]),
    };
    config.aliases = HashMap::from([
        ("custom-old".to_string(), alias.clone()),
        ("custom-live".to_string(), alias),
    ]);
    let registry = registry(&config);

    let resolved = registry.resolve_choice("custom-old::old-name", None);
    assert_eq!(resolved.model_id, "deepseek::model-b");
    assert_eq!(resolved.account, Some(reference("al-b")));
    assert_eq!(resolved.removed_label, None);

    for (model, account, expected) in [
        ("custom-old::old-name", None, "al-b"),
        ("custom-old::model-a", None, "al-b"),
        ("custom-old::model-a", Some("al-a"), "al-a"),
        ("custom-live::model-a", None, "al-live"),
    ] {
        let provider = registry.get_with_account(model, account).unwrap();
        assert_eq!(answer(&provider).await.unwrap(), expected, "{model}");
    }
}

#[test]
fn a_saved_choice_tells_which_account_is_gone() {
    let mut config = config(vec![
        (
            "deepseek",
            entry("http://127.0.0.1:1", vec![account("rm-a")]),
        ),
        ("zai", entry("http://127.0.0.1:1", vec![account("rm-z")])),
    ]);
    let removed = |provider: &str| RemovedProviderAccount {
        provider: provider.into(),
        label: format!("Old {provider}"),
    };
    config.removed_accounts = HashMap::from([
        ("acc_old-deepseek".to_string(), removed("deepseek")),
        ("acc_old-zai".to_string(), removed("zai")),
    ]);
    let registry = registry(&config);
    let label = |account: &str| {
        let resolved = registry.resolve_choice("deepseek::model-a", Some(account));
        assert_eq!(resolved.account, None);
        resolved.removed_label
    };
    assert_eq!(label("acc_old-deepseek").as_deref(), Some("Old deepseek"));
    assert_eq!(label("acc_unknown").as_deref(), Some("acc_unknown"));
    assert_eq!(label("acc_old-zai"), None);
    assert_eq!(label("acc_rm-z"), None);
    assert!(
        registry
            .get_with_account("deepseek::model-a", Some("acc_old-deepseek"))
            .is_some()
    );
}

#[test]
fn accounts_are_listed_even_when_none_can_be_called() {
    let registry = registry(&config(vec![(
        "deepseek",
        entry("http://127.0.0.1:1", vec![
            unavailable("ls-off", AccountUnavailable::Disabled),
            unavailable("ls-locked", AccountUnavailable::Locked),
        ]),
    )]));
    assert!(registry.list_models().is_empty());
    assert_eq!(registry.accounts_of("deepseek"), [
        reference("ls-off"),
        reference("ls-locked")
    ]);
    assert_eq!(
        registry.account_by_id("acc_ls-locked"),
        Some(("deepseek".to_string(), reference("ls-locked")))
    );
    assert!(registry.accounts_of("zai").is_empty());
    assert!(registry.account_by_id("acc_nobody").is_none());
}

#[tokio::test]
async fn default_and_primary_are_ordinary_names() {
    let server = server(&["primary"], &["default"]).await;
    let mut deepseek = entry(&server.url(), vec![account("default"), account("primary")]);
    // Not the credential of any account: nothing may use it.
    deepseek.api_key = Some(SecretString::from("sk-own".to_string()));
    let registry = registry(&config(vec![("deepseek", deepseek)]));
    assert_eq!(registry.accounts_of("deepseek"), [
        reference("default"),
        reference("primary")
    ]);
    let model = "deepseek::model-a";
    let provider = registry.get(model).unwrap();
    assert_eq!(answer(&provider).await.unwrap(), "primary");
    assert_eq!(account_limits_of("acc_default").len(), 1);
    assert!(account_limits_of("acc_primary").is_empty());
    let pinned = registry.get_with_account(model, Some("default")).unwrap();
    assert_eq!(failure(&pinned).await.account, Some(reference("default")));
    let pinned = registry.get_with_account(model, Some("primary")).unwrap();
    assert_eq!(answer(&pinned).await.unwrap(), "primary");
}

/// A server that lists a model to the keys of `lists`, and answers the others
/// with the given status. Each key must be used exactly once.
async fn listing_server(answers: &[(&str, usize)]) -> (mockito::ServerGuard, Vec<mockito::Mock>) {
    let mut server = mockito::Server::new_async().await;
    let mut mocks = Vec::new();
    for (name, status) in answers {
        let mock = server
            .mock("GET", "/models")
            .match_header("authorization", format!("Bearer sk-{name}").as_str())
            .with_status(*status)
            .with_body(if *status == 200 {
                serde_json::json!({ "data": [{ "id": "listed", "object": "model", "created": 1 }] })
                    .to_string()
            } else {
                format!(r#"{{"error":{{"message":"sk-{name} is wrong"}}}}"#)
            })
            .expect(1)
            .create_async()
            .await;
        mocks.push(mock);
    }
    (server, mocks)
}

fn listing_config(url: &str, accounts: Vec<ProviderAccount>) -> ProvidersConfig {
    config(vec![("custom-box", ProviderEntry {
        models: Vec::new(),
        fetch_models: true,
        automatic: Some(AutomaticAccount::First),
        ..entry(url, accounts)
    })])
}

/// The answer of a startup round.
async fn startup_list(config: &ProvidersConfig) -> anyhow::Result<Vec<String>> {
    let mut pending = ProviderRegistry::fire_discoveries(config, &HashMap::new());
    let (_, receiver) = pending.pop().unwrap();
    let listed = tokio::task::spawn_blocking(move || receiver.recv().unwrap())
        .await
        .unwrap()?;
    Ok(listed.into_iter().map(|model| model.id).collect())
}

#[tokio::test]
async fn a_refused_first_key_leaves_the_list_to_the_second() {
    for manual in [false, true] {
        let (server, mocks) = listing_server(&[("list-a", 401), ("list-b", 200)]).await;
        let accounts = vec![standby("list-c"), account("list-a"), account("list-b")];
        let config = listing_config(&server.url(), accounts);
        if manual {
            let env = HashMap::new();
            let result =
                antre_providers::fetch_discoverable_models(&config, &env, Some("custom-box")).await;
            assert!(result.failures.is_empty());
            let mut registry = registry(&config);
            registry.register_rediscovered_models(&config, &env, &result);
            assert!(registry.get("custom-box::listed").is_some());
        } else {
            assert_eq!(startup_list(&config).await.unwrap(), ["listed"]);
        }
        for mock in mocks {
            mock.assert_async().await;
        }
    }
}

#[tokio::test]
async fn each_refused_account_is_reported_once_without_its_key() {
    for manual in [false, true] {
        let (server, mocks) = listing_server(&[("no-a", 401), ("no-b", 402)]).await;
        // A standby account stays out of it while regular ones are usable.
        let accounts = vec![account("no-a"), account("no-b"), standby("no-c")];
        let config = listing_config(&server.url(), accounts);
        let failure = if manual {
            let env = HashMap::new();
            let result = antre_providers::fetch_discoverable_models(&config, &env, None).await;
            assert!(result.is_empty());
            result.failures["custom-box"].clone()
        } else {
            let error = startup_list(&config).await.unwrap_err();
            ProviderFailure::find(&error).unwrap().clone()
        };
        let causes: Vec<_> = failure
            .chain
            .iter()
            .map(|refusal| (refusal.account.clone().unwrap(), refusal.error.clone()))
            .collect();
        assert_eq!(causes, [
            (reference("no-a"), ProviderError::Auth),
            (reference("no-b"), ProviderError::Billing)
        ]);
        assert!(failure.message.contains("The no-a") && failure.message.contains("The no-b"));
        assert!(!format!("{failure:?}").contains("sk-"));
        for mock in mocks {
            mock.assert_async().await;
        }
    }
}

#[tokio::test]
async fn standby_accounts_list_the_models_without_a_usable_regular_one() {
    let (server, _mocks) = listing_server(&[("spare-b", 200)]).await;
    let accounts = vec![
        unavailable("spare-a", AccountUnavailable::Locked),
        standby("spare-b"),
    ];
    let config = listing_config(&server.url(), accounts);
    assert_eq!(startup_list(&config).await.unwrap(), ["listed"]);
}

#[tokio::test]
async fn a_network_failure_is_left_to_the_retry() {
    let (server, mocks) = listing_server(&[("net-b", 200)]).await;
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let unreachable = ProviderAccount {
        base_url: Some(format!("http://{}", closed.local_addr().unwrap())),
        ..account("net-a")
    };
    drop(closed);
    let config = listing_config(&server.url(), vec![unreachable, account("net-b")]);
    let error = startup_list(&config).await.unwrap_err();
    assert!(
        error
            .downcast_ref::<reqwest::Error>()
            .is_some_and(reqwest::Error::is_connect),
        "the retry tells network failures by their type: {error:?}"
    );
    let result = antre_providers::fetch_discoverable_models(&config, &HashMap::new(), None).await;
    assert!(result.is_empty());
    assert!(!mocks[0].matched_async().await);
}

#[tokio::test]
async fn automatic_says_why_no_account_can_be_called() {
    let other = server(&["why-other"], &[]).await;
    for (why, reason) in [
        (AccountUnavailable::Disabled, "is disabled"),
        (AccountUnavailable::Missing, "variable is not set"),
        (AccountUnavailable::Locked, "vault is locked"),
        (
            AccountUnavailable::Ignored,
            "subscription tokens are not allowed",
        ),
    ] {
        let mut config = config(vec![
            (
                "deepseek",
                entry("http://127.0.0.1:1", vec![unavailable("why", why)]),
            ),
            (
                "custom-box",
                entry(&other.url(), vec![account("why-other")]),
            ),
        ]);
        config.aliases.insert("old-deepseek".into(), ProviderAlias {
            provider: "deepseek".into(),
            account: None,
            models: HashMap::from([("legacy".to_string(), "model-a".to_string())]),
        });
        let registry = registry(&config);
        assert!(
            registry
                .list_models()
                .iter()
                .all(|info| info.provider != "deepseek")
        );
        // `model-a` is also a model of the other provider, which must not
        // take the call; `gone` is registered nowhere.
        for (asked, model) in [
            ("deepseek::model-a", "deepseek::model-a"),
            ("deepseek::gone", "deepseek::gone"),
            ("deepseek::model-a@reasoning-high", "deepseek::model-a"),
            ("old-deepseek::legacy", "deepseek::model-a"),
        ] {
            let provider = registry.get(asked).unwrap();
            assert_eq!((provider.id(), provider.account()), (model, None));
            let failure = failure(&provider).await;
            assert_eq!(failure.error, ProviderError::Auth);
            assert_eq!(
                (failure.provider.as_str(), failure.account),
                ("deepseek", None)
            );
            assert!(
                failure.message.contains("deepseek")
                    && failure.message.contains("The why")
                    && failure.message.contains(reason),
                "{}",
                failure.message
            );
            let chain = registry.failover_chain(provider, asked, None, &FailoverConfig {
                enabled: true,
                ..Default::default()
            });
            assert_eq!(answer(&chain).await.unwrap(), "why-other");
        }
        assert!(registry.get("nobody::model-a-nowhere").is_none());
    }
}

#[test]
fn a_disabled_provider_is_not_replaced_by_another_one() {
    let mut off = entry("http://127.0.0.1:1", vec![account("off")]);
    off.enabled = false;
    let registry = registry(&config(vec![
        ("deepseek", off),
        (
            "custom-box",
            entry("http://127.0.0.1:1", vec![account("on")]),
        ),
    ]));
    assert!(registry.get("deepseek::model-a").is_none());
    assert!(registry.get("custom-box::model-a").is_some());
}

#[tokio::test]
async fn opening_the_vault_brings_the_provider_back() {
    let server = server(&["vault"], &[]).await;
    let of = |account| config(vec![("deepseek", entry(&server.url(), vec![account]))]);
    let locked = of(unavailable("vault", AccountUnavailable::Locked));
    let shared = tokio::sync::RwLock::new(registry(&locked));
    let model = "deepseek::model-a";
    let failover = FailoverConfig {
        enabled: true,
        ..Default::default()
    };
    for _ in 0..4 {
        let registry = shared.read().await;
        let primary = registry.get(model).unwrap();
        let chain = registry.failover_chain(primary, model, None, &failover);
        assert!(failure(&chain).await.message.contains("vault is locked"));
    }
    // What the gateway does when the vault opens.
    *shared.write().await = registry(&of(account("vault")));
    let registry = shared.read().await;
    let primary = registry.get(model).unwrap();
    assert_eq!(primary.account(), Some(reference("vault")));
    let chain = registry.failover_chain(primary, model, None, &failover);
    assert_eq!(answer(&chain).await.unwrap(), "vault");
}
