//! The accounts of `/model`: naming one after the model, going back to
//! Automatic, and listing those of a provider that has several.

use std::sync::Arc;

use {
    antre_agents::model::AccountRef,
    antre_channels::{Error as ChannelError, Result as ChannelResult},
    antre_common::model_provider::provider_of,
    antre_providers::ProviderRegistry,
    serde_json::Value,
};

use crate::{
    account_choice,
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

/// What `/model` takes for the automatic account.
const AUTO_ACCOUNT: &str = "auto-account";
/// `/model accounts` lists the accounts of the current model's provider.
const LIST: &str = "accounts";
/// `/model account:<name>` changes the account alone; chat buttons send it.
const ACCOUNT_PREFIX: &str = "account:";

/// A model `/model` matched, and the account named after it.
pub(super) struct NamedModel {
    pub model: Value,
    /// An id, slug or label; `auto-account` is Automatic.
    pub account: Option<String>,
}

fn text<'a>(model: &'a Value, key: &str) -> Option<&'a str> {
    model.get(key).and_then(Value::as_str)
}

fn is_auto(name: &str) -> bool {
    name.eq_ignore_ascii_case(AUTO_ACCOUNT)
}

fn find<'a>(accounts: &'a [AccountRef], name: &str) -> Option<&'a AccountRef> {
    accounts.iter().find(|account| {
        account.id == name
            || account.slug.eq_ignore_ascii_case(name)
            || account.label.to_lowercase() == name.to_lowercase()
    })
}

/// Match `query` with a model, or with a model followed by an account.
pub(super) fn match_query(
    registry: &ProviderRegistry,
    choices: &[Value],
    query: &str,
) -> Option<NamedModel> {
    let query = query.trim();
    let with_account = |exact: bool| {
        query
            .char_indices()
            .filter(|(_, letter)| letter.is_whitespace())
            .find_map(|(at, _)| {
                let (model, account) = (&query[..at], query[at..].trim());
                let model = if exact {
                    choices
                        .iter()
                        .find(|choice| text(choice, "id") == Some(model))?
                        .clone()
                } else {
                    antre_chat::model_query::resolve(choices, model).model?
                };
                let accounts = registry.accounts_of(text(&model, "provider")?);
                // A whole model id can only be followed by an account, so a
                // name nobody has is reported rather than searched for.
                (exact || is_auto(account) || find(&accounts, account).is_some()).then(|| {
                    NamedModel {
                        model,
                        account: Some(account.to_string()),
                    }
                })
            })
    };
    with_account(true)
        .or_else(|| {
            antre_chat::model_query::resolve(choices, query)
                .model
                .map(|model| NamedModel {
                    model,
                    account: None,
                })
        })
        .or_else(|| with_account(false))
}

/// The value `sessions.patch` takes for `name`, an account of `provider`.
pub(super) fn account_param(
    registry: &ProviderRegistry,
    provider: &str,
    name: &str,
) -> ChannelResult<String> {
    if is_auto(name) {
        return Ok(String::new());
    }
    find(&registry.accounts_of(provider), name)
        .map(|account| account.id.clone())
        .ok_or_else(|| {
            ChannelError::invalid_input(format!(
                "unknown account \"{name}\" for {provider}. Send /model accounts to list them."
            ))
        })
}

/// The accounts of `provider` when there is a choice to make.
fn several(registry: &ProviderRegistry, provider: &str) -> Option<Vec<AccountRef>> {
    let accounts = registry.accounts_of(provider);
    (accounts.len() > 1).then_some(accounts)
}

/// `Account: Work (others: …)`, shown after a switch and under the list of
/// models; `None` when the provider has a single account.
pub(super) fn account_line(
    registry: &ProviderRegistry,
    provider: &str,
    current: Option<&str>,
) -> Option<String> {
    let accounts = several(registry, provider)?;
    let chosen = current.and_then(|id| find(&accounts, id));
    let name = chosen.map_or("Automatic", |account| account.label.as_str());
    let others: Vec<&str> = chosen
        .map(|_| AUTO_ACCOUNT)
        .into_iter()
        .chain(
            accounts
                .iter()
                .filter(|account| Some(&account.id) != chosen.map(|chosen| &chosen.id))
                .map(|account| account.slug.as_str()),
        )
        .collect();
    Some(format!(
        "Account: {name} (others: {}; /model <model> <account>)",
        others.join(", ")
    ))
}

/// One `- Label [name]` line per account, `*` after the current one. Chat
/// pickers read it, see `send_account_keyboard` in the Telegram crate.
fn account_list(provider: &str, accounts: &[AccountRef], current: Option<&str>) -> String {
    let marker = |active: bool| {
        if active {
            " *"
        } else {
            ""
        }
    };
    let chosen = current.and_then(|id| find(accounts, id));
    let mut lines = vec![
        format!("accounts: {provider}"),
        format!("- Automatic [{AUTO_ACCOUNT}]{}", marker(chosen.is_none())),
    ];
    lines.extend(accounts.iter().map(|account| {
        let active = chosen.is_some_and(|chosen| chosen.id == account.id);
        format!("- {} [{}]{}", account.label, account.slug, marker(active))
    }));
    lines.push(format!("Choose one with /model {ACCOUNT_PREFIX}<name>."));
    lines.join("\n")
}

