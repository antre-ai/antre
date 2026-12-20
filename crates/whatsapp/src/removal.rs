//! Removal of an account: unlink the device, then delete its keys.

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use {
    async_trait::async_trait, serde::Deserialize, tokio::time::timeout, tracing::instrument,
    wacore::iq::devices::RemoveCompanionDeviceSpec,
};

use antre_channels::{
    RemovalWarning, Result as ChannelResult,
    account_files::{account_folder, erase, folder_holds},
};

use crate::{config::WhatsAppAccountConfig, connection::Connection};

/// Short, since the user waits for the answer.
const SIGN_OUT_LIMIT: Duration = Duration::from_secs(3);

fn default_folder(data_dir: &Path, account_id: &str) -> ChannelResult<PathBuf> {
    account_folder(&data_dir.join("whatsapp"), account_id)
}

/// Where the keys of an account are: `<data_dir>/whatsapp/<account_id>/`, or
/// the `store_path` of its settings.
pub(crate) fn store_folder(
    data_dir: &Path,
    account_id: &str,
    config: &WhatsAppAccountConfig,
) -> ChannelResult<PathBuf> {
    match &config.store_path {
        Some(chosen) => Ok(chosen.clone()),
        None => default_folder(data_dir, account_id),
    }
}

/// The same for an account that is not running. Settings that cannot be read are
/// those of an account that never started: its keys can only be in the default
/// folder.
pub(crate) fn saved_folder(
    data_dir: &Path,
    account_id: &str,
    settings: &serde_json::Value,
) -> Option<PathBuf> {
    let config = WhatsAppAccountConfig::deserialize(settings).unwrap_or_default();
    store_folder(data_dir, account_id, &config).ok()
}

/// The link of an account with the phone that scanned the QR code.
#[async_trait]
pub(crate) trait LinkedDevice: Sync {
    fn is_linked(&self) -> bool;

    async fn unlink(&self) -> Result<(), String>;
}

#[async_trait]
impl LinkedDevice for Connection {
    fn is_linked(&self) -> bool {
        self.client.get_pn().is_some() && !self.link.is_logged_out()
    }

    /// `Client::logout` is not used: it hides the failure of this request.
    async fn unlink(&self) -> Result<(), String> {
        if !self.client.is_logged_in() {
            self.client
                .wait_for_connected(SIGN_OUT_LIMIT)
                .await
                .map_err(|_| unreachable_reason())?;
        }
        let own_number = self.client.get_pn().ok_or_else(unreachable_reason)?;
        self.client
            .execute(RemoveCompanionDeviceSpec::new(&own_number))
            .await
            .map(drop)
            .map_err(|error| error.to_string())
    }
}

fn unreachable_reason() -> String {
    "WhatsApp cannot be reached".into()
}

fn sign_out_failed(reason: impl Into<String>) -> RemovalWarning {
    RemovalWarning::SignOutFailed {
        service: "WhatsApp",
        reason: reason.into(),
        advice: "Unlink Antre on your phone, in WhatsApp under Settings › Linked devices.",
    }
}

/// Take Antre out of the linked devices of the phone.
#[instrument(skip_all)]
pub(crate) async fn sign_out(device: &impl LinkedDevice) -> Option<RemovalWarning> {
    if !device.is_linked() {
        return None;
    }
    let reason = match timeout(SIGN_OUT_LIMIT, device.unlink()).await {
        Ok(Ok(())) => return None,
        Ok(Err(reason)) => reason,
        Err(_) => unreachable_reason(),
    };
    // The phone can unlink Antre in the meantime, and WhatsApp can cut the
    // connection before it answers.
    device.is_linked().then(|| sign_out_failed(reason))
}

/// What to say of an account that has keys but no connection to unlink it with.
pub(crate) fn not_signed_out(
    data_dir: &Path,
    account_id: &str,
    keys: Option<&Path>,
) -> Option<RemovalWarning> {
    let default = default_folder(data_dir, account_id).ok();
    default
        .as_deref()
        .into_iter()
        .chain(keys)
        .any(|folder| folder.symlink_metadata().is_ok())
        .then(|| sign_out_failed("the channel was not running"))
}

/// Delete the keys of an account, except a folder that its owner chose or that
/// another account uses. `keys` is where they really are, when it is known.
#[instrument(skip(in_use))]
pub(crate) async fn erase_store(
    data_dir: &Path,
    account_id: &str,
    keys: Option<&Path>,
    in_use: &[PathBuf],
) -> Vec<RemovalWarning> {
    let kept_for_its_owner = |folder: &Path| {
        RemovalWarning::files_kept(folder, "this folder was chosen with store_path")
    };

    let folder = match default_folder(data_dir, account_id) {
        Ok(folder) => folder,
        Err(error) => {
            let outside = data_dir.join("whatsapp").join(account_id);
            return match keys {
                Some(chosen) => vec![kept_for_its_owner(chosen)],
                None if outside.exists() => vec![RemovalWarning::files_kept(outside, error)],
                None => Vec::new(),
            };
        },
    };

    let chosen = keys.filter(|keys| *keys != folder);
    // Its path can go through the folder that is about to be deleted.
    let resolved = chosen.and_then(|chosen| chosen.canonicalize().ok());
    let goes_with_it = chosen.is_some_and(|chosen| folder_holds(&folder, chosen));
    let mut warnings = Vec::new();
    if !goes_with_it {
        warnings.extend(chosen.map(kept_for_its_owner));
    }
    let is_shared = in_use.iter().any(|other| folder_holds(&folder, other));
    if is_shared && folder.symlink_metadata().is_ok() {
        warnings.push(RemovalWarning::files_kept(
            folder,
            "another account uses this folder",
        ));
    } else {
        warnings.extend(erase(data_dir, &folder).await);
    }
    // Two names that only differ by the case can be two folders.
    if warnings.is_empty() && resolved.is_some_and(|resolved| resolved.exists()) {
        warnings.extend(chosen.map(kept_for_its_owner));
    }
    warnings
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests;
