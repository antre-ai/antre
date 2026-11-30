use std::path::{Component, Path};

use crate::{Error, Result};

/// A path inside the repository, as the client names it: relative, without
/// `..`, passed to git as a literal pathspec so `:` magic and globs in a
/// file name are never interpreted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoPath(String);

impl RepoPath {
    pub fn parse(raw: &str) -> Result<Self> {
        let invalid = || Error::command_failed("path", format!("invalid repository path: {raw:?}"));
        if raw.is_empty() || raw.contains('\0') {
            return Err(invalid());
        }
        let normal = Path::new(raw)
            .components()
            .all(|component| matches!(component, Component::Normal(_)));
        if !normal {
            return Err(invalid());
        }
        Ok(Self(raw.to_string()))
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub fn pathspec(&self) -> String {
        format!(":(literal){}", self.0)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_relative_paths_are_accepted() {
        assert_eq!(
            RepoPath::parse("src/main.rs").unwrap().as_str(),
            "src/main.rs"
        );
        assert_eq!(
            RepoPath::parse(":(glob)*").unwrap().pathspec(),
            ":(literal):(glob)*"
        );
        for bad in ["", "/etc/passwd", "../outside", "a/../../b", "./a", "a\0b"] {
            assert!(RepoPath::parse(bad).is_err(), "{bad:?} accepted");
        }
    }
}
