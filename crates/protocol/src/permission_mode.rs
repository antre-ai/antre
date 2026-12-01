//! Per-session permission modes: how much a session's agent may do without
//! asking the user.

use serde::{Deserialize, Serialize};

/// A session's permission mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionMode {
    /// File edits and commands follow the approval rules; edits are asked.
    Default,
    /// File edits run without asking; commands follow the approval rules.
    #[default]
    AcceptEdits,
    /// Read-only: no edits, commands or other side effects until the user
    /// approves the agent's plan.
    Plan,
    /// A fast model reviews each call that would ask; only risky ones reach
    /// the user.
    Auto,
    /// Everything runs without asking, except commands matching a dangerous
    /// pattern.
    Bypass,
}

impl PermissionMode {
    pub const ALL: [Self; 5] = [
        Self::Default,
        Self::AcceptEdits,
        Self::Plan,
        Self::Auto,
        Self::Bypass,
    ];

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::AcceptEdits => "accept_edits",
            Self::Plan => "plan",
            Self::Auto => "auto",
            Self::Bypass => "bypass",
        }
    }

    /// Parse a stored or user-given value; `ask` is an alias of `default`.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().replace('-', "_").as_str() {
            "default" | "ask" => Some(Self::Default),
            "accept_edits" | "acceptedits" => Some(Self::AcceptEdits),
            "plan" => Some(Self::Plan),
            "auto" => Some(Self::Auto),
            "bypass" | "bypass_permissions" => Some(Self::Bypass),
            _ => None,
        }
    }

    /// File edits run without asking.
    #[must_use]
    pub fn edits_run_unasked(self) -> bool {
        matches!(self, Self::AcceptEdits | Self::Auto | Self::Bypass)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_round_trip_and_aliases_parse() {
        for mode in PermissionMode::ALL {
            assert_eq!(PermissionMode::parse(mode.as_str()), Some(mode));
            let json = serde_json::to_string(&mode).unwrap_or_default();
            assert_eq!(json, format!("\"{}\"", mode.as_str()));
        }
        assert_eq!(PermissionMode::parse("Ask"), Some(PermissionMode::Default));
        assert_eq!(
            PermissionMode::parse("accept-edits"),
            Some(PermissionMode::AcceptEdits)
        );
        assert_eq!(PermissionMode::parse("yolo"), None);
        assert_eq!(PermissionMode::default(), PermissionMode::AcceptEdits);
    }
}
