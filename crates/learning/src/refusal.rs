//! Why a change is refused, or no longer fits its file. Serialized with the
//! `reason` by which the web UI finds the sentence in the language of the
//! user; the display text is for logs and other clients.

use {serde::Serialize, thiserror::Error};

/// A rule of the guard, or of the user, that a change breaks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Error)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum Refusal {
    #[error("{message}")]
    TargetInvalid { message: String },
    #[error("a review may not {op} files")]
    NotForReviews { op: &'static str },
    #[error("skill changes are disabled")]
    SkillsDisabled,
    #[error("skill '{skill}' is locked")]
    SkillLocked { skill: String },
    #[error("a non-personal skill named '{skill}' already exists")]
    NameTaken { skill: String },
    #[error("skill name '{skill}' is longer than {max} chars; name the class of task")]
    NameTooLong { skill: String, max: usize },
    #[error("skill name '{skill}' looks like a one-session artifact; name the class of task")]
    NameOfOneSession { skill: String },
    #[error("SKILL.md frontmatter is invalid: {error}")]
    FrontmatterInvalid { error: String },
    #[error("SKILL.md frontmatter name '{found}' does not match '{skill}'")]
    FrontmatterName { found: String, skill: String },
    #[error("SKILL.md needs a description of 1-{max} chars")]
    DescriptionLength { max: usize },
    #[error("support file '{file}' looks per-incident; name it by topic")]
    FileOfOneSession { file: String },
    #[error("memory writes to {file} are disabled")]
    MemoryDisabled { file: String },
    #[error("memory changes must append or replace")]
    MemoryNotEdited,
    #[error("the change adds more than {max} chars; keep it to the rule")]
    TooLong { max: usize },
    #[error("a review may not delete text; the curator consolidates")]
    DeletesText,
    #[error("the change is empty")]
    Empty,
    #[error("contains what looks like a credential ({kind}…)")]
    Credential { kind: &'static str },
    #[error("contains a prompt-injection phrase (\"{phrase}\")")]
    PromptInjection { phrase: &'static str },
    #[error(
        "records a failure or negative claim (\"{phrase}\"); capture the fix or the working method instead"
    )]
    NegativeClaim { phrase: &'static str },
    #[error("cites an issue or PR number; state the rule without the incident")]
    IssueNumber,
    #[error("contains a date; state the rule without the incident")]
    Date,
    #[error("the file already says this")]
    AlreadySaid,
    #[error("an archive has no text to edit")]
    ArchiveWithoutText,
}

/// The files are not in the state a change or a rollback needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Error)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum Conflict {
    #[error("the file already exists")]
    FileExists,
    #[error("the file does not exist")]
    FileMissing,
    #[error("archive moves a skill directory; it has no file content")]
    ArchiveWithoutContent,
    #[error("the text to replace is empty")]
    OldTextEmpty,
    #[error("the text to replace was not found")]
    OldTextMissing,
    #[error("the text to replace occurs {count} times; it must be unique")]
    OldTextRepeated { count: usize },
    #[error("{path} is not UTF-8 text")]
    NotText { path: String },
    #[error("skill '{skill}' does not exist")]
    SkillMissing { skill: String },
    #[error("a skill already exists at {target}")]
    SkillExists { target: String },
    #[error("a rollback cannot be rolled back; approve the change again instead")]
    RollbackOfRollback,
    #[error("already rolled back by {by}")]
    AlreadyRolledBack { by: String },
    #[error("{target} changed after this entry; roll back the later entries first")]
    ChangedSince { target: String },
    #[error("blob {sha} is corrupt")]
    SnapshotCorrupt { sha: String },
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn a_reason_is_named_next_to_its_facts() {
        let refusal = Refusal::NameTooLong {
            skill: "long".into(),
            max: 40,
        };
        assert_eq!(
            serde_json::to_value(&refusal).unwrap(),
            serde_json::json!({ "reason": "name_too_long", "skill": "long", "max": 40 })
        );
        assert_eq!(
            refusal.to_string(),
            "skill name 'long' is longer than 40 chars; name the class of task"
        );
        assert_eq!(
            serde_json::to_value(Conflict::OldTextRepeated { count: 2 }).unwrap(),
            serde_json::json!({ "reason": "old_text_repeated", "count": 2 })
        );
    }
}
