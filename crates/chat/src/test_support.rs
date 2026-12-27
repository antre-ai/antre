use std::sync::Arc;

use {antre_providers::ProviderRegistry, tokio::sync::Semaphore};

/// Serializes tests that override the process-wide data directory, sync or
/// async, so one test never reads another's override.
pub(crate) static DATA_DIR_LOCK: Semaphore = Semaphore::const_new(1);

/// A session nothing was set on.
pub(crate) fn session_entry(key: &str) -> antre_sessions::metadata::SessionEntry {
    antre_sessions::metadata::SessionEntry {
        id: "1".into(),
        key: key.into(),
        label: None,
        model: None,
        account_id: None,
        created_at: 0,
        updated_at: 0,
        message_count: 0,
        last_seen_message_count: 0,
        project_id: None,
        archived: false,
        worktree_branch: None,
        sandbox_enabled: None,
        sandbox_image: None,
        sandbox_backend: None,
        sandbox_network: None,
        channel_binding: None,
        parent_session_key: None,
        fork_point: None,
        mcp_disabled: None,
        auto_approve: None,
        permission_mode: None,
        preview: None,
        agent_id: None,
        mode_id: None,
        node_id: None,
        external_agent_kind: None,
        external_session_id: None,
        external_agent_id: None,
        api_key_id: None,
        version: 0,
    }
}

/// `deepseek` with the accounts `acc_work` and `acc_home`, `mistral` with
/// `acc_solo`. `acc_old` ("Old") was deleted from `deepseek`.
pub(crate) fn registry_with_accounts() -> Arc<tokio::sync::RwLock<ProviderRegistry>> {
    use {
        antre_config::schema::{
            ProviderAccount, ProviderEntry, ProvidersConfig, RemovedProviderAccount,
        },
        std::collections::HashMap,
    };

    let entry = |model: &str, slugs: &[&str]| ProviderEntry {
        models: vec![model.into()],
        fetch_models: false,
        base_url: Some("http://127.0.0.1:9".into()),
        accounts: slugs
            .iter()
            .map(|slug| ProviderAccount {
                id: (*slug).into(),
                uid: Some(format!("acc_{slug}")),
                label: Some(format!("My {slug}")),
                api_key: Some(format!("test-{slug}").into()),
                ..Default::default()
            })
            .collect(),
        ..Default::default()
    };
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
