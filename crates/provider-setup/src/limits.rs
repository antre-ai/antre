//! Account limits: kept in memory for the calls, stored to survive a
//! restart.

use {
    antre_accounts::{AccountStore, AccountView, StoredLimit},
    antre_agents::provider_accounts::{
        AccountLimit, restore_account_limits, set_account_limit_observer,
        set_account_limits_cleared_observer,
    },
    secrecy::ExposeSecret,
    time::OffsetDateTime,
    tokio::sync::mpsc,
};

const NANOS_PER_MS: i128 = 1_000_000;

pub(crate) fn unix_ms(instant: OffsetDateTime) -> i64 {
    i64::try_from(instant.unix_timestamp_nanos() / NANOS_PER_MS).unwrap_or(i64::MAX)
}

fn instant(unix_ms: i64) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(unix_ms) * NANOS_PER_MS).ok()
}

/// What the provider said, without the account's key some of them repeat.
pub(crate) fn safe_message(view: &AccountView, account_id: &str, message: &str) -> String {
    match view.by_id(account_id).and_then(|account| account.key()) {
        Some(key) if !key.expose_secret().is_empty() => {
            message.replace(key.expose_secret(), "[REDACTED]")
        },
        _ => message.to_string(),
    }
}

fn to_stored(limit: &AccountLimit) -> StoredLimit {
    StoredLimit {
        account_id: limit.account_id.clone(),
        kind: limit.kind,
        retry_at: unix_ms(limit.until),
        reset_known: limit.reset_known,
        reported_at: unix_ms(limit.reported_at),
        message: limit.message.clone(),
    }
}

fn from_stored(limit: StoredLimit) -> Option<AccountLimit> {
    Some(AccountLimit {
        until: instant(limit.retry_at)?,
        reported_at: instant(limit.reported_at)?,
        account_id: limit.account_id,
        kind: limit.kind,
        reset_known: limit.reset_known,
        message: limit.message,
    })
}

/// A change to write, in the order the calls made them.
enum Change {
    Record(StoredLimit),
    Clear(String),
}

/// Put the stored limits back, and store the next ones as they come, and
/// their end. A call that meets a limit only hands it over: a task does the
/// writing.
pub async fn keep_account_limits(store: &AccountStore) {
    match store.limits().await {
        Ok(stored) => {
            restore_account_limits(stored.into_iter().filter_map(from_stored).collect());
        },
        Err(error) => tracing::warn!(%error, "stored account limits not read"),
    }
    let (sender, mut receiver) = mpsc::unbounded_channel::<Change>();
    let recorded = sender.clone();
    set_account_limit_observer(Box::new(move |limit| {
        let _ = recorded.send(Change::Record(to_stored(limit)));
    }));
    set_account_limits_cleared_observer(Box::new(move |account_id| {
        let _ = sender.send(Change::Clear(account_id.to_string()));
    }));
    let store = store.clone();
    tokio::spawn(async move {
        while let Some(change) = receiver.recv().await {
            write(&store, change).await;
        }
    });
}

async fn write(store: &AccountStore, change: Change) {
    match change {
        Change::Record(mut limit) => {
            limit.message = safe_message(&store.view(), &limit.account_id, &limit.message);
            if let Err(error) = store.record_limit(&limit).await {
                tracing::warn!(account = %limit.account_id, %error, "account limit not stored");
            }
        },
        Change::Clear(account_id) => {
            if let Err(error) = store.clear_limits(&account_id).await {
                tracing::warn!(account = %account_id, %error, "account limits not cleared");
            }
        },
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::test_support::store,
        antre_accounts::{AccountLimitKind, NewAccount},
        antre_agents::provider_accounts::account_limits_of,
        secrecy::SecretString,
    };

    #[tokio::test]
    async fn stored_limits_are_put_back_at_startup() {
        let store = store().await;
        let account = store
            .add_account("openai", NewAccount {
                key: Some(SecretString::from("sk-limits-restored-000")),
                ..NewAccount::default()
            })
            .await
            .unwrap();
        let now = unix_ms(OffsetDateTime::now_utc());
        let limit = StoredLimit {
            account_id: account.id.clone(),
            kind: AccountLimitKind::QuotaWeekly,
            retry_at: now + 60_000,
            reset_known: true,
            reported_at: now,
            message: "used up".into(),
        };
        store.record_limit(&limit).await.unwrap();

        keep_account_limits(&store).await;

        let restored = account_limits_of(&account.id);
        assert_eq!(restored.len(), 1);
        assert_eq!(to_stored(&restored[0]), limit);
    }

    #[tokio::test]
    async fn a_cleared_account_loses_its_stored_limits() {
        let store = store().await;
        let account = store
            .add_account("openai", NewAccount {
                key: Some(SecretString::from("sk-limits-cleared-000")),
                ..NewAccount::default()
            })
            .await
            .unwrap();
        let now = unix_ms(OffsetDateTime::now_utc());
        write(
            &store,
            Change::Record(StoredLimit {
                account_id: account.id.clone(),
                kind: AccountLimitKind::QuotaWeekly,
                retry_at: now + 60_000,
                reset_known: true,
                reported_at: now,
                message: "used up".into(),
            }),
        )
        .await;
        assert_eq!(store.limits().await.unwrap().len(), 1);

        write(&store, Change::Clear(account.id.clone())).await;

        assert!(store.limits().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_key_repeated_by_the_provider_is_not_shown() {
        let store = store().await;
        let account = store
            .add_account("openai", NewAccount {
                key: Some(SecretString::from("sk-echoed-by-provider")),
                ..NewAccount::default()
            })
            .await
            .unwrap();
        let shown = safe_message(
            &store.view(),
            &account.id,
            "Incorrect key: sk-echoed-by-provider",
        );
        assert_eq!(shown, "Incorrect key: [REDACTED]");
    }
}
