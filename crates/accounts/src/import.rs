//! The one-time move of keys and logins from JSON files to the database.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use {
    antre_config::{
        account_slug,
        schema::{ProviderEntry, ProvidersConfig},
    },
    antre_oauth::{DEFAULT_ACCOUNT_ID, login_hint},
    secrecy::{ExposeSecret, SecretString},
    sqlx::SqliteConnection,
};

use crate::{
    error::{Error, Result},
    import_files::{self, FileProvider, Files, KEYS_FILE, LOGINS_FILE},
    logins::tokens_text,
    model::{CUSTOM_PREFIX, Credential, Origin},
    protect,
    sources::{free_slug, key_credential, key_hint},
    store::{AccountStore, now_ms, read_accounts},
    sync::{ensure_provider, new_account_id},
    write::{
        StoredRow, insert_custom_provider, insert_ui_account, put_models, put_secret, taken_slugs,
    },
};

/// Whose files are imported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportSource {
    /// This instance's: backed up, then emptied of what was imported.
    Own,
    /// Another config directory's, which another instance may use: read
    /// once and never changed.
    Shared,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImportReport {
    /// Accounts added; the ones already there are not counted.
    pub accounts: usize,
    pub backups: Vec<PathBuf>,
}

/// One secret to store, whatever file it came from.
struct Incoming<'a> {
    provider: &'a str,
    slug: String,
    label: Option<String>,
    credential: Credential,
    secret: SecretString,
    endpoint: Option<&'a str>,
    login: Option<String>,
    standby: bool,
}

fn has_credential(entry: &ProviderEntry) -> bool {
    let written = |secret: &Option<SecretString>| {
        secret
            .as_ref()
            .is_some_and(|value| !value.expose_secret().trim().is_empty())
    };
    written(&entry.api_key) || written(&entry.setup_token)
}

/// The label keeps an id that cannot be a slug.
fn slug_and_label(id: &str, label: Option<&String>) -> (String, Option<String>) {
    let slug = account_slug(id);
    let label = label
        .map(|label| label.trim().to_string())
        .filter(|label| !label.is_empty())
        .or_else(|| (slug != id && !id.trim().is_empty()).then(|| id.trim().to_string()));
    (slug, label)
}

fn incoming_keys<'a>(
    name: &'a str,
    provider: &'a FileProvider,
    entry: Option<&ProviderEntry>,
) -> Vec<Incoming<'a>> {
    let listed_in_file = entry.is_some_and(|entry| !entry.accounts.is_empty());
    let key_in_file = entry.is_some_and(has_credential);
    let mut out: Vec<Incoming<'a>> = Vec::new();
    for account in provider.accounts.iter().filter(|account| !account.oauth) {
        let Some(key) = import_files::written_key(account.api_key.as_ref()) else {
            continue;
        };
        let (slug, label) = slug_and_label(&account.id, account.label.as_ref());
        out.push(Incoming {
            provider: name,
            slug,
            label,
            credential: key_credential(&key),
            secret: key,
            endpoint: account.base_url.as_deref(),
            login: None,
            standby: listed_in_file,
        });
    }
    let single = import_files::written_key(provider.api_key.as_ref()).filter(|key| {
        !out.iter()
            .any(|known| known.secret.expose_secret() == key.expose_secret())
    });
    if let Some(key) = single {
        out.push(Incoming {
            provider: name,
            slug: DEFAULT_ACCOUNT_ID.to_string(),
            label: None,
            credential: key_credential(&key),
            secret: key,
            endpoint: None,
            login: None,
            standby: listed_in_file || key_in_file,
        });
    }
    out
}

