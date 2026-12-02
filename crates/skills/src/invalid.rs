//! Skills whose `SKILL.md` discovery could not load, kept so the web UI can
//! show them with their error and so each broken file is logged once.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::RwLock,
    time::SystemTime,
};

use serde::Serialize;

use crate::types::SkillSource;

/// A skill folder whose `SKILL.md` failed to read or parse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InvalidSkill {
    /// The skill folder.
    pub path: PathBuf,
    pub source: SkillSource,
    pub error: String,
    #[serde(skip)]
    modified: Option<SystemTime>,
}

static INVALID_SKILLS: RwLock<BTreeMap<PathBuf, InvalidSkill>> = RwLock::new(BTreeMap::new());

fn modified_at(skill_md: &Path) -> Option<SystemTime> {
    std::fs::metadata(skill_md)
        .and_then(|meta| meta.modified())
        .ok()
}

/// Record that the skill in `skill_dir` failed to load. Returns `true` the
/// first time this version of the file fails, so callers warn once per file
/// and modification time instead of on every discovery pass.
pub(crate) fn record(skill_dir: &Path, source: &SkillSource, error: String) -> bool {
    let modified = modified_at(&skill_dir.join("SKILL.md"));
    let mut skills = INVALID_SKILLS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let entry = InvalidSkill {
        path: skill_dir.to_path_buf(),
        source: source.clone(),
        error,
        modified,
    };
    let is_new = skills
        .get(skill_dir)
        .is_none_or(|known| known.modified != modified || known.error != entry.error);
    skills.insert(skill_dir.to_path_buf(), entry);
    is_new
}

/// Forget a skill that now loads.
pub(crate) fn clear(skill_dir: &Path) {
    let mut skills = INVALID_SKILLS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    skills.remove(skill_dir);
}

/// Skills that failed to load and whose `SKILL.md` has not changed since.
#[must_use]
pub fn invalid_skills() -> Vec<InvalidSkill> {
    let mut skills = INVALID_SKILLS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    skills.retain(|path, skill| {
        let skill_md = path.join("SKILL.md");
        skill_md.is_file() && modified_at(&skill_md) == skill.modified
    });
    skills.values().cloned().collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn a_broken_file_is_reported_once_until_it_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("broken");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), "---\nname: [\n---\n").unwrap();

        assert!(record(&dir, &SkillSource::Personal, "bad".into()));
        assert!(!record(&dir, &SkillSource::Personal, "bad".into()));
        assert!(record(&dir, &SkillSource::Personal, "worse".into()));
        assert!(invalid_skills().iter().any(|skill| skill.path == dir));

        clear(&dir);
        assert!(!invalid_skills().iter().any(|skill| skill.path == dir));
        assert!(record(&dir, &SkillSource::Personal, "worse".into()));
    }

    #[test]
    fn a_deleted_or_edited_file_drops_out_of_the_list() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("gone");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), "---\nname: [\n---\n").unwrap();
        record(&dir, &SkillSource::Personal, "bad".into());
        std::fs::remove_file(dir.join("SKILL.md")).unwrap();
        assert!(!invalid_skills().iter().any(|skill| skill.path == dir));
    }
}
