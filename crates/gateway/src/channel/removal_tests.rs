use std::{collections::HashSet, sync::Mutex};

use {
    antre_channels::{
        ChannelConfigView, ChannelPlugin, ChannelStatus, ChannelStreamOutbound,
        registry::RegistryOutboundRouter,
    },
    serde_json::json,
    tokio::sync::RwLock,
};

use {
    super::*,
    crate::{
        channel_store::SqliteChannelStore, message_log_store::SqliteMessageLog,
        state::empty_provider_registry,
    },
};

const ACCOUNT: &str = "../été 📱";

/// A channel whose service cannot be reached.
#[derive(Default)]
struct UnreachablePlugin {
    running: HashSet<String>,
    warnings: Vec<RemovalWarning>,
    removed: Arc<Mutex<Vec<String>>>,
    saved: Arc<Mutex<SavedAccounts>>,
}

#[async_trait]
impl ChannelPlugin for UnreachablePlugin {
    fn id(&self) -> &str {
        ChannelType::Whatsapp.as_str()
    }

    fn name(&self) -> &str {
        ChannelType::Whatsapp.display_name()
    }

    async fn start_account(&mut self, id: &str, _config: Value) -> antre_channels::Result<()> {
        self.running.insert(id.to_string());
        Ok(())
    }

    async fn stop_account(&mut self, id: &str) -> antre_channels::Result<()> {
        self.running.remove(id);
        Ok(())
    }

    async fn remove_account(
        &mut self,
        id: &str,
        saved: &SavedAccounts,
    ) -> antre_channels::Result<Vec<RemovalWarning>> {
        self.stop_account(id).await?;
        *self.saved.lock().unwrap() = saved.clone();
        self.removed.lock().unwrap().push(id.to_string());
        Ok(std::mem::take(&mut self.warnings))
    }

    fn outbound(&self) -> Option<&dyn ChannelOutbound> {
        None
    }

    fn status(&self) -> Option<&dyn ChannelStatus> {
        None
    }

    fn has_account(&self, id: &str) -> bool {
        self.running.contains(id)
    }

    fn account_ids(&self) -> Vec<String> {
        self.running.iter().cloned().collect()
    }

    async fn account_config(&self, _id: &str) -> Option<Box<dyn ChannelConfigView>> {
        None
    }

    async fn update_account_config(&self, _id: &str, _config: Value) -> antre_channels::Result<()> {
        Ok(())
    }

    fn shared_outbound(&self) -> Arc<dyn ChannelOutbound> {
        Arc::new(no_outbound())
    }

    fn shared_stream_outbound(&self) -> Arc<dyn ChannelStreamOutbound> {
        Arc::new(no_outbound())
    }
}

fn no_outbound() -> RegistryOutboundRouter {
    RegistryOutboundRouter::new(Arc::new(ChannelRegistry::new()))
}

struct Setup {
    pool: sqlx::SqlitePool,
    store: Arc<SqliteChannelStore>,
    removed: Arc<Mutex<Vec<String>>>,
    saved: Arc<Mutex<SavedAccounts>>,
    service: LiveChannelService,
}

fn stored(channel_type: ChannelType, account_id: &str) -> StoredChannel {
    StoredChannel {
        account_id: account_id.into(),
        channel_type: channel_type.to_string(),
        config: json!({ "of": account_id }),
        created_at: 0,
        updated_at: 0,
    }
}

async fn setup(warnings: Vec<RemovalWarning>) -> Setup {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    SqliteChannelStore::init(&pool).await.unwrap();
    let store = Arc::new(SqliteChannelStore::new(pool.clone()));
    store
        .upsert(stored(ChannelType::Whatsapp, ACCOUNT))
        .await
        .unwrap();

    let plugin = UnreachablePlugin {
        warnings,
        ..Default::default()
    };
    let (removed, saved) = (Arc::clone(&plugin.removed), Arc::clone(&plugin.saved));
    let mut registry = ChannelRegistry::new();
    registry.register(Arc::new(RwLock::new(plugin))).await;

    Setup {
        service: LiveChannelService::new(
            Arc::new(registry),
            Arc::new(no_outbound()),
            Arc::clone(&store) as Arc<dyn ChannelStore>,
            Arc::new(SqliteMessageLog::new(pool.clone())),
            Arc::new(SqliteSessionMetadata::new(pool.clone())),
            empty_provider_registry(),
        ),
        pool,
        store,
        removed,
        saved,
    }
}

#[tokio::test]
async fn a_removal_without_a_problem_has_no_warnings() {
    let setup = setup(Vec::new()).await;

    // Not running, as a disabled account: the type comes from the store.
    let response = setup
        .service
        .remove(json!({ "account_id": ACCOUNT }))
        .await
        .unwrap();

    assert_eq!(response, json!({ "removed": ACCOUNT, "type": "whatsapp" }));
    assert_eq!(*setup.removed.lock().unwrap(), [ACCOUNT]);
    assert!(
        setup
            .store
            .get("whatsapp", ACCOUNT)
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
async fn an_unreachable_service_is_reported_and_does_not_block_the_removal() {
    let warning = RemovalWarning::SignOutFailed {
        service: "WhatsApp",
        reason: "no answer".into(),
        advice: "Unlink it on your phone.",
    };
    let message = warning.to_string();
    let setup = setup(vec![warning]).await;

    let response = setup
        .service
        .remove(json!({ "account_id": ACCOUNT, "type": "whatsapp" }))
        .await
        .unwrap();

    assert_eq!(response["removed"], ACCOUNT);
    assert_eq!(
        response["warnings"],
        json!([{ "code": "sign_out_failed", "message": message }])
    );
    assert!(
        setup
            .store
            .get("whatsapp", ACCOUNT)
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
async fn settings_that_stay_in_the_database_are_reported() {
    let setup = setup(Vec::new()).await;
    sqlx::query("DROP TABLE channels")
        .execute(&setup.pool)
        .await
        .unwrap();

    let response = setup
        .service
        .remove(json!({ "account_id": ACCOUNT, "type": "whatsapp" }))
        .await
        .unwrap();

    assert_eq!(*setup.removed.lock().unwrap(), [ACCOUNT]);
    assert_eq!(response["warnings"][0]["code"], "settings_kept");
}

/// An account that is not running is only known by what is saved.
#[tokio::test]
async fn the_channel_is_told_the_saved_settings_of_its_accounts() {
    let setup = setup(Vec::new()).await;
    for other in [
        stored(ChannelType::Whatsapp, "other"),
        stored(ChannelType::Matrix, ACCOUNT),
    ] {
        setup.store.upsert(other).await.unwrap();
    }

    setup
        .service
        .remove(json!({ "account_id": ACCOUNT, "type": "whatsapp" }))
        .await
        .unwrap();

    let saved = setup.saved.lock().unwrap();
    assert_eq!(saved.removed, Some(json!({ "of": ACCOUNT })));
    assert_eq!(saved.others, [("other".into(), json!({ "of": "other" }))]);
}