/// The account of a session and the provider of its model.
async fn current(
    state: &GatewayState,
    session_key: &str,
    model: Option<&str>,
) -> ChannelResult<(String, Option<String>)> {
    let registry = state.llm_providers().read().await;
    let provider = model
        .and_then(provider_of)
        .map(str::to_string)
        .or_else(|| {
            let model = model
                .and_then(|model| registry.get(model))
                .or_else(|| registry.first())?;
            Some(model.name().to_string())
        })
        .ok_or_else(|| ChannelError::invalid_input("no model is set up"))?;
    drop(registry);
    Ok((
        provider,
        account_choice::of_session(state, session_key).await,
    ))
}

/// Answer the forms of `/model` that are only about accounts; `None` for the
/// others.
pub(super) async fn handle(
    state: &Arc<GatewayState>,
    session_key: &str,
    model: Option<&str>,
    args: &str,
) -> ChannelResult<Option<String>> {
    let args = args.trim();
    let wanted = if is_auto(args) {
        Some(args)
    } else {
        args.strip_prefix(ACCOUNT_PREFIX).map(str::trim)
    };
    if wanted.is_none() && args != LIST {
        return Ok(None);
    }
    let (provider, account) = current(state, session_key, model).await?;
    let Some(wanted) = wanted else {
        let registry = state.llm_providers().read().await;
        let accounts = several(&registry, &provider).ok_or_else(|| {
            ChannelError::invalid_input(format!("{provider} has a single account"))
        })?;
        return Ok(Some(account_list(&provider, &accounts, account.as_deref())));
    };
    let (account_id, name) = {
        let registry = state.llm_providers().read().await;
        let id = account_param(&registry, &provider, wanted)?;
        let label = registry
            .account_by_id(&id)
            .map(|(_, account)| account.label);
        (id, label.unwrap_or_else(|| "Automatic".into()))
    };
    let patched = state
        .services
        .session
        .patch(serde_json::json!({ "key": session_key, "accountId": account_id }))
        .await
        .map_err(ChannelError::unavailable)?;
    broadcast(
        state,
        "session",
        serde_json::json!({
            "kind": "patched",
            "sessionKey": session_key,
            "version": patched.get("version").and_then(Value::as_u64).unwrap_or(0),
        }),
        BroadcastOpts {
            drop_if_slow: true,
            ..Default::default()
        },
    )
    .await;
    Ok(Some(format!("Account switched to: {name}")))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        crate::account_choice::test_support::{MODEL, OTHER_MODEL, registry},
        serde_json::json,
    };

    fn choices() -> Vec<Value> {
        vec![
            json!({ "id": MODEL, "provider": "deepseek", "displayName": "DeepSeek Chat" }),
            json!({ "id": OTHER_MODEL, "provider": "mistral", "displayName": "Mistral Large" }),
        ]
    }

    #[tokio::test]
    async fn an_account_can_follow_the_model() {
        let registry = registry();
        let registry = registry.read().await;
        let matched = |query: &str| {
            match_query(&registry, &choices(), query).map(|named| {
                let id = text(&named.model, "id").unwrap().to_string();
                (id, named.account)
            })
        };
        let found = |model: &str, account: Option<&str>| {
            Some((model.to_string(), account.map(str::to_string)))
        };
        assert_eq!(matched(MODEL), found(MODEL, None));
        assert_eq!(
            matched(&format!("{MODEL} work")),
            found(MODEL, Some("work"))
        );
        assert_eq!(
            matched(&format!("{MODEL} auto-account")),
            found(MODEL, Some("auto-account"))
        );
        assert_eq!(
            matched(&format!("{MODEL} nope")),
            found(MODEL, Some("nope"))
        );
        assert_eq!(matched("deepseek chat"), found(MODEL, None));
        assert_eq!(matched("deepseek home"), found(MODEL, Some("home")));
        assert_eq!(matched("deepseek My home"), found(MODEL, Some("My home")));
        assert_eq!(matched("mistral work"), None);
    }

    #[tokio::test]
    async fn names_become_ids_and_unknown_ones_are_refused() {
        let registry = registry();
        let registry = registry.read().await;
        let param = |name: &str| account_param(&registry, "deepseek", name);
        assert_eq!(param("Work").unwrap(), "acc_work");
        assert_eq!(param("my home").unwrap(), "acc_home");
        assert_eq!(param("Auto-Account").unwrap(), "");
        assert!(
            param("nope")
                .unwrap_err()
                .to_string()
                .contains("unknown account")
        );
    }

    #[tokio::test]
    async fn accounts_are_only_mentioned_when_there_are_several() {
        let registry = registry();
        let registry = registry.read().await;
        assert_eq!(account_line(&registry, "mistral", None), None);
        let automatic = account_line(&registry, "deepseek", None).unwrap();
        assert!(automatic.starts_with("Account: Automatic (others: work, home;"));
        let work = account_line(&registry, "deepseek", Some("acc_work")).unwrap();
        assert!(work.starts_with("Account: My work (others: auto-account, home;"));

        let accounts = several(&registry, "deepseek").unwrap();
        assert_eq!(
            account_list("deepseek", &accounts, Some("acc_home")),
            "accounts: deepseek\n- Automatic [auto-account]\n- My work [work]\n- My home [home] *\n\
             Choose one with /model account:<name>."
        );
    }
}
