//! Why a version of a design was recorded.

use std::fmt;

use serde::{Serialize, Serializer, ser::SerializeMap};

const CREATED: &str = "created";
const AGENT_TURN: &str = "agent turn";
const PUBLISH: &str = "publish";
const REVERT_PREFIX: &str = "revert to v";
const MAX_CHARS: usize = 200;

/// Stored and sent as its sentence; clients that translate it read the code
/// sent beside it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VersionReason {
    Created,
    AgentTurn,
    Revert {
        version: u32,
    },
    Publish,
    /// Any other text, which has no code.
    Other(String),
}

impl VersionReason {
    /// Stable code of the reason, for translation.
    #[must_use]
    pub fn code(&self) -> Option<&'static str> {
        match self {
            Self::Created => Some("created"),
            Self::AgentTurn => Some("agentTurn"),
            Self::Revert { .. } => Some("revert"),
            Self::Publish => Some("publish"),
            Self::Other(_) => None,
        }
    }
}

impl Default for VersionReason {
    fn default() -> Self {
        Self::Other(String::new())
    }
}

impl fmt::Display for VersionReason {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Created => formatter.write_str(CREATED),
            Self::AgentTurn => formatter.write_str(AGENT_TURN),
            Self::Revert { version } => write!(formatter, "{REVERT_PREFIX}{version}"),
            Self::Publish => formatter.write_str(PUBLISH),
            Self::Other(text) => formatter.write_str(text),
        }
    }
}

impl From<&str> for VersionReason {
    fn from(text: &str) -> Self {
        match text {
            CREATED => Self::Created,
            AGENT_TURN => Self::AgentTurn,
            PUBLISH => Self::Publish,
            _ => text
                .strip_prefix(REVERT_PREFIX)
                .and_then(|version| version.parse().ok())
                .map_or_else(
                    || Self::Other(text.chars().take(MAX_CHARS).collect()),
                    |version| Self::Revert { version },
                ),
        }
    }
}

/// Meant to be flattened: `reason`, then `reasonCode` and `reasonVersion`
/// when they are known.
impl Serialize for VersionReason {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("reason", &self.to_string())?;
        if let Some(code) = self.code() {
            map.serialize_entry("reasonCode", code)?;
        }
        if let Self::Revert { version } = self {
            map.serialize_entry("reasonVersion", version)?;
        }
        map.end()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn a_stored_reason_is_read_back() {
        for reason in [
            VersionReason::Created,
            VersionReason::AgentTurn,
            VersionReason::Revert { version: 12 },
            VersionReason::Publish,
            VersionReason::Other("imported from a file".into()),
        ] {
            assert_eq!(VersionReason::from(reason.to_string().as_str()), reason);
        }
        assert_eq!(
            VersionReason::from("revert to vx"),
            VersionReason::Other("revert to vx".into())
        );
    }

    #[test]
    fn the_sentence_is_sent_with_its_code() {
        assert_eq!(
            serde_json::to_value(VersionReason::Revert { version: 3 }).unwrap(),
            json!({"reason": "revert to v3", "reasonCode": "revert", "reasonVersion": 3})
        );
        assert_eq!(
            serde_json::to_value(VersionReason::AgentTurn).unwrap(),
            json!({"reason": "agent turn", "reasonCode": "agentTurn"})
        );
        assert_eq!(
            serde_json::to_value(VersionReason::Other("by hand".into())).unwrap(),
            json!({"reason": "by hand"})
        );
    }

    #[test]
    fn a_long_text_is_cut() {
        let VersionReason::Other(text) = VersionReason::from("é".repeat(300).as_str()) else {
            panic!("expected a free text");
        };
        assert_eq!(text.chars().count(), MAX_CHARS);
    }
}
