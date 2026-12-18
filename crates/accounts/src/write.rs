//! Changes made in the UI, by the CLI and by importers.

use std::collections::HashSet;

use {
    antre_config::{
        account_slug,
        schema::{AutomaticAccount, WireApi},
    },
    secrecy::{ExposeSecret, SecretString},
    sqlx::SqliteConnection,
};

use crate::{
    error::{Error, Result},
    model::{Account, CUSTOM_PREFIX, Credential, Origin, Protection, to_text},
    protect,
    sources::{free_slug, is_provider_id, key_credential, key_hint},
    store::{AccountStore, now_ms, read_accounts},
    sync::{
        ensure_provider, new_account_id, next_position, remove_account, reorder_all, set_positions,
    },
};

/// An account to add. Without a key it needs its own endpoint.
#[derive(Default)]
pub struct NewAccount {
    pub label: Option<String>,
    /// Wanted slug; made from the label when `None`.
    pub slug: Option<String>,
    pub key: Option<SecretString>,
    pub endpoint: Option<String>,
    pub standby: bool,
}

/// Fields to change; `None` keeps the current value.
#[derive(Default)]
pub struct AccountChange {
    /// Empty clears it.
    pub label: Option<String>,
    pub key: Option<SecretString>,
    /// Empty clears it.
    pub endpoint: Option<String>,
    pub enabled: Option<bool>,
    pub standby: Option<bool>,
}

/// Provider settings to change; `None` keeps the current value.
#[derive(Default)]
pub struct ProviderChange {
    /// Empty clears it.
    pub display_name: Option<String>,
    /// Empty clears it.
    pub endpoint: Option<String>,
    pub wire_api: Option<WireApi>,
    pub automatic: Option<AutomaticAccount>,
    pub enabled: Option<bool>,
    /// Preferred models, best first, without their provider.
    pub models: Option<Vec<String>>,
}

fn filled(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|text| !text.is_empty())
}

pub(crate) async fn taken_slugs(
    conn: &mut SqliteConnection,
    provider: &str,
) -> Result<HashSet<String>> {
    let slugs: Vec<String> = sqlx::query_scalar(
        "SELECT slug FROM provider_accounts WHERE provider_id = ? AND removed_at IS NULL",
    )
    .bind(provider)
    .fetch_all(conn)
    .await?;
    Ok(slugs.into_iter().collect())
}

/// One account row written by Antre, with its secret already sealed.
pub(crate) struct StoredRow<'a> {
    pub provider: &'a str,
    pub slug: &'a str,
    pub label: Option<&'a str>,
    pub credential: Credential,
    pub standby: bool,
    pub endpoint: Option<&'a str>,
    pub login: Option<&'a str>,
    pub key_hint: Option<String>,
}

