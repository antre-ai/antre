//! The provider account a turn runs on: which one was chosen, the one that
//! answered, and the notice when the chosen one was deleted.

use std::sync::Arc;

use {
    antre_agents::model::AccountRef,
    antre_common::model_provider::leaves_provider,
    antre_providers::ProviderRegistry,
    antre_sessions::{metadata::SessionEntry, state_store::SessionStateStore},
    serde_json::Value,
    tracing::warn,
};

use crate::{
    channel_compaction::notify_channels,
    params::SETTLED_ACCOUNT,
    prompt::PresetModel,
    runtime::ChatRuntime,
    types::{BroadcastOpts, broadcast},
};

/// Account a client asks for with `chat.send`; `null` or empty is Automatic.
pub(crate) const REQUESTED: &str = "accountId";

const STATE_NAMESPACE: &str = "accounts";
const ANNOUNCED_KEY: &str = "removed_announced";

/// The model and account to run on; `None` is the default model, and the
/// Automatic account.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Choice {
    pub model: Option<String>,
    pub account: Option<String>,
}

impl Choice {
    /// The model: `model`, else the session's, else its agent's. The account:
    /// `account` when the request says one (`Some(None)` is Automatic), else
    /// the one saved next to that model.
    pub(crate) fn resolve(
        model: Option<&str>,
        account: Option<Option<&str>>,
        session: Option<&SessionEntry>,
        preset: Option<PresetModel>,
    ) -> Self {
        let session_model = session.and_then(|entry| entry.model.as_deref());
        let session_account = session.and_then(|entry| entry.account_id.clone());
        let saved = match (model.or(session_model), preset) {
            (Some(model), _) => Self {
                account: session_account.filter(|_| !leaves_provider(session_model, Some(model))),
                model: Some(model.to_string()),
            },
            (None, Some(preset)) => Self {
                model: preset.model,
                account: session_account.or(preset.account),
            },
            (None, None) => Self {
                model: None,
                account: session_account,
            },
        };
        match account {
            Some(account) => Self {
                account: account.map(str::to_string),
                ..saved
            },
            None => saved,
        }
    }
}

/// The account `params` carry under `key`: `None` when they say nothing,
/// `Some(None)` for Automatic.
pub(crate) fn from_params<'a>(params: &'a Value, key: &str) -> Option<Option<&'a str>> {
    let value = params.get(key)?;
    Some(
        value
            .as_str()
            .map(str::trim)
            .filter(|account| !account.is_empty()),
    )
}

/// Check the account a request names against `model` and settle it, so a
/// replay after the account was deleted still runs.
pub(crate) fn settle(
    params: &mut Value,
    registry: &ProviderRegistry,
    model: Option<&str>,
) -> antre_tools::Result<()> {
    let Some(requested) = from_params(params, REQUESTED) else {
        return Ok(());
    };
    let settled = requested
        .map(|account| antre_tools::model_account::check(registry, model, account))
        .transpose()?
        .map(|account| account.id);
    if let Some(object) = params.as_object_mut() {
        object.remove(REQUESTED);
        object.insert(SETTLED_ACCOUNT.into(), serde_json::json!(settled));
    }
    Ok(())
}

/// `accountId` and `accountLabel` as messages and events carry them.
pub(crate) fn account_fields(account: Option<AccountRef>) -> (Option<String>, Option<String>) {
    account.map(|account| (account.id, account.label)).unzip()
}

/// Whether the loss of `account` still has to be told in this session.
/// Remembers that it was.
pub(crate) async fn first_loss(
    store: Option<&SessionStateStore>,
    session_key: &str,
    account: &str,
) -> bool {
    let Some(store) = store else {
        return true;
    };
    match store.get(session_key, STATE_NAMESPACE, ANNOUNCED_KEY).await {
        Ok(Some(announced)) if announced == account => return false,
        Ok(_) => {},
        Err(error) => warn!(%error, "could not read the account notices of a session"),
    }
    if let Err(error) = store
        .set(session_key, STATE_NAMESPACE, ANNOUNCED_KEY, account)
        .await
    {
        warn!(%error, "could not remember an account notice");
    }
    true
}

