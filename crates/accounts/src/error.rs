#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("account store: {0}")]
    Database(#[from] sqlx::Error),
    #[error("account migrations: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("account credential is unreadable: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{context}: {source}")]
    Io {
        context: String,
        source: std::io::Error,
    },
    #[error("vault: {0}")]
    Vault(String),
    #[error("the vault is locked: unlock it first")]
    VaultLocked,
    #[error("unknown account: {0}")]
    UnknownAccount(String),
    #[error("unknown provider: {0}")]
    UnknownProvider(String),
    /// Declared in a file or the environment, so it is changed there.
    #[error("account {account} is set by {reference}; change it there")]
    ReadOnly { account: String, reference: String },
    /// Another process refreshed the login first.
    #[error("the login of account {0} changed meanwhile")]
    StaleLogin(String),
    #[error("corrupt account record: {0}")]
    Corrupt(String),
    #[error("{0}")]
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, Error>;
