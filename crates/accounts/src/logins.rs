//! OAuth logins: recording one, and refreshing its tokens safely.

use std::{collections::HashSet, future::Future, sync::Arc};

use {
    antre_config::account_slug,
    antre_oauth::{OAuthTokens, login_hint},
    secrecy::SecretString,
};

use crate::{
    error::{Error, Result},
    model::{Account, Credential, Origin},
    protect,
    store::{AccountStore, now_ms, read_accounts},
    sync::{ensure_provider, new_account_id},
    write::{StoredRow, insert_ui_account, put_secret, taken_slugs},
};

/// A finished login to store.
#[derive(Default)]
pub struct LoginRecord {
    /// The account that logged in again (id or slug); a new one when `None`.
    pub account: Option<String>,
    pub label: Option<String>,
    /// Who it belongs to; read from the tokens when `None`.
    pub login: Option<String>,
    pub standby: bool,
}

pub(crate) fn tokens_text(tokens: &OAuthTokens) -> Result<SecretString> {
    Ok(SecretString::from(serde_json::to_string(tokens)?))
}

impl AccountStore {
    /// Store a finished login, as a new account or over the tokens of the
    /// one that logged in again.
    pub async fn record_login(
        &self,
        provider: &str,
        record: LoginRecord,
        tokens: &OAuthTokens,
    ) -> Result<Account> {
        let now = now_ms();
        let text = tokens_text(tokens)?;
        let login = record.login.or_else(|| login_hint(tokens));
        let label = record
            .label
            .as_deref()
            .map(str::trim)
            .filter(|label| !label.is_empty());
        let mut tx = self.write().await?;
        ensure_provider(&mut tx, provider, false, now).await?;
        let id = match &record.account {
            Some(reference) => {
                let account = read_accounts(&mut tx)
                    .await?
                    .into_iter()
                    .filter(|row| !row.removed && row.account.provider == provider)
                    .map(|row| row.account)
                    .find(|account| account.id == *reference || account.slug == *reference)
                    .ok_or_else(|| Error::UnknownAccount(reference.clone()))?;
                if account.credential != Credential::Oauth || account.origin == Origin::External {
                    return Err(Error::Invalid(format!(
                        "account {} is not a login made here",
                        account.slug
                    )));
                }
                // The label of a file account is the file's.
                let label = label.filter(|_| account.origin == Origin::Ui);
                sqlx::query(
                    "UPDATE provider_accounts SET login = COALESCE(?, login),
                         label = COALESCE(?, label), updated_at = ? WHERE id = ?",
                )
                .bind(&login)
                .bind(label)
                .bind(now)
                .bind(&account.id)
                .execute(&mut *tx)
                .await?;
                sqlx::query("DELETE FROM provider_account_limits WHERE account_id = ?")
                    .bind(&account.id)
                    .execute(&mut *tx)
                    .await?;
                let sealed =
                    protect::seal(self.vault(), self.inner.encrypt, &account.id, &text).await?;
                put_secret(
                    &mut tx,
                    &account.id,
                    Credential::Oauth,
                    account.origin,
                    &sealed,
                    now,
                )
                .await?;
                account.id
            },
            None => {
                let id = new_account_id();
                let sealed = protect::seal(self.vault(), self.inner.encrypt, &id, &text).await?;
                let taken: HashSet<String> = taken_slugs(&mut tx, provider).await?;
                let wanted = match label {
                    Some(label) => account_slug(label),
                    None if taken.is_empty() => "default".to_string(),
                    None => "account".to_string(),
                };
                let slug = crate::sources::free_slug(&wanted, &taken);
                insert_ui_account(
                    &mut tx,
                    &id,
                    StoredRow {
                        provider,
                        slug: &slug,
                        label,
                        credential: Credential::Oauth,
                        standby: record.standby,
                        endpoint: None,
                        login: login.as_deref(),
                        key_hint: None,
                    },
                    now,
                )
                .await?;
                put_secret(&mut tx, &id, Credential::Oauth, Origin::Ui, &sealed, now).await?;
                id
            },
        };
        self.keep_order(&mut tx).await?;
        self.finish(tx).await?;
        self.view()
            .by_id(&id)
            .map(|resolved| resolved.account.clone())
            .ok_or(Error::UnknownAccount(id))
    }

