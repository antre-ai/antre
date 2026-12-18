//! The account store: one per process, over `antre.db`.

use std::{
    collections::{BTreeMap, HashMap},
    str::FromStr,
    sync::{
        Arc, RwLock,
        atomic::{AtomicBool, Ordering},
    },
};

use {
    antre_config::schema::{AccountUnavailable, AutomaticAccount, ProviderAlias},
    antre_oauth::OAuthTokens,
    secrecy::{ExposeSecret, SecretString},
    sqlx::{Row, Sqlite, SqliteConnection, SqlitePool, Transaction, sqlite::SqliteRow},
    time::OffsetDateTime,
    tokio::sync::Mutex,
};

use crate::{
    error::Result,
    model::{Account, Credential, Origin, Protection, ProviderSettings, from_text},
    protect::{self, Sealed, SecretVault},
    view::{AccountView, RemovedAccount, ResolvedAccount, Secret},
};

/// What the last match with the file and the environment found.
#[derive(Default)]
pub(crate) struct Sources {
    /// Values of referenced keys, by account id.
    pub keys: HashMap<String, SecretString>,
    /// Logins read from other tools' files, by account id.
    pub logins: HashMap<String, OAuthTokens>,
    pub allow_subscription_tokens: bool,
}

/// Cheap to clone; every clone shares the same view.
#[derive(Clone)]
pub struct AccountStore {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    pub pool: SqlitePool,
    pub vault: Option<Arc<dyn SecretVault>>,
    /// Whether secrets are written encrypted.
    pub encrypt: AtomicBool,
    pub sources: Mutex<Sources>,
    pub view: RwLock<Arc<AccountView>>,
    pub refreshing: Mutex<HashMap<String, Arc<Mutex<Option<i64>>>>>,
}

pub(crate) fn now_ms() -> i64 {
    i64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

impl std::fmt::Debug for AccountStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccountStore")
            .field("encrypt", &self.encrypts())
            .finish_non_exhaustive()
    }
}

impl AccountStore {
    /// Open the store and read the accounts. With `encrypt`, secrets are
    /// written with `vault`, and cannot be used while it is locked.
    pub async fn open(
        pool: SqlitePool,
        vault: Option<Arc<dyn SecretVault>>,
        encrypt: bool,
    ) -> Result<Self> {
        let store = Self {
            inner: Arc::new(Inner {
                pool,
                encrypt: AtomicBool::new(encrypt && vault.is_some()),
                vault,
                sources: Mutex::default(),
                view: RwLock::default(),
                refreshing: Mutex::default(),
            }),
        };
        store.reload().await?;
        Ok(store)
    }

    /// Every account as of the last change.
    #[must_use]
    pub fn view(&self) -> Arc<AccountView> {
        Arc::clone(&self.inner.view.read().unwrap_or_else(|e| e.into_inner()))
    }

    /// Read the database again: after another process wrote to it, or when
    /// the vault was locked or unlocked.
    pub async fn reload(&self) -> Result<()> {
        let sources = self.inner.sources.lock().await;
        self.reload_with(&sources).await
    }

    /// `sources` is borrowed from its lock, which orders the reloads.
    pub(crate) async fn reload_with(&self, sources: &Sources) -> Result<()> {
        let mut tx = self.inner.pool.begin().await?;
        let view = Arc::new(self.read_view(&mut tx, sources).await?);
        tx.commit().await?;
        *self.inner.view.write().unwrap_or_else(|e| e.into_inner()) = view;
        Ok(())
    }

    pub(crate) fn vault(&self) -> Option<&dyn SecretVault> {
        self.inner.vault.as_deref()
    }

    /// Whether secrets are written encrypted.
    #[must_use]
    pub fn encrypts(&self) -> bool {
        self.inner.encrypt.load(Ordering::Acquire)
    }

    /// Change how the next secrets are written: the vault was set up or
    /// turned off while running. The stored ones are rewritten by
    /// [`Self::protect_secrets`] and [`Self::decrypt_secrets`].
    pub fn set_encryption(&self, encrypt: bool) {
        self.inner
            .encrypt
            .store(encrypt && self.inner.vault.is_some(), Ordering::Release);
    }

    /// Whether new secrets can be written now.
    pub async fn can_write_secrets(&self) -> bool {
        match self.vault() {
            Some(vault) if self.encrypts() => vault.is_unsealed().await,
            _ => true,
        }
    }