fn incoming_logins<'a>(files: &'a Files, config: &ProvidersConfig) -> Result<Vec<Incoming<'a>>> {
    let mut out = Vec::new();
    for (key, tokens) in &files.logins {
        let provider = key.provider();
        if provider == "anthropic" {
            out.push(Incoming {
                provider,
                slug: "imported".to_string(),
                label: None,
                credential: Credential::SetupToken,
                secret: tokens.access_token.clone(),
                endpoint: None,
                login: None,
                standby: true,
            });
            continue;
        }
        let listed = files.providers.get(provider).and_then(|entry| {
            entry
                .accounts
                .iter()
                .find(|account| account.oauth && account.id == key.account_id())
        });
        let (slug, label) = slug_and_label(key.account_id(), listed.and_then(|a| a.label.as_ref()));
        let shadowed = files.providers.get(provider).is_some_and(|entry| {
            // Kimi Code calls with its key when it has one, unless the
            // login is listed as an account.
            listed.is_none() && import_files::written_key(entry.api_key.as_ref()).is_some()
        });
        let entry = config.get(provider);
        out.push(Incoming {
            provider,
            slug,
            label,
            credential: Credential::Oauth,
            secret: tokens_text(tokens)?,
            endpoint: None,
            login: listed
                .and_then(|account| account.login.clone())
                .or_else(|| login_hint(tokens)),
            standby: shadowed
                || entry.is_some_and(|entry| !entry.accounts.is_empty() || has_credential(entry)),
        });
    }
    Ok(out)
}

impl AccountStore {
    /// Move the LLM keys and logins of `dir`'s JSON files here. Does
    /// nothing when there are none. Call it before [`Self::sync`].
    ///
    /// The files are only touched once everything is stored and read back;
    /// an interrupted import runs again and adds nothing twice.
    pub async fn import_files(
        &self,
        dir: &Path,
        source: ImportSource,
        config: &ProvidersConfig,
    ) -> Result<ImportReport> {
        let source_name = dir.to_string_lossy().into_owned();
        if source == ImportSource::Shared && self.was_imported(&source_name).await? {
            return Ok(ImportReport::default());
        }
        let files = import_files::read_files(dir)?;
        if files.is_empty() {
            return Ok(ImportReport::default());
        }
        if !self.can_write_secrets().await {
            return Err(Error::VaultLocked);
        }
        let mut report = ImportReport::default();
        if source == ImportSource::Own {
            for name in [KEYS_FILE, LOGINS_FILE] {
                report
                    .backups
                    .extend(import_files::back_up(&dir.join(name))?);
            }
        }

        let now = now_ms();
        let mut tx = self.write().await?;
        for (name, provider) in &files.providers {
            let in_config = config.get(name);
            import_provider(&mut tx, name, provider, in_config, now).await?;
        }
        for account in files
            .providers
            .iter()
            .flat_map(|(name, provider)| incoming_keys(name, provider, config.get(name)))
            .chain(incoming_logins(&files, config)?)
        {
            if self.import_account(&mut tx, account, now).await? {
                report.accounts += 1;
            }
        }
        self.keep_order(&mut tx).await?;
        sqlx::query(
            "INSERT INTO provider_credential_imports (source, imported_at, accounts, backup_path)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (source) DO UPDATE SET imported_at = ?2, accounts = accounts + ?3,
                 backup_path = COALESCE(?4, backup_path)",
        )
        .bind(&source_name)
        .bind(now)
        .bind(i64::try_from(report.accounts).unwrap_or(i64::MAX))
        .bind(
            report
                .backups
                .first()
                .map(|path| path.to_string_lossy().into_owned()),
        )
        .execute(&mut *tx)
        .await?;
        self.finish(tx).await?;

        if source == ImportSource::Own {
            import_files::drop_llm_entries(dir)?;
        }
        tracing::info!(
            accounts = report.accounts,
            backups = report.backups.len(),
            dir = %dir.display(),
            "provider keys and logins moved to the database"
        );
        Ok(report)
    }

    async fn was_imported(&self, source: &str) -> Result<bool> {
        let found: Option<i64> =
            sqlx::query_scalar("SELECT 1 FROM provider_credential_imports WHERE source = ?")
                .bind(source)
                .fetch_optional(&self.inner.pool)
                .await?;
        Ok(found.is_some())
    }

