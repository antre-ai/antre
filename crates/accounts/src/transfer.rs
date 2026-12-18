//! Credentials in a copy of the database meant for another machine.

use sqlx::SqliteConnection;

use crate::{
    error::Result,
    model::Protection,
    protect::{self, SecretVault},
    store::read_accounts,
};

/// Write the copy's encrypted credentials in clear, since the vault that
/// opens them stays behind. The ones `vault` cannot open now are deleted
/// from the copy and returned as `provider/slug`.
pub async fn open_credentials(
    conn: &mut SqliteConnection,
    vault: Option<&dyn SecretVault>,
) -> Result<Vec<String>> {
    let mut left_out = Vec::new();
    for row in read_accounts(conn).await? {
        let account = row.account;
        let Some(sealed) = row
            .sealed
            .filter(|sealed| sealed.protection == Protection::Vault)
        else {
            continue;
        };
        match protect::open(vault, &account.id, &sealed).await {
            Ok(secret) => {
                let plain = protect::seal(None, false, &account.id, &secret).await?;
                sqlx::query(
                    "UPDATE provider_credentials SET secret = ?, protection = ?
                     WHERE account_id = ?",
                )
                .bind(&plain.text)
                .bind(plain.protection.as_str())
                .bind(&account.id)
                .execute(&mut *conn)
                .await?;
            },
            Err(error) => {
                tracing::warn!(
                    provider = %account.provider,
                    account = %account.slug,
                    %error,
                    "credential left out of the copy"
                );
                sqlx::query("DELETE FROM provider_credentials WHERE account_id = ?")
                    .bind(&account.id)
                    .execute(&mut *conn)
                    .await?;
                left_out.push(format!("{}/{}", account.provider, account.slug));
            },
        }
    }
    Ok(left_out)
}