    /// Forget a login's tokens; the account stays, to log in again.
    pub async fn log_out(&self, account_id: &str) -> Result<()> {
        let mut tx = self.write().await?;
        sqlx::query(
            "DELETE FROM provider_credentials WHERE account_id = ? AND credential = 'oauth'
                 AND secret IS NOT NULL",
        )
        .bind(account_id)
        .execute(&mut *tx)
        .await?;
        self.finish(tx).await
    }

    /// Tokens that `is_fresh` accepts, refreshed with `refresh` if needed.
    ///
    /// One refresh runs at a time per account, and the database is read
    /// again first, as the CLI or another task may have done it: providers
    /// cancel a refresh token once it is used. A login that could not be
    /// saved (vault locked) is not refreshed, or it would be lost.
    pub async fn fresh_tokens<Fresh, Refresh, Refreshed>(
        &self,
        account_id: &str,
        is_fresh: Fresh,
        refresh: Refresh,
    ) -> Result<OAuthTokens>
    where
        Fresh: Fn(&OAuthTokens) -> bool + Send,
        Refresh: FnOnce(OAuthTokens) -> Refreshed + Send,
        Refreshed: Future<Output = std::result::Result<OAuthTokens, String>> + Send,
    {
        let missing = || Error::UnknownAccount(account_id.to_string());
        let (tokens, _) = self.view().login_tokens(account_id).ok_or_else(missing)?;
        if is_fresh(&tokens) {
            return Ok(tokens);
        }
        let turn = Arc::clone(
            self.inner
                .refreshing
                .lock()
                .await
                .entry(account_id.to_string())
                .or_default(),
        );
        let mut last_refresh = turn.lock().await;
        self.reload().await?;
        let (tokens, revision) = self.view().login_tokens(account_id).ok_or_else(missing)?;
        if is_fresh(&tokens) {
            return Ok(tokens);
        }
        let account = self
            .view()
            .by_id(account_id)
            .map(|resolved| resolved.account.clone())
            .ok_or_else(missing)?;
        if account.origin == Origin::External {
            return Err(Error::Invalid(format!(
                "the login read from {} has expired; use the tool that made it, or log in here",
                account.reference.unwrap_or_default()
            )));
        }
        if !self.can_write_secrets().await {
            return Err(Error::VaultLocked);
        }
        let refreshed = refresh(tokens).await.map_err(Error::Invalid)?;
        let saved = self.save_tokens(&account, &refreshed, revision).await;
        if let Err(Error::StaleLogin(_)) = saved {
            self.reload().await?;
            return self
                .view()
                .login_tokens(account_id)
                .map(|(tokens, _)| tokens)
                .ok_or_else(missing);
        }
        saved?;
        *last_refresh = Some(now_ms());
        Ok(refreshed)
    }

    async fn save_tokens(
        &self,
        account: &Account,
        tokens: &OAuthTokens,
        revision: i64,
    ) -> Result<()> {
        let text = tokens_text(tokens)?;
        let sealed = protect::seal(self.vault(), self.inner.encrypt, &account.id, &text).await?;
        let mut tx = self.write().await?;
        let written = sqlx::query(
            "UPDATE provider_credentials SET secret = ?, protection = ?,
                 revision = revision + 1, updated_at = ?
             WHERE account_id = ? AND revision = ? AND secret IS NOT NULL",
        )
        .bind(&sealed.text)
        .bind(sealed.protection.as_str())
        .bind(now_ms())
        .bind(&account.id)
        .bind(revision)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if written == 0 {
            return Err(Error::StaleLogin(account.slug.clone()));
        }
        self.finish(tx).await
    }
}