    /// Store one secret, unless the provider already has it.
    async fn import_account(
        &self,
        conn: &mut SqliteConnection,
        incoming: Incoming<'_>,
        now: i64,
    ) -> Result<bool> {
        ensure_provider(conn, incoming.provider, false, now).await?;
        for row in read_accounts(conn).await? {
            let Some(sealed) = row.sealed.filter(|_| !row.removed) else {
                continue;
            };
            if row.account.provider == incoming.provider
                && row.account.credential == incoming.credential
            {
                let known = protect::open(self.vault(), &row.account.id, &sealed).await?;
                if known.expose_secret() == incoming.secret.expose_secret() {
                    return Ok(false);
                }
            }
        }
        let id = new_account_id();
        let taken: HashSet<String> = taken_slugs(conn, incoming.provider).await?;
        insert_ui_account(
            conn,
            &id,
            StoredRow {
                provider: incoming.provider,
                slug: &free_slug(&incoming.slug, &taken),
                label: incoming.label.as_deref(),
                credential: incoming.credential,
                standby: incoming.standby,
                endpoint: incoming.endpoint.filter(|url| !url.trim().is_empty()),
                login: incoming
                    .login
                    .as_deref()
                    .filter(|_| incoming.credential == Credential::Oauth),
                key_hint: (incoming.credential != Credential::Oauth)
                    .then(|| key_hint(&incoming.secret))
                    .flatten(),
            },
            now,
        )
        .await?;
        let sealed = protect::seal(self.vault(), self.inner.encrypt, &id, &incoming.secret).await?;
        put_secret(conn, &id, incoming.credential, Origin::Ui, &sealed, now).await?;

        let written: (String, String) = sqlx::query_as(
            "SELECT secret, protection FROM provider_credentials WHERE account_id = ?",
        )
        .bind(&id)
        .fetch_one(conn)
        .await?;
        let read_back = protect::open(self.vault(), &id, &protect::Sealed {
            text: written.0,
            protection: written.1.parse()?,
        })
        .await?;
        if read_back.expose_secret() != incoming.secret.expose_secret() {
            return Err(Error::Corrupt(format!(
                "the credential of {} was not written correctly; nothing was imported",
                incoming.provider
            )));
        }
        Ok(true)
    }
}

/// A provider's settings, without taking over values already in the store.
async fn import_provider(
    conn: &mut SqliteConnection,
    name: &str,
    provider: &FileProvider,
    in_config: Option<&ProviderEntry>,
    now: i64,
) -> Result<()> {
    let filled = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    let endpoint = filled(&provider.base_url);
    let display_name = filled(&provider.display_name);
    let exists: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM providers WHERE id = ? AND removed_at IS NULL")
            .bind(name)
            .fetch_optional(&mut *conn)
            .await?;
    let in_file_only = in_config.is_none_or(|entry| entry.base_url.is_none());
    match &endpoint {
        Some(endpoint) if name.starts_with(CUSTOM_PREFIX) && exists.is_none() && in_file_only => {
            insert_custom_provider(conn, name, display_name.as_deref(), endpoint, None, now)
                .await?;
        },
        _ => {
            ensure_provider(conn, name, false, now).await?;
            sqlx::query(
                "UPDATE providers SET endpoint = COALESCE(endpoint, ?),
                     display_name = COALESCE(display_name, ?) WHERE id = ?",
            )
            .bind(&endpoint)
            .bind(&display_name)
            .bind(name)
            .execute(&mut *conn)
            .await?;
        },
    }
    let has_models: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM provider_models WHERE provider_id = ? LIMIT 1")
            .bind(name)
            .fetch_optional(&mut *conn)
            .await?;
    let models = provider.models();
    if has_models.is_none() && !models.is_empty() {
        put_models(conn, name, &models).await?;
    }
    Ok(())
}
