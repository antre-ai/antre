//! Why a mod is not running, for people and for the app, which says it in the
//! language of the page.

use std::fmt;

use serde::Serialize;

use crate::id::ModId;

/// What happened to a mod that others depend on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    Disabled,
    Revoked,
    Uninstalled,
}

impl StopReason {
    fn verb(self) -> &'static str {
        match self {
            Self::Disabled => "disabled",
            Self::Revoked => "revoked",
            Self::Uninstalled => "uninstalled",
        }
    }
}

/// The mod whose stop turned another one off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StoppedBy {
    pub id: ModId,
    pub reason: StopReason,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// A mod it depends on went away.
    Dependency(StoppedBy),
    /// What the loader said.
    Load(String),
}

impl Failure {
    #[must_use]
    pub fn stopped_by(&self) -> Option<&StoppedBy> {
        match self {
            Self::Dependency(stopped_by) => Some(stopped_by),
            Self::Load(_) => None,
        }
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Dependency(StoppedBy { id, reason }) => {
                write!(f, "disabled because {id} was {}", reason.verb())
            },
            Self::Load(message) => f.write_str(message),
        }
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stopped_dependency_is_told_in_words_and_as_data() {
        let failure = Failure::Dependency(StoppedBy {
            id: ModId::parse("acme.demo").unwrap(),
            reason: StopReason::Revoked,
        });
        assert_eq!(
            failure.to_string(),
            "disabled because acme.demo was revoked"
        );
        assert_eq!(
            serde_json::to_value(failure.stopped_by()).unwrap(),
            serde_json::json!({ "id": "acme.demo", "reason": "revoked" })
        );
    }

    #[test]
    fn a_load_error_keeps_its_own_words() {
        let failure = Failure::Load("bad module".into());
        assert_eq!(failure.to_string(), "bad module");
        assert!(failure.stopped_by().is_none());
    }
}
