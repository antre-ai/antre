//! The skills of the install manifest, as the Skills page lists them.

use std::path::PathBuf;

/// Skills of installed repositories and of ClawHub. A skill of a repository
/// shows here once it is enabled: the list of its repository has the others. A
/// ClawHub skill has no repository in the UI, so it shows even when it is off.
pub fn skills_from_manifest<E>(path_result: Result<PathBuf, E>) -> Vec<serde_json::Value>
where
    E: std::fmt::Display,
{
    let Ok(path) = path_result else {
        return Vec::new();
    };
    let store = antre_skills::manifest::ManifestStore::new(path);
    store
        .load()
        .map(|m| {
            m.repos
                .iter()
                .flat_map(|repo| {
                    let source = repo.source.clone();
                    let alone = antre_skills::clawhub::is_clawhub_source(&source);
                    repo.skills
                        .iter()
                        .filter(move |s| s.enabled || alone)
                        .map(move |s| {
                            serde_json::json!({
                                "name": s.name,
                                "source": source,
                                "enabled": s.enabled,
                            })
                        })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn a_clawhub_skill_is_listed_while_it_is_off() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("skills-manifest.json");
        let repo = |source: &str, skills: serde_json::Value| {
            serde_json::json!({
                "source": source, "repo_name": source, "installed_at_ms": 0, "skills": skills,
            })
        };
        let skill = |name: &str, enabled: bool| serde_json::json!({ "name": name, "relative_path": name, "enabled": enabled });
        let manifest = serde_json::json!({
            "version": 1,
            "repos": [
                repo("owner/repo", serde_json::json!([skill("on", true), skill("off", false)])),
                repo("clawhub:@owner/csv", serde_json::json!([skill("csv", false)])),
            ],
        });
        std::fs::write(&path, manifest.to_string()).unwrap();

        let listed: Vec<_> = skills_from_manifest(Ok::<_, std::io::Error>(path))
            .into_iter()
            .map(|skill| (skill["name"].clone(), skill["enabled"].clone()))
            .collect();
        assert_eq!(listed, [
            ("on".into(), true.into()),
            ("csv".into(), false.into()),
        ]);
    }
}
