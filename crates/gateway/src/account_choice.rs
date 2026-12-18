//! The provider account chosen next to a model, as the gateway's requests
//! name it: checked when saved, labelled again once it was deleted.

use std::sync::Arc;

use {
    antre_agents::model::LlmProvider, antre_chat::PresetModel,
    antre_common::model_provider::leaves_provider, antre_providers::ProviderRegistry,
    antre_sessions::metadata::SessionEntry, serde_json::Value,
};

use crate::state::{GatewayState, SharedProviderRegistry};

fn filled(account: Option<&str>) -> Option<&str> {
    account.map(str::trim).filter(|account| !account.is_empty())
}

/// The id to store for `account` (id or slug); `None` is Automatic.
pub(crate) async fn id_to_store(
    registry: &SharedProviderRegistry,
    model: Option<&str>,
    account: Option<&str>,
) -> antre_tools::Result<Option<String>> {
    let Some(account) = filled(account) else {
        return Ok(None);
    };
    let registry = registry.read().await;
    antre_tools::model_account::check(&registry, model, account).map(|account| Some(account.id))
}

/// An account setting in a file people edit, next to its model.
#[derive(Debug, Clone, Copy)]
pub(crate) struct FileChoice<'a> {
    pub model: Option<&'a str>,
    pub account: Option<&'a str>,
}

/// The slug to write for the account of `next`. An account left as it was is
/// kept even when it was deleted, and dropped when the model moved to
/// another provider.
pub(crate) async fn slug_to_write(
    registry: &SharedProviderRegistry,
    before: FileChoice<'_>,
    next: FileChoice<'_>,
) -> antre_tools::Result<Option<String>> {
    let Some(account) = filled(next.account) else {
        return Ok(None);
    };
    if before.account == Some(account) {
        let moved = leaves_provider(before.model, next.model);
        return Ok((!moved).then(|| account.to_string()));
    }
    let registry = registry.read().await;
    antre_tools::model_account::check(&registry, next.model, account)
        .map(|account| Some(account.slug))
}

/// The name of the account a saved choice lost, when it was deleted.
pub(crate) async fn removed_label(
    registry: &SharedProviderRegistry,
    model: Option<&str>,
    account: Option<&str>,
) -> Option<String> {
    let account = filled(account)?;
    let registry = registry.read().await;
    antre_tools::model_account::removed_label(&registry, model, Some(account))
}

/// The account saved on a session.
pub(crate) async fn of_session(state: &GatewayState, session_key: &str) -> Option<String> {
    state
        .services
        .session_metadata
        .as_ref()?
        .get(session_key)
        .await?
        .account_id
}

/// The model and account a session runs on: its own, else its agent's.
pub(crate) fn model_of_session(session: &SessionEntry) -> PresetModel {
    let account = session.account_id.clone();
    if session.model.is_some() {
        return PresetModel {
            model: session.model.clone(),
            account,
        };
    }
    let preset = antre_chat::preset_model(session).unwrap_or_default();
    PresetModel {
        model: preset.model,
        account: account.or(preset.account),
    }
}

/// The provider of [`model_of_session`], for the helpers of that session.
pub(crate) fn provider_of_session(
    registry: &ProviderRegistry,
    session: &SessionEntry,
) -> Option<Arc<dyn LlmProvider>> {
    let choice = model_of_session(session);
    registry.get_with_account(&choice.model?, choice.account.as_deref())
}

/// Check the accounts named in a channel's settings (its own, and its
/// overrides per chat and per user), each next to its model, and make them
/// the ids to store. `before` is the configuration already stored.
pub(crate) async fn settle_channel_config(
    registry: &SharedProviderRegistry,
    before: Option<&Value>,
    config: &mut Value,
) -> antre_tools::Result<()> {
    let registry = registry.read().await;
    settle_level(&registry, before, config)
}