    /// Start a write. The lock is taken at once, so a read made inside is
    /// still true when the write lands, and replaced secrets are wiped from
    /// the file's free pages.
    pub(crate) async fn write(&self) -> Result<Transaction<'static, Sqlite>> {
        let mut tx = self.inner.pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("PRAGMA secure_delete = ON")
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }

    pub(crate) async fn read_view(
        &self,
        conn: &mut SqliteConnection,
        sources: &Sources,
    ) -> Result<AccountView> {
        let mut view = AccountView::default();
        let accounts = read_accounts(conn).await?;
        view.providers = read_providers(conn).await?;
        view.aliases = read_aliases(conn).await?;

        for row in accounts {
            let account = row.account;
            if row.removed {
                view.removed.insert(account.id.clone(), RemovedAccount {
                    label: account.display_label().to_string(),
                    id: account.id,
                    provider: account.provider,
                });
                continue;
            }
            let (secret, missing) = self
                .read_secret(&account, row.sealed, row.revision, sources)
                .await;
            let unavailable = if !account.enabled {
                Some(AccountUnavailable::Disabled)
            } else if account.credential == Credential::SetupToken
                && !sources.allow_subscription_tokens
            {
                Some(AccountUnavailable::Ignored)
            } else {
                missing
            };
            view.accounts
                .entry(account.provider.clone())
                .or_default()
                .push(ResolvedAccount {
                    account,
                    unavailable,
                    secret,
                });
        }
        Ok(view)
    }

    async fn read_secret(
        &self,
        account: &Account,
        sealed: Option<Sealed>,
        revision: i64,
        sources: &Sources,
    ) -> (Option<Secret>, Option<AccountUnavailable>) {
        if account.credential == Credential::None {
            return (None, None);
        }
        let Some(sealed) = sealed else {
            let found = match account.credential {
                Credential::Oauth => sources.logins.get(&account.id).map(|tokens| Secret::Login {
                    tokens: tokens.clone(),
                    revision: 0,
                }),
                _ => sources.keys.get(&account.id).cloned().map(Secret::Key),
            };
            let missing = found.is_none().then_some(AccountUnavailable::Missing);
            return (found, missing);
        };
        let text = match protect::open(self.vault(), &account.id, &sealed).await {
            Ok(text) => text,
            Err(error) => {
                tracing::debug!(account = %account.id, %error, "provider account not readable");
                return (None, Some(AccountUnavailable::Locked));
            },
        };
        if account.credential != Credential::Oauth {
            return (Some(Secret::Key(text)), None);
        }
        match serde_json::from_str(text.expose_secret()) {
            Ok(tokens) => (Some(Secret::Login { tokens, revision }), None),
            Err(_) => {
                tracing::error!(account = %account.id, "stored login is not readable; log in again");
                (None, Some(AccountUnavailable::Missing))
            },
        }
    }
}

pub(crate) struct AccountRow {
    pub account: Account,
    pub removed: bool,
    pub sealed: Option<Sealed>,
    pub revision: i64,
}

fn account_row(row: &SqliteRow) -> Result<AccountRow> {
    let protection: Option<String> = row.try_get("protection")?;
    let protection = protection
        .as_deref()
        .map(Protection::from_str)
        .transpose()?;
    let secret: Option<String> = row.try_get("secret")?;
    Ok(AccountRow {
        account: Account {
            id: row.try_get("id")?,
            provider: row.try_get("provider_id")?,
            slug: row.try_get("slug")?,
            label: row.try_get("label")?,
            credential: Credential::from_str(row.try_get("credential")?)?,
            origin: Origin::from_str(row.try_get("origin")?)?,
            position: row.try_get("position")?,
            standby: row.try_get("standby")?,
            enabled: row.try_get("enabled")?,
            endpoint: row.try_get("endpoint")?,
            login: row.try_get("login")?,
            key_hint: row.try_get("key_hint")?,
            reference: row.try_get("reference")?,
            protection,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
        },
        removed: row.try_get::<Option<i64>, _>("removed_at")?.is_some(),
        sealed: secret
            .zip(protection)
            .map(|(text, protection)| Sealed { text, protection }),
        revision: row.try_get::<Option<i64>, _>("revision")?.unwrap_or(0),
    })
}

/// Every account row, live ones in order.
pub(crate) async fn read_accounts(conn: &mut SqliteConnection) -> Result<Vec<AccountRow>> {
    sqlx::query(
        "SELECT a.*, c.reference, c.secret, c.protection, c.revision
         FROM provider_accounts a LEFT JOIN provider_credentials c ON c.account_id = a.id
         ORDER BY a.provider_id, a.position, a.updated_at",
    )
    .fetch_all(conn)
    .await?
    .iter()
    .map(account_row)
    .collect()
}

async fn read_providers(conn: &mut SqliteConnection) -> Result<BTreeMap<String, ProviderSettings>> {
    let mut models: HashMap<String, Vec<String>> = HashMap::new();
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT provider_id, model FROM provider_models ORDER BY provider_id, position",
    )
    .fetch_all(&mut *conn)
    .await?;
    for (provider, model) in rows {
        models.entry(provider).or_default().push(model);
    }
    sqlx::query("SELECT * FROM providers WHERE removed_at IS NULL")
        .fetch_all(conn)
        .await?
        .iter()
        .map(|row| {
            let id: String = row.try_get("id")?;
            let automatic: AutomaticAccount = from_text(row.try_get("automatic")?)?;
            let wire_api: Option<String> = row.try_get("wire_api")?;
            let origin: String = row.try_get("origin")?;
            Ok((id.clone(), ProviderSettings {
                models: models.remove(&id).unwrap_or_default(),
                id,
                display_name: row.try_get("display_name")?,
                endpoint: row.try_get("endpoint")?,
                wire_api: wire_api.map(from_text).transpose()?,
                automatic,
                enabled: row.try_get("enabled")?,
                added_in_ui: origin == "ui",
            }))
        })
        .collect()
}

async fn read_aliases(conn: &mut SqliteConnection) -> Result<HashMap<String, ProviderAlias>> {
    let rows: Vec<(String, String, Option<String>)> =
        sqlx::query_as("SELECT old_provider, provider_id, account_id FROM provider_aliases")
            .fetch_all(&mut *conn)
            .await?;
    let mut aliases: HashMap<String, ProviderAlias> = rows
        .into_iter()
        .map(|(old, provider, account)| {
            (old, ProviderAlias {
                provider,
                account,
                models: HashMap::new(),
            })
        })
        .collect();
    let rows: Vec<(String, String, String)> =
        sqlx::query_as("SELECT old_provider, old_model, model FROM provider_model_aliases")
            .fetch_all(conn)
            .await?;
    for (old_provider, old_model, model) in rows {
        if let Some(alias) = aliases.get_mut(&old_provider) {
            alias.models.insert(old_model, model);
        }
    }
    Ok(aliases)
}
