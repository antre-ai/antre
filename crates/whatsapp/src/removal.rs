//! Removal of an account: unlink the device, then delete its keys.

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use {
    async_trait::async_trait, serde_json::Value, tokio::time::timeout, tracing::instrument,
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

/// The settings of an account are damaged: its keys can be in any folder.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct UnknownFolder;

/// The same for an account that is not running, or `None` if its id cannot be
/// the name of a folder.
///
/// Only the path is read: another setting can be what keeps the account from
/// starting.
pub(crate) fn saved_folder(
    data_dir: &Path,
    account_id: &str,
    settings: &Value,
) -> Result<Option<PathBuf>, UnknownFolder> {
    match settings.as_object().ok_or(UnknownFolder)?.get("store_path") {
        None | Some(Value::Null) => Ok(default_folder(data_dir, account_id).ok()),
        Some(Value::String(chosen)) => Ok(Some(chosen.into())),
        Some(_) => Err(UnknownFolder),
    }
}

/// What the accounts that stay have on the disk.
#[derive(Debug, Default)]
pub(crate) struct InUse {
    pub(crate) folders: Vec<PathBuf>,
    /// An account whose folder is unknown.
    pub(crate) damaged: Option<String>,
}

impl InUse {
    fn reason_to_keep(&self, folder: &Path) -> Option<String> {
        if self.folders.iter().any(|other| folder_holds(folder, other)) {
            return Some("another account uses this folder".into());
        }
        self.damaged.as_ref().map(|account_id| {
            format!(
                "the settings of the account {account_id} are damaged, \
                 so its keys could be in this folder"
            )
        })
    }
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

/// What to say of an account whose damaged settings hide where its keys are.
pub(crate) fn keys_not_found() -> RemovalWarning {
    sign_out_failed("the settings of the channel are damaged")
}

/// What to say of an account that has keys but no connection to unlink it with.
pub(crate) fn not_signed_out(
    data_dir: &Path,
    account_id: &str,
    keys: &[PathBuf],
) -> Option<RemovalWarning> {
    default_folder(data_dir, account_id)
        .iter()
        .chain(keys)
        .any(|folder| folder.symlink_metadata().is_ok())
        .then(|| sign_out_failed("the channel was not running"))
}

/// Delete the keys of an account, except a folder that its owner chose or that
/// another account uses. `keys` is where they can be, as far as it is known.
#[instrument(skip(in_use))]
pub(crate) async fn erase_store(
    data_dir: &Path,
    account_id: &str,
    keys: &[PathBuf],
    in_use: &InUse,
) -> Vec<RemovalWarning> {
    let kept_for_its_owner = |folder: &PathBuf| {
        RemovalWarning::files_kept(folder, "this folder was chosen with store_path")
    };
    let is_there = |folder: &&PathBuf| folder.try_exists().unwrap_or(true);

    let folder = match default_folder(data_dir, account_id) {
        Ok(folder) => folder,
        Err(error) => {
            let outside = data_dir.join("whatsapp").join(account_id);
            if keys.is_empty() && outside.exists() {
                return vec![RemovalWarning::files_kept(outside, error)];
            }
            return keys
                .iter()
                .filter(is_there)
                .map(kept_for_its_owner)
                .collect();
        },
    };

    let (inside, elsewhere) = keys
        .iter()
        .filter(|chosen| **chosen != folder)
        .partition::<Vec<_>, _>(|chosen| folder_holds(&folder, chosen));
    // Their path can go through the folder that is about to be deleted, and not
    // end in it: by a link, by `..` or by a name that only differs by the case.
    let resolved_folder = folder.canonicalize().ok();
    let resolved = inside
        .into_iter()
        .filter_map(|chosen| Some((chosen, chosen.canonicalize().ok()?)))
        .filter(|(_, resolved)| {
            !resolved_folder
                .as_ref()
                .is_some_and(|folder| resolved.starts_with(folder))
        })
        .collect::<Vec<_>>();
    let mut warnings = elsewhere
        .into_iter()
        .filter(is_there)
        .map(kept_for_its_owner)
        .collect::<Vec<_>>();

    let not_deleted = match in_use.reason_to_keep(&folder) {
        Some(reason) if folder.symlink_metadata().is_ok() => {
            Some(RemovalWarning::files_kept(folder, reason))
        },
        _ => erase(data_dir, &folder).await,
    };
    warnings.extend(
        resolved
            .iter()
            .filter(|(_, resolved)| resolved.exists())
            .map(|(chosen, _)| kept_for_its_owner(chosen)),
    );
    warnings.extend(not_deleted);
    warnings
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests;
