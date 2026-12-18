#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    antre_accounts::LoginRecord,
    secrecy::{ExposeSecret, SecretString},
};

use super::*;

pub(crate) fn oauth_tokens(access: &str, expires_at: Option<u64>) -> OAuthTokens {
    OAuthTokens {
        access_token: SecretString::from(access.to_string()),
        refresh_token: Some(SecretString::from(format!("refresh-{access}"))),
        id_token: None,
        account_id: Some(format!("chatgpt-{access}")),
        expires_at,
    }
}

async fn empty_store() -> AccountStore {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .in_memory(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    antre_vault::run_migrations(&pool).await.unwrap();
    AccountStore::open(pool, None, false).await.unwrap()
}

/// A store with a login per `(label, access token, expiry)`, and their ids.
pub(crate) async fn logins(
    provider: &str,
    logins: &[(&str, &str, Option<u64>)],
) -> (AccountStore, Vec<String>) {
    let store = empty_store().await;
    let mut ids = Vec::new();
    for (label, access, expires_at) in logins {
        let record = LoginRecord {
            label: Some((*label).to_string()),
            login: Some(format!("{label}@example.com")),
            ..LoginRecord::default()
        };
        let account = store
            .record_login(provider, record, &oauth_tokens(access, *expires_at))
            .await
            .unwrap();
        ids.push(account.id);
    }
    (store, ids)
}

const PROVIDER: &str = "kimi-code";

fn login(store: &AccountStore, id: &str) -> Login {
    let mut login = Login::new(PROVIDER, Some(id), || None);
    login.set_account_store(store.clone());
    login
}

fn never_fresh(_: &OAuthTokens) -> bool {
    false
}

fn cause(error: &anyhow::Error) -> ProviderError {
    ProviderFailure::find(error).unwrap().error.clone()
}

#[tokio::test]
async fn a_refresh_is_saved_for_its_account_only() {
    let (store, ids) = logins(PROVIDER, &[("one", "a", None), ("two", "b", None)]).await;
    let renewed = login(&store, &ids[1])
        .fresh_tokens(never_fresh, |_| async { Ok(oauth_tokens("b2", None)) })
        .await
        .unwrap();
    assert_eq!(renewed.access_token.expose_secret(), "b2");
    let access = |id: &str| {
        let tokens = login(&store, id).tokens().unwrap();
        tokens.access_token.expose_secret().to_string()
    };
    assert_eq!([access(&ids[0]), access(&ids[1])], ["a", "b2"]);
}

#[tokio::test]
async fn login_failures_say_whether_another_account_may_do() {
    let (store, ids) = logins(PROVIDER, &[("one", "a", None)]).await;
    let one = login(&store, &ids[0]);

    let unknown = login(&store, "acc_unknown")
        .fresh_tokens(never_fresh, |tokens| async { Ok(tokens) })
        .await
        .unwrap_err();
    assert_eq!(cause(&unknown), ProviderError::Auth);
    assert!(unknown.to_string().contains("not logged in"), "{unknown}");

    let expired = one
        .fresh_tokens(never_fresh, |_| async { Err(Login::expired(PROVIDER)) })
        .await
        .unwrap_err();
    assert_eq!(cause(&expired), ProviderError::Auth);

    let unreachable = one
        .fresh_tokens(never_fresh, |_| async {
            reqwest::get("http://127.0.0.1:1/token").await?;
            anyhow::bail!("nothing listens there")
        })
        .await
        .unwrap_err();
    assert_eq!(cause(&unreachable), ProviderError::Network);
}

#[test]
fn slugs_name_the_token_file_and_ids_the_store() {
    let file = Login::new(PROVIDER, Some("work"), || None);
    assert_eq!(file.id(), "kimi-code/work");
    assert!(matches!(file.source, Source::File { .. }));
    let stored = Login::new(PROVIDER, Some("acc_1"), || None);
    assert_eq!(stored.id(), "acc_1");
    assert!(matches!(stored.source, Source::Account { .. }));
}

#[tokio::test]
async fn a_refused_renewal_does_not_show_the_token() {
    let (store, ids) = logins(PROVIDER, &[("one", "opaque-access", None)]).await;
    let error = login(&store, &ids[0])
        .fresh_tokens(never_fresh, |tokens| async move {
            let sent = tokens.refresh_token.unwrap();
            anyhow::bail!("unknown token {}", sent.expose_secret())
        })
        .await
        .unwrap_err();
    assert_eq!(error.to_string(), "unknown token [REDACTED]");
}