/// Tell the chat and the channels of this turn that the chosen account is
/// gone and that Automatic took over.
pub(crate) async fn announce_removed(
    state: &Arc<dyn ChatRuntime>,
    run_id: &str,
    session_key: &str,
    label: &str,
) {
    let message = format!(
        "The account \"{label}\" was deleted. This session now uses the automatic account."
    );
    broadcast(
        state,
        "chat",
        serde_json::json!({
            "runId": run_id,
            "sessionKey": session_key,
            "state": "notice",
            "title": "Account deleted",
            "message": message,
            "accountRemovedLabel": label,
        }),
        BroadcastOpts::default(),
    )
    .await;
    notify_channels(state, session_key, format!("⚠️ {message}")).await;
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn session(model: Option<&str>, account: Option<&str>) -> SessionEntry {
        SessionEntry {
            model: model.map(str::to_string),
            account_id: account.map(str::to_string),
            ..crate::test_support::session_entry("main")
        }
    }

    fn preset(model: &str, account: &str) -> Option<PresetModel> {
        Some(PresetModel {
            model: Some(model.into()),
            account: Some(account.into()),
        })
    }

    fn choice(model: &str, account: Option<&str>) -> Choice {
        Choice {
            model: Some(model.into()),
            account: account.map(str::to_string),
        }
    }

    #[test]
    fn the_account_follows_the_model_it_was_chosen_with() {
        let saved = session(Some("kimi::k3"), Some("acc_work"));
        assert_eq!(
            Choice::resolve(None, None, Some(&saved), preset("zai::glm", "perso")),
            choice("kimi::k3", Some("acc_work"))
        );
        assert_eq!(
            Choice::resolve(Some("kimi::k2"), None, Some(&saved), None),
            choice("kimi::k2", Some("acc_work"))
        );
        assert_eq!(
            Choice::resolve(Some("zai::glm"), None, Some(&saved), None),
            choice("zai::glm", None)
        );
    }

    #[test]
    fn a_new_session_takes_the_account_of_its_agent() {
        let new = session(None, None);
        assert_eq!(
            Choice::resolve(None, None, Some(&new), preset("zai::glm", "perso")),
            choice("zai::glm", Some("perso"))
        );
        let automatic = session(Some("zai::glm"), None);
        assert_eq!(
            Choice::resolve(None, None, Some(&automatic), preset("zai::glm", "perso")),
            choice("zai::glm", None)
        );
    }

    #[test]
    fn a_request_overrides_the_saved_account() {
        let saved = session(Some("kimi::k3"), Some("acc_work"));
        assert_eq!(
            Choice::resolve(None, Some(Some("perso")), Some(&saved), None),
            choice("kimi::k3", Some("perso"))
        );
        assert_eq!(
            Choice::resolve(None, Some(None), Some(&saved), None),
            choice("kimi::k3", None)
        );
    }

    #[test]
    fn parameters_tell_automatic_from_nothing() {
        let params = serde_json::json!({ "none": null, "empty": " ", "set": "work" });
        assert_eq!(from_params(&params, "none"), Some(None));
        assert_eq!(from_params(&params, "empty"), Some(None));
        assert_eq!(from_params(&params, "set"), Some(Some("work")));
        assert_eq!(from_params(&params, "absent"), None);
    }

    #[test]
    fn an_unknown_account_is_refused_and_automatic_settled() {
        let registry = ProviderRegistry::empty();
        let mut params = serde_json::json!({ "accountId": "nobody" });
        let error = settle(&mut params, &registry, Some("kimi::k3")).unwrap_err();
        assert!(error.to_string().contains("nobody"), "{error}");

        let mut params = serde_json::json!({ "accountId": "" });
        settle(&mut params, &registry, Some("kimi::k3")).unwrap();
        assert_eq!(params, serde_json::json!({ "_account_id": null }));
    }

    #[tokio::test]
    async fn a_known_account_is_settled_as_its_id() {
        let registry = crate::test_support::registry_with_accounts();
        let registry = registry.read().await;
        for name in ["work", "acc_work"] {
            let mut params = serde_json::json!({ "accountId": name });
            settle(&mut params, &registry, Some("deepseek::deepseek-chat")).unwrap();
            assert_eq!(params, serde_json::json!({ "_account_id": "acc_work" }));
        }
        let mut params = serde_json::json!({ "accountId": "work" });
        let error = settle(
            &mut params,
            &registry,
            Some("mistral::mistral-large-latest"),
        );
        assert!(
            error
                .unwrap_err()
                .to_string()
                .contains("provider 'mistral'")
        );
    }

    #[tokio::test]
    async fn a_deleted_account_is_announced_once_per_session() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        let store = SessionStateStore::new(pool);
        assert!(first_loss(Some(&store), "main", "acc_a").await);
        assert!(!first_loss(Some(&store), "main", "acc_a").await);
        assert!(first_loss(Some(&store), "main", "acc_b").await);
        assert!(first_loss(Some(&store), "other", "acc_a").await);
    }
}
