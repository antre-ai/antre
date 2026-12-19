use {serde_json::Value, thiserror::Error};

use crate::refusal::{Conflict, Refusal};

/// Errors of the learning loop.
#[derive(Debug, Error)]
pub enum Error {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("invalid target: {0}")]
    InvalidTarget(String),
    #[error("change cannot apply: {0}")]
    Conflict(Conflict),
    #[error("{0} changed since the proposal was made; reject it or ask for a new review")]
    StaleTarget(String),
    #[error("refused by the learning guard: {0}")]
    Refused(Refusal),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("model error: {0}")]
    Model(String),
    #[error("could not parse the model response: {0}")]
    Response(String),
}

impl Error {
    /// The `reason` and its facts, for a client that says it in its own words.
    #[must_use]
    pub fn details(&self) -> Option<Value> {
        match self {
            Self::Refused(refusal) => serde_json::to_value(refusal).ok(),
            Self::Conflict(conflict) => serde_json::to_value(conflict).ok(),
            Self::StaleTarget(target) => {
                Some(serde_json::json!({ "reason": "stale", "target": target }))
            },
            _ => None,
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn only_errors_with_a_known_reason_have_details() {
        let locked = Error::Refused(Refusal::SkillLocked {
            skill: "git".into(),
        });
        assert_eq!(locked.details().unwrap()["reason"], "skill_locked");
        assert_eq!(
            locked.to_string(),
            "refused by the learning guard: skill 'git' is locked"
        );
        let stale = Error::StaleTarget("MEMORY.md".into()).details().unwrap();
        assert_eq!(stale["target"], "MEMORY.md");
        assert!(Error::NotFound("x".into()).details().is_none());
    }
}
