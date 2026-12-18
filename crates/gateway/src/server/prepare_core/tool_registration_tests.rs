use {
    super::*,
    crate::provider_setup::{AccountSources, CredentialDirs, NoLocalModels, ProviderAccountsSetup},
    antre_accounts::{AccountStore, NewAccount},
    antre_config::schema::SearchProvider,
    secrecy::SecretString,
    std::time::Duration,
};

struct NoVariables;

#[async_trait::async_trait]
impl EnvVarProvider for NoVariables {
    async fn get_env_vars(&self) -> Vec<(String, SecretString)> {
        Vec::new()
    }
}

async fn no_accounts(dir: &std::path::Path) -> ProviderAccounts {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    ProviderAccounts::new(ProviderAccountsSetup {
        store: AccountStore::open(pool, None, false).await.unwrap(),
        registry: Arc::new(tokio::sync::RwLock::new(
            antre_providers::ProviderRegistry::empty(),
        )),
        sources: AccountSources::default(),
        dirs: CredentialDirs {
            own: dir.to_path_buf(),
            shared: None,
        },
        context_windows: HashMap::new(),
        local_models: Arc::new(NoLocalModels),
        discover_models: false,
    })
}

async fn wait_for(tools: &tokio::sync::RwLock<ToolRegistry>, name: &str, registered: bool) {
    tokio::time::timeout(Duration::from_secs(5), async {
        while tools.read().await.get(name).is_some() != registered {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("{name} registered: expected {registered}"));
}

#[tokio::test]
async fn web_search_follows_the_accounts() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = no_accounts(dir.path()).await;
    let tools = AccountTools {
        accounts: accounts.clone(),
        web_search: WebSearchConfig {
            enabled: true,
            provider: SearchProvider::Gemini,
            duckduckgo_fallback: false,
            ..WebSearchConfig::default()
        },
        #[cfg(feature = "firecrawl")]
        firecrawl: FirecrawlConfig::default(),
        env_overrides: HashMap::new(),
        env_provider: Arc::new(NoVariables),
    };
    let mut registry = ToolRegistry::new();
    tools.register(&mut registry);
    assert!(registry.get(WEB_SEARCH).is_none());
    let registry = Arc::new(tokio::sync::RwLock::new(registry));
    tools.follow_accounts(Arc::clone(&registry));

    let added = accounts
        .store()
        .add_account("gemini", NewAccount {
            key: Some(SecretString::from("gemini-key-added-later")),
            ..NewAccount::default()
        })
        .await
        .unwrap();
    accounts.rebuild("test").await;
    wait_for(&registry, WEB_SEARCH, true).await;
    wait_for(&registry, GENERATE_IMAGE, true).await;

    accounts
        .store()
        .remove_account("gemini", &added.id)
        .await
        .unwrap();
    accounts.rebuild("test").await;
    wait_for(&registry, WEB_SEARCH, false).await;
}
