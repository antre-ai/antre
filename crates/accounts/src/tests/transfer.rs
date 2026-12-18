use std::{collections::HashMap, sync::Arc};

use {
    antre_config::schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    antre_vault::Vault,
    secrecy::SecretString,
};

use {
    super::store::pool,
    crate::{AccountStore, NewAccount, SecretVault, SyncInput, open_credentials},
};

const KEY: &str = "sk-transfer-0123456789abcd";

fn new(label: &str) -> NewAccount {
    NewAccount {
        label: Some(label.into()),
        key: Some(SecretString::from(format!("{KEY}-{label}"))),
        ..NewAccount::default()
    }
}

#[tokio::test]
async fn a_preview_lists_declared_accounts_and_writes_nothing() {
    let store = AccountStore::open(pool().await, None, false).await.unwrap();
    store.add_account("zai", new("mine")).await.unwrap();
    let providers = ProvidersConfig {
        providers: HashMap::from([("zai".to_string(), ProviderEntry {
            accounts: vec![ProviderAccount {
                id: "work".into(),
                api_key: Some(SecretString::from(KEY.to_string())),
                ..ProviderAccount::default()
            }],
            ..ProviderEntry::default()
        })]),
        ..ProvidersConfig::default()
    };

    let view = store
        .preview(SyncInput {
            providers: &providers,
            env: Vec::new(),
            external: Vec::new(),
            complete: true,
        })
        .await
        .unwrap();

    let slugs: Vec<&str> = view
        .of("zai")
        .iter()
        .map(|resolved| resolved.account.slug.as_str())
        .collect();
    assert_eq!(slugs, ["work", "mine"]);
    assert!(view.of("zai").iter().all(|found| found.key().is_some()));
    store.reload().await.unwrap();
    assert_eq!(store.view().of("zai").len(), 1);
}

#[tokio::test]
async fn a_copy_gets_its_credentials_in_clear_or_not_at_all() {
    let pool = pool().await;
    let vault = Arc::new(Vault::new(pool.clone()).await.unwrap());
    vault.initialize("password").await.unwrap();
    let store = AccountStore::open(
        pool.clone(),
        Some(Arc::clone(&vault) as Arc<dyn SecretVault>),
        true,
    )
    .await
    .unwrap();
    store.add_account("zai", new("first")).await.unwrap();

    let mut conn = pool.acquire().await.unwrap();
    let left_out = open_credentials(&mut conn, Some(vault.as_ref()))
        .await
        .unwrap();
    assert!(left_out.is_empty());
    let secret: String = sqlx::query_scalar("SELECT secret FROM provider_credentials")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert_eq!(secret, format!("{KEY}-first"));
    drop(conn);

    store.add_account("zai", new("second")).await.unwrap();
    vault.seal().await;
    let mut conn = pool.acquire().await.unwrap();
    let left_out = open_credentials(&mut conn, Some(vault.as_ref()))
        .await
        .unwrap();
    assert_eq!(left_out, ["zai/second"]);
    let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM provider_credentials")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert_eq!(kept, 1);
}
