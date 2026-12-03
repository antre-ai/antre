//! Registry client: fetches the signed index and release archives, hands
//! them to `antre_mods` for verification, and installs what passes.
//! Every refusal (bad signature, tampered archive, rollback, stale index)
//! comes back as a `FORBIDDEN` error with the reason.

use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};

use {
    antre_config::schema::ModsRegistryConfig,
    antre_mods::{
        ModId,
        distribution::{
            index::Index,
            verify::{self, Signatures, TrustPolicy},
        },
        service::{ExpectedRelease, RegistryEntryView, require_fresh},
        state::ModSource,
    },
    serde_json::Value,
    time::OffsetDateTime,
    tracing::{info, warn},
};

use crate::{
    mods::{self, ModsApiError, ModsErrorKind},
    state::GatewayState,
};

static CONFIG: OnceLock<ModsRegistryConfig> = OnceLock::new();

const MAX_INDEX_BYTES: usize = 8 * 1024 * 1024;
const MAX_SIGNATURE_BYTES: usize = 256 * 1024;
const MAX_ARCHIVE_BYTES: usize = 80 * 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(60);

/// Remember `[mods.registry]` (set once at startup).
pub fn configure(config: &ModsRegistryConfig) {
    let _ = CONFIG.set(config.clone());
}

fn config() -> Result<ModsRegistryConfig, ModsApiError> {
    let config = CONFIG.get().cloned().unwrap_or_default();
    if !config.enabled {
        return Err(ModsApiError {
            kind: ModsErrorKind::Unavailable,
            message: "the mod registry is disabled ([mods.registry] enabled = false)".into(),
        });
    }
    if !config.url.starts_with("https://") {
        return Err(ModsApiError {
            kind: ModsErrorKind::BadRequest,
            message: "[mods.registry] url must be https://".into(),
        });
    }
    Ok(config)
}

fn unavailable(message: String) -> ModsApiError {
    ModsApiError {
        kind: ModsErrorKind::Unavailable,
        message,
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5))
        .https_only(true)
        .build()
        .unwrap_or_default()
}

/// GET `url` with a size cap. `Ok(None)` on 404 (an absent signature).
async fn fetch(
    client: &reqwest::Client,
    url: &str,
    cap: usize,
) -> Result<Option<Vec<u8>>, ModsApiError> {
    if !url.starts_with("https://") {
        return Err(unavailable(format!("refusing a non-https URL: {url}")));
    }
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|error| unavailable(format!("cannot reach {url}: {error}")))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(unavailable(format!("{url} answered {}", response.status())));
    }
    if response
        .content_length()
        .is_some_and(|length| length > cap as u64)
    {
        return Err(unavailable(format!("{url} is larger than {cap} bytes")));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| unavailable(format!("reading {url}: {error}")))?
    {
        if body.len() + chunk.len() > cap {
            return Err(unavailable(format!("{url} is larger than {cap} bytes")));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Some(body))
}

async fn fetch_text(
    client: &reqwest::Client,
    url: &str,
    cap: usize,
) -> Result<Option<String>, ModsApiError> {
    fetch(client, url, cap)
        .await?
        .map(|bytes| {
            String::from_utf8(bytes).map_err(|_| unavailable(format!("{url} is not UTF-8")))
        })
        .transpose()
}

async fn fetch_signatures(client: &reqwest::Client, url: &str) -> Result<Signatures, ModsApiError> {
    let (bundle_url, minisig_url) = (format!("{url}.sigstore.json"), format!("{url}.minisig"));
    let (sigstore, minisign) = tokio::join!(
        fetch_text(client, &bundle_url, MAX_SIGNATURE_BYTES),
        fetch_text(client, &minisig_url, MAX_SIGNATURE_BYTES),
    );
    Ok(Signatures {
        sigstore: sigstore?,
        minisign: minisign?,
    })
}

fn policy() -> Result<TrustPolicy, ModsApiError> {
    TrustPolicy::production().map_err(ModsApiError::from)
}

