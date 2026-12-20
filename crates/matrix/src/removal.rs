//! Removal of an account: log out of the homeserver, then delete the session
//! and its encryption keys.

use std::time::Duration;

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
    client::{AuthMode, store_path},
    oidc::oidc_session_path,
};

/// Short, since the user waits for the answer.
const SIGN_OUT_LIMIT: Duration = Duration::from_secs(3);

/// End the session that Antre opened on the homeserver.
///
/// An access token is copied from another Matrix app, which would be logged
/// out with it: that session is left to its owner.
#[instrument(skip_all)]
pub(crate) async fn sign_out(client: &Client, mode: Option<AuthMode>) -> Option<RemovalWarning> {
    // A login that failed at its last step has tokens, but no `session_meta`.
    client.session_tokens()?;
    if mode == Some(AuthMode::AccessToken) {
        return Some(session_kept());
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

fn session_kept() -> RemovalWarning {
    RemovalWarning::SessionKept {
        service: "Matrix",
        reason: "its access token comes from another Matrix app, \
                 which would have been logged out too",
        advice: "If nothing else uses this session, log it out from that app.",
    }
}

fn sign_out_failed(reason: impl Into<String>) -> RemovalWarning {
    RemovalWarning::SignOutFailed {
        service: "Matrix",
        reason: reason.into(),
        advice: "Log this device out from another Matrix app, in the list of your sessions.",
    }
}

fn has_files(account_id: &str) -> bool {
    [store_path(account_id), oidc_session_path(account_id)]
        .iter()
        .any(|path| path.symlink_metadata().is_ok())
}

/// What to say of an account that has a session but no client to end it with.
/// `mode` is the one of its settings, when they can be read and agree on it.
pub(crate) fn not_signed_out(account_id: &str, mode: Option<AuthMode>) -> Option<RemovalWarning> {
    has_files(account_id).then(|| {
        if mode == Some(AuthMode::AccessToken) {
            session_kept()
        } else {
            sign_out_failed("the channel was not running")
        }
    })
}

/// Delete the keys and the saved session of an account.
///
/// Two ids can give the same file names, since most characters become a dash:
/// the files then belong to the account of `others` that is left.
#[instrument(skip(others))]
pub(crate) async fn erase_account(account_id: &str, others: &[String]) -> Vec<RemovalWarning> {
    let data_dir = antre_config::data_dir();
    let store = store_path(account_id);
    let is_shared = others
        .iter()
        .any(|other| folder_holds(&store, &store_path(other)));
    if is_shared && has_files(account_id) {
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
