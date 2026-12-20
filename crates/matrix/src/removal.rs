//! Removal of an account: log out of the homeserver, then delete the session
//! and its encryption keys.

use std::{path::Path, time::Duration};

use {
    matrix_sdk::{Client, ruma::api::client::error::ErrorKind},
    tokio::time::timeout,
    tracing::instrument,
};

use antre_channels::{
    RemovalWarning,
    account_files::{erase, folder_holds},
};

use crate::{
    client::{AuthMode, auth_mode, store_path},
    config::MatrixAccountConfig,
    oidc::oidc_session_path,
};

/// Short, since the user waits for the answer and the web UI gives up after 5 s.
const SIGN_OUT_LIMIT: Duration = Duration::from_secs(3);

/// End the session that Antre opened on the homeserver.
///
/// An access token is copied from another Matrix app, which would be logged
/// out with it: that session is left to its owner.
#[instrument(skip_all)]
pub(crate) async fn sign_out(
    client: &Client,
    config: &MatrixAccountConfig,
) -> Option<RemovalWarning> {
    client.session_meta()?;
    let mode = auth_mode(config).ok();
    if mode == Some(AuthMode::AccessToken) {
        return Some(RemovalWarning::SessionKept {
            service: "Matrix",
            reason: "its access token comes from another Matrix app, \
                     which would have been logged out too",
            advice: "If nothing else uses this session, log it out from that app.",
        });
    }

    let reason = match timeout(SIGN_OUT_LIMIT, end_session(client, mode)).await {
        Ok(Ok(())) => return None,
        Ok(Err(error)) if is_already_signed_out(&error) => return None,
        Ok(Err(error)) => error.to_string(),
        Err(_) => "the homeserver cannot be reached".into(),
    };
    Some(sign_out_failed(reason))
}

async fn end_session(client: &Client, mode: Option<AuthMode>) -> matrix_sdk::Result<()> {
    if mode == Some(AuthMode::Oidc) {
        // Refreshes an access token that has expired: revoking that one would
        // succeed, and leave the session open.
        client.whoami().await?;
    }
    client.logout().await
}

fn is_already_signed_out(error: &matrix_sdk::Error) -> bool {
    matches!(
        error.client_api_error_kind(),
        Some(ErrorKind::UnknownToken { .. })
    )
}

fn sign_out_failed(reason: impl Into<String>) -> RemovalWarning {
    RemovalWarning::SignOutFailed {
        service: "Matrix",
        reason: reason.into(),
        advice: "Log this device out from another Matrix app, in the list of your sessions.",
    }
}

/// What to say of an account that has a session but no client to end it with.
pub(crate) fn not_signed_out(account_id: &str) -> Option<RemovalWarning> {
    let is_there = |path: &Path| path.symlink_metadata().is_ok();
    (is_there(&store_path(account_id)) || is_there(&oidc_session_path(account_id)))
        .then(|| sign_out_failed("the channel was not running"))
}

/// Delete the keys and the saved session of an account.
///
/// Two ids can give the same file names, since most characters become a dash:
/// the files then belong to the account of `running` that is left.
#[instrument(skip(running))]
pub(crate) async fn erase_account(account_id: &str, running: &[String]) -> Vec<RemovalWarning> {
    let data_dir = antre_config::data_dir();
    let store = store_path(account_id);
    if running
        .iter()
        .any(|other| folder_holds(&store, &store_path(other)))
    {
        return vec![RemovalWarning::files_kept(
            store,
            "another account uses these files",
        )];
    }

    let session = oidc_session_path(account_id);
    let (store, session) = tokio::join!(erase(&data_dir, &store), erase(&data_dir, &session));
    store.into_iter().chain(session).collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests;
