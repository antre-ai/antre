//! What a sandbox may reach on the network.

use serde::{Deserialize, Serialize};

/// Network policy of a sandbox, server-wide or chosen by one session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NetworkPolicy {
    /// No network access (`--network=none`).
    Blocked,
    /// Isolated network with HTTP CONNECT proxy filtering by domain allowlist.
    #[default]
    Trusted,
    /// Unrestricted network, bypasses proxy entirely (no audit logging).
    Bypass,
}

impl NetworkPolicy {
    pub const ALL: [Self; 3] = [Self::Blocked, Self::Trusted, Self::Bypass];

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Blocked => "blocked",
            Self::Trusted => "trusted",
            Self::Bypass => "bypass",
        }
    }

    /// Parse a stored or configured value.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "blocked" => Some(Self::Blocked),
            "trusted" => Some(Self::Trusted),
            "bypass" => Some(Self::Bypass),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_round_trip() {
        for policy in NetworkPolicy::ALL {
            assert_eq!(NetworkPolicy::parse(policy.as_str()), Some(policy));
            let json = serde_json::to_string(&policy).unwrap_or_default();
            assert_eq!(json, format!("\"{}\"", policy.as_str()));
        }
        assert_eq!(
            NetworkPolicy::parse(" Blocked "),
            Some(NetworkPolicy::Blocked)
        );
        assert_eq!(NetworkPolicy::parse("open"), None);
    }
}