pub(crate) async fn insert_ui_account(
    conn: &mut SqliteConnection,
    id: &str,
    row: StoredRow<'_>,
    now: i64,
) -> Result<()> {
    let position = next_position(conn, row.provider).await?;
    sqlx::query(
        "INSERT INTO provider_accounts
             (id, provider_id, slug, label, credential, origin, position, standby,
              endpoint, login, key_hint, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'ui', ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
    )
    .bind(id)
    .bind(row.provider)
    .bind(row.slug)
    .bind(row.label)
    .bind(row.credential.as_str())
    .bind(position)
    .bind(row.standby)
    .bind(row.endpoint)
    .bind(row.login)
    .bind(row.key_hint)
    .bind(now)
    .execute(conn)
    .await?;
    Ok(())
}

/// Store `sealed` as the account's credential. A new secret gets a new
/// revision, so a refresh started with the old one cannot overwrite it.
pub(crate) async fn put_secret(
    conn: &mut SqliteConnection,
    account_id: &str,
    credential: Credential,
    origin: Origin,
    sealed: &protect::Sealed,
    now: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO provider_credentials
             (account_id, credential, origin, secret, protection, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (account_id) DO UPDATE SET secret = ?4, protection = ?5,
             revision = revision + 1, updated_at = ?6",
    )
    .bind(account_id)
    .bind(credential.as_str())
    .bind(origin.as_str())
    .bind(&sealed.text)
    .bind(sealed.protection.as_str())
    .bind(now)
    .execute(conn)
    .await?;
    Ok(())
}

impl AccountStore {
    pub(crate) async fn finish(&self, tx: sqlx::Transaction<'static, sqlx::Sqlite>) -> Result<()> {
        tx.commit().await?;
        self.reload().await
    }

    /// The account `reference` (id or slug) names, if Antre may change it.
    pub(crate) async fn editable(
        &self,
        conn: &mut SqliteConnection,
        provider: &str,
        reference: &str,
    ) -> Result<Account> {
        let account = read_accounts(conn)
            .await?
            .into_iter()
            .filter(|row| !row.removed && row.account.provider == provider)
            .map(|row| row.account)
            .find(|account| account.id == reference || account.slug == reference)
            .ok_or_else(|| Error::UnknownAccount(reference.to_string()))?;
        if account.read_only() {
            return Err(Error::ReadOnly {
                reference: account
                    .reference
                    .clone()
                    .unwrap_or_else(|| format!("providers.{provider}.accounts.{}", account.slug)),
                account: account.slug,
            });
        }
        Ok(account)
    }

    fn account(&self, id: &str) -> Result<Account> {
        self.view()
            .by_id(id)
            .map(|resolved| resolved.account.clone())
            .ok_or_else(|| Error::UnknownAccount(id.to_string()))
    }

    /// Add an account. It goes after the ones of the file and the ones
    /// already added.
    pub async fn add_account(&self, provider: &str, new: NewAccount) -> Result<Account> {
        if !is_provider_id(provider) {
            return Err(Error::UnknownProvider(provider.to_string()));
        }
        let key = new
            .key
            .filter(|key| !key.expose_secret().trim().is_empty())
            .map(|key| SecretString::from(key.expose_secret().trim().to_string()));
        let endpoint = filled(new.endpoint.as_deref());
        if key.is_none() && endpoint.is_none() {
            return Err(Error::Invalid("an account needs an API key".into()));
        }
        let label = filled(new.label.as_deref());
        let id = new_account_id();
        let sealed = match &key {
            Some(key) => Some(protect::seal(self.vault(), self.inner.encrypt, &id, key).await?),
            None => None,
        };
        let credential = key.as_ref().map_or(Credential::None, key_credential);
        let now = now_ms();

        let mut tx = self.write().await?;
        ensure_provider(&mut tx, provider, false, now).await?;
        let taken = taken_slugs(&mut tx, provider).await?;
        let wanted = match filled(new.slug.as_deref()).or(label) {
            Some(name) => account_slug(name),
            None if taken.is_empty() => "default".to_string(),
            None => "account".to_string(),
        };
        let slug = free_slug(&wanted, &taken);
        insert_ui_account(
            &mut tx,
            &id,
            StoredRow {
                provider,
                slug: &slug,
                label,
                credential,
                standby: new.standby,
                endpoint,
                login: None,
                key_hint: key.as_ref().and_then(key_hint),
            },
            now,
        )
        .await?;
        if let Some(sealed) = &sealed {
            put_secret(&mut tx, &id, credential, Origin::Ui, sealed, now).await?;
        }
        self.keep_order(&mut tx).await?;
        self.finish(tx).await?;
        self.account(&id)
    }

    /// Standby accounts stay last, and file ones keep the file's order.
    pub(crate) async fn keep_order(&self, conn: &mut SqliteConnection) -> Result<()> {
        let declared: Vec<String> = self
            .view()
            .all()
            .filter(|resolved| resolved.account.read_only())
            .map(|resolved| resolved.account.id.clone())
            .collect();
        reorder_all(conn, &declared).await
    }

    /// Change an account added in the UI. A new key clears its limits.
    pub async fn change_account(
        &self,
        provider: &str,
        reference: &str,
        change: AccountChange,
    ) -> Result<Account> {
        let now = now_ms();
        let key = change
            .key
            .filter(|key| !key.expose_secret().trim().is_empty())
            .map(|key| SecretString::from(key.expose_secret().trim().to_string()));
        if key.is_some() && !self.can_write_secrets().await {
            return Err(Error::VaultLocked);
        }
        let mut tx = self.write().await?;
        let account = self.editable(&mut tx, provider, reference).await?;
        if let Some(key) = &key {
            if account.credential == Credential::Oauth {
                return Err(Error::Invalid(format!(
                    "account {} is a login, not an API key",
                    account.slug
                )));
            }
            let sealed = protect::seal(self.vault(), self.inner.encrypt, &account.id, key).await?;
            let credential = key_credential(key);
            sqlx::query(
                "UPDATE provider_accounts SET credential = ?, key_hint = ?, updated_at = ?
                 WHERE id = ?",
            )
            .bind(credential.as_str())
            .bind(key_hint(key))
            .bind(now)
            .bind(&account.id)
            .execute(&mut *tx)
            .await?;
            put_secret(&mut tx, &account.id, credential, Origin::Ui, &sealed, now).await?;
            sqlx::query("DELETE FROM provider_account_limits WHERE account_id = ?")
                .bind(&account.id)
                .execute(&mut *tx)
                .await?;
        }
        let label = match &change.label {
            Some(label) => filled(Some(label)).map(str::to_string),
            None => account.label.clone(),
        };
        let endpoint = match &change.endpoint {
            Some(endpoint) => filled(Some(endpoint)).map(str::to_string),
            None => account.endpoint.clone(),
        };
        if endpoint.is_none() && key.is_none() && account.credential == Credential::None {
            return Err(Error::Invalid("an account needs an API key".into()));
        }
        sqlx::query(
            "UPDATE provider_accounts SET label = ?, endpoint = ?, enabled = ?, standby = ?,
                 updated_at = ? WHERE id = ?",
        )
        .bind(label)
        .bind(endpoint)
        .bind(change.enabled.unwrap_or(account.enabled))
        .bind(change.standby.unwrap_or(account.standby))
        .bind(now)
        .bind(&account.id)
        .execute(&mut *tx)
        .await?;
        self.keep_order(&mut tx).await?;
        self.finish(tx).await?;
        self.account(&account.id)
    }

    /// Delete an account added in the UI, its credential and its limits.
    pub async fn remove_account(&self, provider: &str, reference: &str) -> Result<Account> {
        let mut tx = self.write().await?;
        let account = self.editable(&mut tx, provider, reference).await?;
        remove_account(&mut tx, &account.id, now_ms()).await?;
        self.finish(tx).await?;
        Ok(account)
    }

    /// Put a provider's accounts in the order of `references`. Accounts of
    /// the file stay first in the file's order and standby ones last.
    pub async fn reorder_accounts(&self, provider: &str, references: &[String]) -> Result<()> {
        let mut tx = self.write().await?;
        let accounts: Vec<Account> = read_accounts(&mut tx)
            .await?
            .into_iter()
            .filter(|row| !row.removed && row.account.provider == provider)
            .map(|row| row.account)
            .collect();
        let mut ids: Vec<String> = Vec::with_capacity(accounts.len());
        for reference in references {
            let account = accounts
                .iter()
                .find(|account| account.id == *reference || account.slug == *reference)
                .ok_or_else(|| Error::UnknownAccount(reference.clone()))?;
            if !ids.contains(&account.id) {
                ids.push(account.id.clone());
            }
        }
        for account in &accounts {
            if !ids.contains(&account.id) {
                ids.push(account.id.clone());
            }
        }
        set_positions(&mut tx, provider, &ids).await?;
        self.keep_order(&mut tx).await?;
        self.finish(tx).await
    }

    /// Change what the UI sets on a provider, creating its row if needed.
    pub async fn change_provider(&self, provider: &str, change: ProviderChange) -> Result<()> {
        if !is_provider_id(provider) {
            return Err(Error::UnknownProvider(provider.to_string()));
        }
        let now = now_ms();
        let mut tx = self.write().await?;
        ensure_provider(&mut tx, provider, false, now).await?;
        for (column, value) in [
            ("display_name", &change.display_name),
            ("endpoint", &change.endpoint),
        ] {
            if let Some(value) = value {
                sqlx::query(&format!("UPDATE providers SET {column} = ? WHERE id = ?"))
                    .bind(filled(Some(value)))
                    .bind(provider)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        sqlx::query(
            "UPDATE providers SET wire_api = COALESCE(?1, wire_api),
                 automatic = COALESCE(?2, automatic), enabled = COALESCE(?3, enabled),
                 updated_at = ?4 WHERE id = ?5",
        )
        .bind(change.wire_api.as_ref().map(to_text).transpose()?)
        .bind(change.automatic.as_ref().map(to_text).transpose()?)
        .bind(change.enabled)
        .bind(now)
        .bind(provider)
        .execute(&mut *tx)
        .await?;
        if let Some(models) = &change.models {
            put_models(&mut tx, provider, models).await?;
        }
        self.finish(tx).await
    }

    /// Add a custom provider reached at `endpoint`.
    pub async fn add_custom_provider(
        &self,
        id: &str,
        display_name: &str,
        endpoint: &str,
        wire_api: Option<WireApi>,
    ) -> Result<()> {
        if !is_provider_id(id) || !id.starts_with(CUSTOM_PREFIX) {
            return Err(Error::UnknownProvider(id.to_string()));
        }
        let mut tx = self.write().await?;
        insert_custom_provider(
            &mut tx,
            id,
            Some(display_name),
            endpoint,
            wire_api,
            now_ms(),
        )
        .await?;
        self.finish(tx).await
    }

    /// Delete everything the UI holds for a provider: its accounts, its
    /// settings, and the provider itself when it is a custom one.
    pub async fn remove_provider(&self, provider: &str) -> Result<()> {
        let now = now_ms();
        let mut tx = self.write().await?;
        for row in read_accounts(&mut tx).await? {
            let account = row.account;
            if !row.removed && account.provider == provider && account.origin == Origin::Ui {
                remove_account(&mut tx, &account.id, now).await?;
            }
        }
        sqlx::query("DELETE FROM provider_models WHERE provider_id = ?")
            .bind(provider)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE providers SET enabled = 0, updated_at = ?1,
                 endpoint = CASE origin WHEN 'ui' THEN endpoint END,
                 removed_at = CASE origin WHEN 'ui' THEN ?1 END
             WHERE id = ?2",
        )
        .bind(now)
        .bind(provider)
        .execute(&mut *tx)
        .await?;
        self.keep_order(&mut tx).await?;
        self.finish(tx).await
    }

    /// Write every stored secret the way the settings ask: encrypted after
    /// the vault is unlocked. Returns how many changed.
    pub async fn protect_secrets(&self) -> Result<usize> {
        if !self.inner.encrypt || !self.can_write_secrets().await {
            return Ok(0);
        }
        self.rewrite_secrets(Protection::Plain, true).await
    }

    /// Write every secret readable without the vault, before it is turned
    /// off. Fails when one cannot be read, and then changes nothing.
    pub async fn decrypt_secrets(&self) -> Result<usize> {
        self.rewrite_secrets(Protection::Vault, false).await
    }

    async fn rewrite_secrets(&self, from: Protection, encrypt: bool) -> Result<usize> {
        let mut tx = self.write().await?;
        let mut changed = 0;
        for row in read_accounts(&mut tx).await? {
            let Some(sealed) = row.sealed.filter(|sealed| sealed.protection == from) else {
                continue;
            };
            let id = &row.account.id;
            let secret = protect::open(self.vault(), id, &sealed).await?;
            let sealed = protect::seal(self.vault(), encrypt, id, &secret).await?;
            sqlx::query(
                "UPDATE provider_credentials SET secret = ?, protection = ? WHERE account_id = ?",
            )
            .bind(&sealed.text)
            .bind(sealed.protection.as_str())
            .bind(id)
            .execute(&mut *tx)
            .await?;
            changed += 1;
        }
        self.finish(tx).await?;
        Ok(changed)
    }
}

pub(crate) async fn insert_custom_provider(
    conn: &mut SqliteConnection,
    id: &str,
    display_name: Option<&str>,
    endpoint: &str,
    wire_api: Option<WireApi>,
    now: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO providers
             (id, kind, origin, display_name, endpoint, wire_api, created_at, updated_at)
         VALUES (?1, 'custom', 'ui', ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT (id) DO UPDATE SET display_name = ?2, endpoint = ?3,
             wire_api = COALESCE(?4, wire_api), enabled = 1, removed_at = NULL, updated_at = ?5",
    )
    .bind(id)
    .bind(filled(display_name))
    .bind(endpoint)
    .bind(wire_api.as_ref().map(to_text).transpose()?)
    .bind(now)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn put_models(
    conn: &mut SqliteConnection,
    provider: &str,
    models: &[String],
) -> Result<()> {
    sqlx::query("DELETE FROM provider_models WHERE provider_id = ?")
        .bind(provider)
        .execute(&mut *conn)
        .await?;
    let mut seen = HashSet::new();
    let names = models
        .iter()
        .map(|model| model.rsplit("::").next().unwrap_or(model).trim())
        .filter(|model| !model.is_empty() && seen.insert(model.to_string()));
    for (position, model) in (0_i64..).zip(names) {
        sqlx::query("INSERT INTO provider_models (provider_id, position, model) VALUES (?, ?, ?)")
            .bind(provider)
            .bind(position)
            .bind(model)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}
