//! What the removal of a channel account could not do.

use std::{fmt::Display, path::PathBuf};

use {
    serde::{Serialize, Serializer, ser::SerializeStruct},
    serde_json::Value,
};

/// The saved settings of the accounts of a channel, when one is removed.
///
/// A channel only knows the settings of the accounts that run. No `Debug`: they
/// can hold secrets.
#[derive(Clone, Default)]
pub struct SavedAccounts {
    /// Settings of the account to remove, null when they cannot be read. There
    /// are two when it is both in `antre.toml` and in the database: either one
    /// can have opened the session.
    pub removed: Vec<Value>,
    /// Ids and settings of the accounts that stay.
    pub others: Vec<(String, Value)>,
}

/// Something left behind by a removal. The account is gone all the same.
///
/// Serializes to `{"code", "message"}`: the code for a program, the message for
/// a person.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RemovalWarning {
    /// The service still has the session of the account.
    #[error("Antre could not log out of {service}: {reason}. {advice}")]
    SignOutFailed {
        service: &'static str,
        reason: String,
        /// How the user can end the session without Antre.
        advice: &'static str,
    },

    /// The session was left open on purpose, because it is not only Antre's.
    #[error("Antre did not log out of {service}: {reason}. {advice}")]
    SessionKept {
        service: &'static str,
        reason: &'static str,
        advice: &'static str,
    },

    /// Files of the account are still on the disk.
    #[error("these files were not deleted: {} ({reason})", path.display())]
    FilesKept { path: PathBuf, reason: String },

    /// The account is still in the list of saved channels.
    #[error(
        "the settings of the channel were not deleted, so it starts again with Antre: {reason}"
    )]
    SettingsKept { reason: String },
}

impl RemovalWarning {
    #[must_use]
    pub fn files_kept(path: impl Into<PathBuf>, reason: impl Display) -> Self {
        Self::FilesKept {
            path: path.into(),
            reason: reason.to_string(),
        }
    }

    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::SignOutFailed { .. } => "sign_out_failed",
            Self::SessionKept { .. } => "session_kept",
            Self::FilesKept { .. } => "files_kept",
            Self::SettingsKept { .. } => "settings_kept",
        }
    }
}

impl Serialize for RemovalWarning {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut warning = serializer.serialize_struct("RemovalWarning", 2)?;
        warning.serialize_field("code", self.code())?;
        warning.serialize_field("message", &self.to_string())?;
        warning.end()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn serializes_to_a_code_and_a_message() {
        let warnings = [
            RemovalWarning::SignOutFailed {
                service: "WhatsApp",
                reason: "no connection".into(),
                advice: "Unlink the device on the phone.",
            },
            RemovalWarning::SessionKept {
                service: "Matrix",
                reason: "another app uses the session",
                advice: "Log out there.",
            },
            RemovalWarning::files_kept("/data/whatsapp/main", "permission denied"),
            RemovalWarning::SettingsKept {
                reason: "database is locked".into(),
            },
        ];

        assert_eq!(
            serde_json::to_value(&warnings).unwrap(),
            serde_json::json!([
                {
                    "code": "sign_out_failed",
                    "message": "Antre could not log out of WhatsApp: no connection. \
                                Unlink the device on the phone.",
                },
                {
                    "code": "session_kept",
                    "message": "Antre did not log out of Matrix: another app uses the session. \
                                Log out there.",
                },
                {
                    "code": "files_kept",
                    "message": "these files were not deleted: /data/whatsapp/main (permission denied)",
                },
                {
                    "code": "settings_kept",
                    "message": "the settings of the channel were not deleted, \
                                so it starts again with Antre: database is locked",
                },
            ])
        );
    }
}
