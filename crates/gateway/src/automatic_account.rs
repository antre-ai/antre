//! The LLM provider key used by features that call a provider on their own:
//! voice and memory embeddings.

use {antre_accounts::AccountView, secrecy::SecretString};

/// A key and, when the account has its own, the endpoint it is for.
#[derive(Clone)]
pub(crate) struct AutomaticKey {
    pub key: SecretString,
    pub endpoint: Option<String>,
}

/// The first key Automatic would use for `provider`.
pub(crate) fn automatic_key(provider: &str) -> Option<AutomaticKey> {
    key_in(&antre_providers::account_store()?.view(), provider)
}

fn key_in(view: &AccountView, provider: &str) -> Option<AutomaticKey> {
    view.automatic(provider).into_iter().find_map(|found| {
        Some(AutomaticKey {
            key: found.key()?.clone(),
            endpoint: found.account.endpoint.clone(),
        })
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        antre_accounts::{AccountChange, AccountStore, NewAccount},
        secrecy::ExposeSecret,
    };

    #[tokio::test]
    async fn the_first_usable_account_answers() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        let store = AccountStore::open(pool, None, false).await.unwrap();
        assert!(key_in(&store.view(), "groq").is_none());

        for (slug, endpoint) in [("first", None), ("second", Some("https://proxy.test"))] {
            store
                .add_account("groq", NewAccount {
                    slug: Some(slug.into()),
                    key: Some(SecretString::from(format!("key-{slug}"))),
                    endpoint: endpoint.map(str::to_string),
                    ..NewAccount::default()
                })
                .await
                .unwrap();
        }
        let found = key_in(&store.view(), "groq").unwrap();
        assert_eq!(found.key.expose_secret(), "key-first");
        assert_eq!(found.endpoint, None);

        store
            .change_account("groq", "first", AccountChange {
                enabled: Some(false),
                ..AccountChange::default()
            })
            .await
            .unwrap();
        let found = key_in(&store.view(), "groq").unwrap();
        assert_eq!(found.key.expose_secret(), "key-second");
        assert_eq!(found.endpoint.as_deref(), Some("https://proxy.test"));
    }
}