/// Fetch and accept the current index (signature and rollback checked).
async fn load_index(client: &reqwest::Client) -> Result<(Index, String), ModsApiError> {
    let base = config()?.url.trim_end_matches('/').to_string();
    let url = format!("{base}/index.toml");
    let text = fetch_text(client, &url, MAX_INDEX_BYTES)
        .await?
        .ok_or_else(|| unavailable(format!("{url} not found")))?;
    let signatures = fetch_signatures(client, &url).await?;
    let policy = policy()?;
    let index = mods::blocking(move |service| {
        service.accept_index(&policy, &text, &signatures, OffsetDateTime::now_utc())
    })
    .await?;
    Ok((index, base))
}

/// `mods.registry.list`.
pub async fn list() -> Result<Value, ModsApiError> {
    let (index, base) = load_index(&client()).await?;
    let entries: Vec<RegistryEntryView> = index.mods.iter().map(RegistryEntryView::from).collect();
    let expires = index
        .expires
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default();
    Ok(serde_json::json!({
        "index": {
            "url": base,
            "serial": index.serial,
            "expires": expires,
            "stale": index.is_stale(OffsetDateTime::now_utc()),
        },
        "mods": entries,
    }))
}

/// `mods.updates.check`.
pub async fn check_updates() -> Result<Value, ModsApiError> {
    let (index, _) = load_index(&client()).await?;
    let updates = mods::blocking(move |service| Ok(service.updates(&index))).await?;
    Ok(serde_json::json!({ "updates": updates }))
}

/// `mods.registry.install`: install `id` at `version` (latest when `None`).
/// Installs grant nothing: the mod waits for a person's consent.
pub async fn install(
    state: &Arc<GatewayState>,
    id: &str,
    version: Option<&str>,
) -> Result<Value, ModsApiError> {
    let id = mods::parse_id(id)?;
    let client = client();
    let (index, base) = load_index(&client).await?;
    require_fresh(&index, OffsetDateTime::now_utc()).map_err(ModsApiError::from)?;
    let entry = index.entry(&id).cloned().ok_or_else(|| ModsApiError {
        kind: ModsErrorKind::NotFound,
        message: format!("{id} is not in the registry"),
    })?;
    let release = match version {
        Some(version) => entry.release(version),
        None => entry.latest(),
    }
    .cloned()
    .ok_or_else(|| ModsApiError {
        kind: ModsErrorKind::NotFound,
        message: format!("{id} has no such release"),
    })?;
    let archive = fetch(&client, &release.url, MAX_ARCHIVE_BYTES)
        .await?
        .ok_or_else(|| unavailable(format!("{} not found", release.url)))?;
    let signatures = fetch_signatures(&client, &release.url).await?;
    let policy = policy()?;
    let expected = ExpectedRelease::of(&entry, &release);
    let outcome = mods::blocking(move |service| {
        let verified = verify::verify_release(&policy, &entry, &release, &archive, &signatures)?;
        service.install_release(&base, &archive, &expected, verified)
    })
    .await
    .inspect_err(|error| warn!(mod_id = %id, %error, "registry install refused"))?;
    info!(mod_id = %id, "mod installed from the registry");
    mods::after_change(state).await;
    serde_json::to_value(outcome).map_err(|error| ModsApiError {
        kind: ModsErrorKind::Internal,
        message: error.to_string(),
    })
}

/// `mods.update`: move a registry mod to its latest release. The update
/// applies at once only when it fits the grant and keeps the signer.
pub async fn update(state: &Arc<GatewayState>, id: &str) -> Result<Value, ModsApiError> {
    let parsed: ModId = mods::parse_id(id)?;
    let source = mods::blocking(move |service| service.installed_source(&parsed)).await?;
    if !matches!(source, ModSource::Registry { .. }) {
        return Err(ModsApiError {
            kind: ModsErrorKind::BadRequest,
            message: "only mods installed from the registry update from it; reinstall a local folder instead".into(),
        });
    }
    install(state, id, None).await
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn non_https_urls_are_refused_before_any_request() {
        let error = fetch(&client(), "http://example.org/index.toml", 10)
            .await
            .unwrap_err();
        assert!(error.message.contains("non-https"));
    }
}
