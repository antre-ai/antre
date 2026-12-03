//! Scopes of API keys made for the OpenAI-compatible `/v1` surface.
//!
//! These keys are kept apart from operator keys: a key holding any
//! `openai.*` scope can never reach `/api/*`, the WebSocket or GraphQL, and an
//! operator key never reaches `/v1`.

use std::fmt;

use crate::{Error, Result, credential_store::types::VALID_SCOPES};

const PASSTHROUGH: &str = "openai.passthrough";
const ALL_AGENTS: &str = "openai.agents";
const AGENT_PREFIX: &str = "openai.agent:";
const MAX_AGENT_ID_LEN: usize = 50;

/// One grant of an OpenAI-compatible API key.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum OpenAiScope {
    /// Direct calls to any configured provider model.
    Passthrough,
    /// Runs as any Antre agent.
    AllAgents,
    /// Runs as this Antre agent only.
    Agent(String),
}

impl OpenAiScope {
    /// Parse a stored scope string. Returns `None` for operator scopes and
    /// malformed `openai.*` strings.
    #[must_use]
    pub fn parse(scope: &str) -> Option<Self> {
        match scope {
            PASSTHROUGH => Some(Self::Passthrough),
            ALL_AGENTS => Some(Self::AllAgents),
            _ => scope
                .strip_prefix(AGENT_PREFIX)
                .filter(|id| is_valid_agent_id(id))
                .map(|id| Self::Agent(id.to_string())),
        }
    }

    /// Whether this scope lets the key run `agent_id`.
    #[must_use]
    pub fn allows_agent(&self, agent_id: &str) -> bool {
        match self {
            Self::AllAgents => true,
            Self::Agent(id) => id == agent_id,
            Self::Passthrough => false,
        }
    }
}

impl fmt::Display for OpenAiScope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Passthrough => f.write_str(PASSTHROUGH),
            Self::AllAgents => f.write_str(ALL_AGENTS),
            Self::Agent(id) => write!(f, "{AGENT_PREFIX}{id}"),
        }
    }
}

fn is_valid_agent_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_AGENT_ID_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Whether a stored scope list belongs to an OpenAI-compatible key.
#[must_use]
pub fn is_openai_scope_set(scopes: &[String]) -> bool {
    scopes.iter().any(|scope| scope.starts_with("openai."))
}

/// Parse the scopes of an OpenAI-compatible key, rejecting operator scopes,
/// unknown `openai.*` scopes and empty lists.
pub fn parse_openai_scopes(scopes: &[String]) -> Result<Vec<OpenAiScope>> {
    if scopes.is_empty() {
        return Err(Error::Validation(
            "an OpenAI API key needs at least one scope".into(),
        ));
    }
    let mut parsed = Vec::with_capacity(scopes.len());
    for scope in scopes {
        if VALID_SCOPES.contains(&scope.as_str()) {
            return Err(Error::Validation(format!(
                "operator scope '{scope}' cannot be given to an OpenAI API key"
            )));
        }
        let Some(value) = OpenAiScope::parse(scope) else {
            return Err(Error::Validation(format!("invalid scope: {scope}")));
        };
        if !parsed.contains(&value) {
            parsed.push(value);
        }
    }
    Ok(parsed)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn parses_known_scopes() {
        assert_eq!(
            OpenAiScope::parse("openai.passthrough"),
            Some(OpenAiScope::Passthrough)
        );
        assert_eq!(
            OpenAiScope::parse("openai.agents"),
            Some(OpenAiScope::AllAgents)
        );
        assert_eq!(
            OpenAiScope::parse("openai.agent:main"),
            Some(OpenAiScope::Agent("main".into()))
        );
    }

    #[test]
    fn rejects_malformed_agent_scopes() {
        for scope in [
            "openai.agent:",
            "openai.agent:Main",
            "openai.agent:../x",
            "openai.agent:a b",
            "openai.other",
            "operator.read",
        ] {
            assert_eq!(OpenAiScope::parse(scope), None, "{scope}");
        }
        let long = format!("openai.agent:{}", "a".repeat(51));
        assert_eq!(OpenAiScope::parse(&long), None);
    }

    #[test]
    fn display_round_trips() {
        for scope in [
            OpenAiScope::Passthrough,
            OpenAiScope::AllAgents,
            OpenAiScope::Agent("writer".into()),
        ] {
            assert_eq!(OpenAiScope::parse(&scope.to_string()), Some(scope));
        }
    }

    #[test]
    fn agent_grants() {
        assert!(OpenAiScope::AllAgents.allows_agent("main"));
        assert!(OpenAiScope::Agent("main".into()).allows_agent("main"));
        assert!(!OpenAiScope::Agent("main".into()).allows_agent("writer"));
        assert!(!OpenAiScope::Passthrough.allows_agent("main"));
    }

    #[test]
    fn scope_sets() {
        assert!(is_openai_scope_set(&strings(&["openai.passthrough"])));
        assert!(!is_openai_scope_set(&strings(&["operator.read"])));
        assert!(!is_openai_scope_set(&[]));
    }

    #[test]
    fn parse_set_rejects_mixing_and_empty() {
        assert!(parse_openai_scopes(&[]).is_err());
        assert!(parse_openai_scopes(&strings(&["openai.passthrough", "operator.admin"])).is_err());
        assert!(parse_openai_scopes(&strings(&["openai.bogus"])).is_err());
        let parsed = parse_openai_scopes(&strings(&[
            "openai.passthrough",
            "openai.agent:main",
            "openai.passthrough",
        ]))
        .unwrap();
        assert_eq!(parsed, vec![
            OpenAiScope::Passthrough,
            OpenAiScope::Agent("main".into())
        ]);
    }
}
