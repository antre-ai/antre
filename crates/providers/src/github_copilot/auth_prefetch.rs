use {
    antre_oauth::{TokenKey, TokenStore},
    tracing::warn,
};

use super::provider::fetch_copilot_auth;

/// Exchange `key`'s GitHub token for a Copilot API token now, so the
/// endpoint metadata is cached before the first request.
pub async fn prefetch_api_token_metadata(
    client: &reqwest::Client,
    token_store: &TokenStore,
    key: &TokenKey,
) -> anyhow::Result<()> {
    if let Err(error) = token_store.delete(&key.sibling("github-copilot-api").storage_key()) {
        warn!(%error, "failed to delete cached github-copilot API token before prefetch");
    }
    fetch_copilot_auth(client, token_store, key)
        .await
        .map(|_| ())
}
