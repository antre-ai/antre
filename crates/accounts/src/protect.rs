//! Encryption of the secrets Antre stores.

use {
    async_trait::async_trait,
    secrecy::{ExposeSecret, SecretString},
};

use crate::{
    error::{Error, Result},
    model::Protection,
};

/// What the store needs from the vault.
#[async_trait]
pub trait SecretVault: Send + Sync {
    async fn is_unsealed(&self) -> bool;
    async fn encrypt(&self, plaintext: &str, context: &str) -> Result<String>;
    async fn decrypt(&self, ciphertext: &str, context: &str) -> Result<SecretString>;
}

#[cfg(any(feature = "vault", test))]
#[async_trait]
impl SecretVault for antre_vault::Vault {
    async fn is_unsealed(&self) -> bool {
        Self::is_unsealed(self).await
    }

    async fn encrypt(&self, plaintext: &str, context: &str) -> Result<String> {
        self.encrypt_string(plaintext, context)
            .await
            .map_err(vault_error)
    }

    async fn decrypt(&self, ciphertext: &str, context: &str) -> Result<SecretString> {
        self.decrypt_string(ciphertext, context)
            .await
            .map(SecretString::from)
            .map_err(vault_error)
    }
}

#[cfg(any(feature = "vault", test))]
fn vault_error(error: antre_vault::VaultError) -> Error {
    match error {
        antre_vault::VaultError::Sealed => Error::VaultLocked,
        other => Error::Vault(other.to_string()),
    }
}

/// Binds a ciphertext to its account, so it cannot be moved to another row.
fn context(account_id: &str) -> String {
    format!("provider-account:{account_id}")
}

/// A secret as written in the database.
pub(crate) struct Sealed {
    pub text: String,
    pub protection: Protection,
}

pub(crate) async fn seal(
    vault: Option<&dyn SecretVault>,
    encrypt: bool,
    account_id: &str,
    secret: &SecretString,
) -> Result<Sealed> {
    match vault {
        Some(vault) if encrypt => Ok(Sealed {
            text: vault
                .encrypt(secret.expose_secret(), &context(account_id))
                .await?,
            protection: Protection::Vault,
        }),
        _ => Ok(Sealed {
            text: secret.expose_secret().to_string(),
            protection: Protection::Plain,
        }),
    }
}

pub(crate) async fn open(
    vault: Option<&dyn SecretVault>,
    account_id: &str,
    sealed: &Sealed,
) -> Result<SecretString> {
    match sealed.protection {
        Protection::Plain => Ok(SecretString::from(sealed.text.clone())),
        Protection::Vault => {
            vault
                .ok_or(Error::VaultLocked)?
                .decrypt(&sealed.text, &context(account_id))
                .await
        },
    }
}