fn settle_level(
    registry: &ProviderRegistry,
    before: Option<&Value>,
    config: &mut Value,
) -> antre_tools::Result<()> {
    let items: Vec<(Option<&Value>, &mut Value)> = match config {
        Value::Object(fields) => {
            let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_string);
            if let Some(account) = text(fields.get("account_id")) {
                let model = text(fields.get("model"));
                let old = |key: &str| before.and_then(|before| before.get(key)?.as_str());
                let settled = match filled(Some(&account)) {
                    None => None,
                    Some(account) if old("account_id") == Some(account) => {
                        (!leaves_provider(old("model"), model.as_deref()))
                            .then(|| account.to_string())
                    },
                    Some(account) => Some(
                        antre_tools::model_account::check(registry, model.as_deref(), account)?.id,
                    ),
                };
                fields.insert("account_id".into(), serde_json::json!(settled));
            }
            fields
                .iter_mut()
                .map(|(key, value)| (before.and_then(|before| before.get(key)), value))
                .collect()
        },
        Value::Array(entries) => entries
            .iter_mut()
            .enumerate()
            .map(|(index, value)| (before.and_then(|before| before.get(index)), value))
            .collect(),
        _ => return Ok(()),
    };
    for (before, value) in items {
        settle_level(registry, before, value)?;
    }
    Ok(())
}

/// The names of the deleted accounts a channel's settings still choose, at
/// any level, each once.
pub(crate) async fn removed_from_channel(
    registry: &SharedProviderRegistry,
    config: &Value,
) -> Vec<String> {
    let registry = registry.read().await;
    let mut labels = Vec::new();
    collect_removed(&registry, None, config, &mut labels);
    labels
}

