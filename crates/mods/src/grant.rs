//! Consent: what a human approved, and whether a capability set is covered.

use {
    serde::{Deserialize, Serialize},
    time::OffsetDateTime,
};

use crate::capability::{Capability, CapabilitySet, ConsentHash};

/// Whether a human is present to approve capabilities. Anything started by
/// the agent, a channel, a webhook, a schedule or a script is non-interactive
/// and can never grant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallMode {
    Interactive,
    NonInteractive,
}

/// Where a grant came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrantOrigin {
    /// A person approved the exact consent hash.
    Interactive,
    /// Recorded when existing shell hooks were migrated to mods; they ran
    /// before mods existed, so they keep running until their content changes.
    Migrated,
}

/// A decision on a capability set: what was approved and what was refused.
/// `consent_hash` names the whole set the person was shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grant {
    pub consent_hash: ConsentHash,
    pub capabilities: CapabilitySet,
    /// Capabilities the person refused (partial grant). They stay refused
    /// across updates without a new prompt.
    #[serde(default, skip_serializing_if = "CapabilitySet::is_empty")]
    pub denied: CapabilitySet,
    pub origin: GrantOrigin,
    #[serde(with = "time::serde::rfc3339")]
    pub granted_at: OffsetDateTime,
}

impl Grant {
    #[must_use]
    pub fn new(capabilities: CapabilitySet, origin: GrantOrigin) -> Self {
        Self {
            consent_hash: capabilities.consent_hash(),
            capabilities,
            denied: CapabilitySet::new(),
            origin,
            granted_at: OffsetDateTime::now_utc(),
        }
    }

    /// Approve `requested` except `denied`. Every denied entry must be part of
    /// the requested set, so a client cannot record a refusal it never showed.
    pub fn partial(
        requested: &CapabilitySet,
        denied: &[Capability],
        origin: GrantOrigin,
    ) -> Result<Self, Capability> {
        if let Some(unknown) = denied
            .iter()
            .find(|capability| !requested.iter().any(|have| have == *capability))
        {
            return Err(unknown.clone());
        }
        let capabilities = requested
            .iter()
            .filter(|capability| !denied.contains(capability))
            .cloned()
            .collect();
        Ok(Self {
            consent_hash: requested.consent_hash(),
            capabilities,
            denied: denied.iter().cloned().collect(),
            origin,
            granted_at: OffsetDateTime::now_utc(),
        })
    }

    /// What a mod requesting `requested` may actually use under this grant.
    #[must_use]
    pub fn effective(&self, requested: &CapabilitySet) -> CapabilitySet {
        requested
            .iter()
            .filter(|capability| self.capabilities.allows(capability))
            .cloned()
            .collect()
    }

    /// Whether a person already decided on `capability`, either way.
    fn decided(&self, capability: &Capability) -> bool {
        self.capabilities.allows(capability)
            || self.denied.iter().any(|denied| denied == capability)
    }
}

/// Result of checking a requested set against a grant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum ConsentState {
    /// Everything requested is covered by the grant.
    Granted,
    /// Approval needed; `missing` lists what the grant does not cover
    /// (everything, for a mod that was never granted).
    Pending {
        consent_hash: ConsentHash,
        missing: Vec<Capability>,
    },
}

impl ConsentState {
    #[must_use]
    pub fn evaluate(requested: &CapabilitySet, grant: Option<&Grant>) -> Self {
        let missing: Vec<Capability> = match grant {
            Some(grant) => requested
                .iter()
                .filter(|capability| !grant.decided(capability))
                .cloned()
                .collect(),
            None => requested.iter().cloned().collect(),
        };
        if grant.is_some() && missing.is_empty() {
            Self::Granted
        } else {
            Self::Pending {
                consent_hash: requested.consent_hash(),
                missing,
            }
        }
    }

    #[must_use]
    pub fn is_granted(&self) -> bool {
        matches!(self, Self::Granted)
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn set(items: &[&str]) -> CapabilitySet {
        items.iter().map(|item| item.parse().unwrap()).collect()
    }

    #[test]
    fn never_granted_is_pending_even_when_empty() {
        let state = ConsentState::evaluate(&CapabilitySet::new(), None);
        assert!(!state.is_granted());
        let state = ConsentState::evaluate(&set(&["tool"]), None);
        match state {
            ConsentState::Pending { missing, .. } => assert_eq!(missing.len(), 1),
            ConsentState::Granted => panic!("granted without a grant"),
        }
    }

    #[test]
    fn subset_update_stays_granted() {
        let grant = Grant::new(
            set(&["tool", "net:api.github.com"]),
            GrantOrigin::Interactive,
        );
        assert!(ConsentState::evaluate(&set(&["tool"]), Some(&grant)).is_granted());
        assert!(
            ConsentState::evaluate(&set(&["tool", "net:api.github.com"]), Some(&grant))
                .is_granted()
        );
    }

    #[test]
    fn widening_update_reprompts_with_delta() {
        let grant = Grant::new(
            set(&["tool", "net:api.github.com"]),
            GrantOrigin::Interactive,
        );
        let wider = set(&["tool", "net:api.github.com", "net:gitlab.com"]);
        match ConsentState::evaluate(&wider, Some(&grant)) {
            ConsentState::Pending {
                consent_hash,
                missing,
            } => {
                assert_eq!(consent_hash, wider.consent_hash());
                assert_eq!(missing.len(), 1);
                assert_eq!(missing[0].to_string(), "net:gitlab.com");
            },
            ConsentState::Granted => panic!("widening accepted silently"),
        }
    }

    #[test]
    fn partial_grants_keep_refusals_without_reprompting() {
        let requested = set(&["tool", "net:api.github.com", "ui:pane"]);
        let denied: Vec<Capability> = vec!["net:api.github.com".parse().unwrap()];
        let grant = Grant::partial(&requested, &denied, GrantOrigin::Interactive).unwrap();
        assert_eq!(grant.consent_hash, requested.consent_hash());
        assert!(ConsentState::evaluate(&requested, Some(&grant)).is_granted());
        let effective = grant.effective(&requested);
        assert!(effective.allows(&"tool".parse().unwrap()));
        assert!(!effective.allows(&"net:api.github.com".parse().unwrap()));

        // An update that adds something new prompts for that alone.
        let wider = set(&["tool", "net:api.github.com", "ui:pane", "ui:notify"]);
        match ConsentState::evaluate(&wider, Some(&grant)) {
            ConsentState::Pending { missing, .. } => {
                assert_eq!(missing, vec!["ui:notify".parse::<Capability>().unwrap()]);
            },
            ConsentState::Granted => panic!("widening accepted"),
        }
    }

    #[test]
    fn partial_grant_refuses_unknown_denials() {
        let requested = set(&["tool"]);
        let denied: Vec<Capability> = vec!["exec".parse().unwrap()];
        assert!(Grant::partial(&requested, &denied, GrantOrigin::Interactive).is_err());
    }

    #[test]
    fn grant_serde_round_trip() {
        let grant = Grant::new(set(&["exec"]), GrantOrigin::Migrated);
        let json = serde_json::to_string(&grant).unwrap();
        let back: Grant = serde_json::from_str(&json).unwrap();
        assert_eq!(back.consent_hash, grant.consent_hash);
        assert_eq!(back.origin, GrantOrigin::Migrated);
    }
}
