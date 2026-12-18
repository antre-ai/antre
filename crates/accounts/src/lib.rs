//! Provider accounts: the only place Antre keeps an LLM provider credential.
//!
//! A provider says where to call, an account says as whom. Accounts written
//! in `antre.toml` or found in the environment are matched at every start and
//! only referenced; the ones added in the UI, and every OAuth login, keep
//! their secret here. See `docs/src/providers.md`.

mod config_view;
mod error;
mod import;
mod import_files;
mod limits;
mod logins;
mod model;
mod protect;
mod sources;
mod store;
mod sync;
mod transfer;
mod view;
mod write;

#[cfg(test)]
mod tests;

pub use {
    antre_common::AccountLimitKind,
    error::{Error, Result},
    import::{ImportReport, ImportSource},
    import_files::is_llm_provider_entry,
    limits::StoredLimit,
    logins::LoginRecord,
    model::{Account, Credential, Origin, Protection, ProviderSettings},
    protect::SecretVault,
    sources::{EnvVariable, ExternalLogin, SyncInput, is_subscription_token},
    store::AccountStore,
    transfer::open_credentials,
    view::{AccountChoice, AccountView, RemovedAccount, ResolvedAccount},
    write::{AccountChange, NewAccount, ProviderChange},
};

/// Apply this crate's migrations. They come first in `antre.db`: SQLite
/// refuses writes to a table whose foreign key names a missing one.
pub async fn run_migrations(pool: &sqlx::SqlitePool) -> Result<()> {
    sqlx::migrate!("./migrations")
        .set_ignore_missing(true)
        .run(pool)
        .await?;
    Ok(())
}