fn collect_removed(
    registry: &ProviderRegistry,
    model: Option<&str>,
    config: &Value,
    labels: &mut Vec<String>,
) {
    let model = config.get("model").and_then(Value::as_str).or(model);
    let account = config.get("account_id").and_then(Value::as_str);
    if let Some(label) = antre_tools::model_account::removed_label(registry, model, account)
        && !labels.contains(&label)
    {
        labels.push(label);
    }
    let levels: Vec<&Value> = match config {
        Value::Object(fields) => fields.values().collect(),
        Value::Array(entries) => entries.iter().collect(),
        _ => return,
    };
    for level in levels {
        collect_removed(registry, model, level, labels);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
pub(crate) mod test_support {
    use std::{collections::HashMap, sync::Arc};

    use {
        antre_config::schema::{
            ProviderAccount, ProviderEntry, ProvidersConfig, RemovedProviderAccount,
        },
        antre_providers::ProviderRegistry,
        secrecy::SecretString,
    };

    use crate::state::SharedProviderRegistry;

    /// A model of the provider with the accounts `work` and `home`.
    pub(crate) const MODEL: &str = "deepseek::deepseek-chat";
    /// A model of a provider with a single account.
    pub(crate) const OTHER_MODEL: &str = "mistral::mistral-large-latest";

    fn entry(model: &str, slugs: &[&str]) -> ProviderEntry {
        ProviderEntry {
            models: vec![model.into()],
            fetch_models: false,
            base_url: Some("http://127.0.0.1:9".into()),
            accounts: slugs
                .iter()
                .map(|slug| ProviderAccount {
                    id: (*slug).into(),
                    uid: Some(format!("acc_{slug}")),
                    label: Some(format!("My {slug}")),
                    api_key: Some(SecretString::from(format!("test-{slug}"))),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    /// `deepseek` with the accounts `acc_work` and `acc_home`, `mistral`
    /// with `acc_solo`. `acc_old` ("Old") was deleted from `deepseek`.
    pub(crate) fn registry() -> SharedProviderRegistry {
        let config = ProvidersConfig {
            offered: vec!["deepseek".into(), "mistral".into()],
            accounts_resolved: true,
            providers: HashMap::from([
                ("deepseek".into(), entry("deepseek-chat", &["work", "home"])),
                ("mistral".into(), entry("mistral-large-latest", &["solo"])),
            ]),
            removed_accounts: HashMap::from([("acc_old".into(), RemovedProviderAccount {
                provider: "deepseek".into(),
                label: "Old".into(),
            })]),
            ..Default::default()
        };
        Arc::new(tokio::sync::RwLock::new(
            ProviderRegistry::from_config_with_static_catalogs(
                &config,
                &HashMap::new(),
                HashMap::new(),
            ),
        ))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::{
            test_support::{MODEL, OTHER_MODEL, registry},
            *,
        },
        serde_json::json,
    };

    #[tokio::test]
    async fn a_choice_is_stored_as_an_id() {
        let registry = registry();
        for name in ["work", "acc_work"] {
            let id = id_to_store(&registry, Some(MODEL), Some(name))
                .await
                .unwrap();
            assert_eq!(id.as_deref(), Some("acc_work"));
        }
        assert_eq!(
            id_to_store(&registry, Some(MODEL), Some(" "))
                .await
                .unwrap(),
            None
        );
        let error = id_to_store(&registry, Some(MODEL), Some("nope"))
            .await
            .unwrap_err();
        assert_eq!(
            error.to_string(),
            "unknown account 'nope' for provider 'deepseek'"
        );
        assert!(
            id_to_store(&registry, Some(OTHER_MODEL), Some("work"))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn a_file_gets_the_slug_and_keeps_what_was_not_touched() {
        let registry = registry();
        let choice = |model, account| FileChoice {
            model: Some(model),
            account,
        };
        let write = async |before, next| slug_to_write(&registry, before, next).await;
        let none = choice(MODEL, None);
        let slug = write(none, choice(MODEL, Some("acc_home"))).await.unwrap();
        assert_eq!(slug.as_deref(), Some("home"));
        assert!(write(none, choice(MODEL, Some("gone"))).await.is_err());

        let gone = choice(MODEL, Some("gone"));
        assert_eq!(write(gone, gone).await.unwrap().as_deref(), Some("gone"));
        let moved = write(gone, choice(OTHER_MODEL, Some("gone")))
            .await
            .unwrap();
        assert_eq!(moved, None);
    }

    #[tokio::test]
    async fn a_deleted_account_keeps_its_name() {
        let registry = registry();
        let label = removed_label(&registry, Some(MODEL), Some("acc_old")).await;
        assert_eq!(label.as_deref(), Some("Old"));
        assert_eq!(
            removed_label(&registry, Some(MODEL), Some("acc_work")).await,
            None
        );
        assert_eq!(removed_label(&registry, Some(MODEL), None).await, None);
    }

    #[tokio::test]
    async fn channel_settings_are_checked_at_every_level() {
        let registry = registry();
        let mut config = json!({
            "model": MODEL,
            "account_id": "work",
            "channel_overrides": { "c1": { "account_id": "home" } },
            "pattern_overrides": [{ "model": MODEL, "account_id": "acc_home" }],
        });
        settle_channel_config(&registry, None, &mut config)
            .await
            .unwrap();
        assert_eq!(config["account_id"], "acc_work");
        assert_eq!(config["channel_overrides"]["c1"]["account_id"], "acc_home");
        assert_eq!(config["pattern_overrides"][0]["account_id"], "acc_home");

        let mut unknown = json!({ "user_overrides": { "u1": { "account_id": "nope" } } });
        assert!(
            settle_channel_config(&registry, None, &mut unknown)
                .await
                .is_err()
        );

        let before = json!({ "model": MODEL, "account_id": "acc_old" });
        let mut same = before.clone();
        settle_channel_config(&registry, Some(&before), &mut same)
            .await
            .unwrap();
        assert_eq!(same, before);
        let mut moved = json!({ "model": OTHER_MODEL, "account_id": "acc_old" });
        settle_channel_config(&registry, Some(&before), &mut moved)
            .await
            .unwrap();
        assert_eq!(moved["account_id"], Value::Null);
    }

    #[tokio::test]
    async fn helpers_of_a_session_use_its_account() {
        let registry = registry();
        let registry = registry.read().await;
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_projects::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        let metadata = antre_sessions::metadata::SqliteSessionMetadata::new(pool);
        let mut session = metadata.upsert("main", None).await.unwrap();
        assert!(provider_of_session(&registry, &session).is_none());
        session.model = Some(MODEL.into());
        session.account_id = Some("acc_home".into());
        let answering = |session: &SessionEntry| {
            let provider = provider_of_session(&registry, session).unwrap();
            provider.account().map(|account| account.slug)
        };
        assert_eq!(answering(&session).as_deref(), Some("home"));
        session.model = Some(OTHER_MODEL.into());
        assert_eq!(answering(&session).as_deref(), Some("solo"));
    }

    #[tokio::test]
    async fn a_channel_tells_which_accounts_were_deleted_at_any_level() {
        let registry = registry();
        let config = json!({
            "model": MODEL, "account_id": "acc_work",
            "channel_overrides": { "42": { "account_id": "acc_old" } },
            "user_overrides": { "7": { "model": MODEL, "account_id": "acc_old" } },
        });
        assert_eq!(removed_from_channel(&registry, &config).await, vec!["Old"]);
        let config = json!({ "account_id": null, "model": MODEL });
        assert!(removed_from_channel(&registry, &config).await.is_empty());
    }
}
