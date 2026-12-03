//! Mod-to-mod dependencies (`[dependencies]`, `sdk = "0.2"`): parsing and the
//! checks the service runs before enabling a mod. Dependencies never share
//! capabilities; each mod is granted on its own.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::{
    error::{Error, Result},
    id::ModId,
};

const MAX_DEPENDENCIES: usize = 16;

/// One `"<mod id>" = "<semver requirement>"` entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Dependency {
    pub id: ModId,
    #[serde(serialize_with = "serialize_req")]
    pub requirement: semver::VersionReq,
}

fn serialize_req<S: serde::Serializer>(
    requirement: &semver::VersionReq,
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    serializer.collect_str(requirement)
}

pub(crate) fn parse(owner: &ModId, raw: &BTreeMap<String, String>) -> Result<Vec<Dependency>> {
    if raw.len() > MAX_DEPENDENCIES {
        return Err(Error::Manifest(format!(
            "more than {MAX_DEPENDENCIES} dependencies"
        )));
    }
    raw.iter()
        .map(|(id, requirement)| {
            let id = ModId::parse(id)?;
            if &id == owner {
                return Err(Error::Manifest("a mod cannot depend on itself".into()));
            }
            let requirement = semver::VersionReq::parse(requirement).map_err(|error| {
                Error::Manifest(format!("dependency `{id}`: invalid requirement: {error}"))
            })?;
            Ok(Dependency { id, requirement })
        })
        .collect()
}

/// What the service knows about an installed mod when checking dependencies.
#[derive(Debug, Clone)]
pub struct InstalledNode {
    pub version: String,
    pub enabled: bool,
    pub dependencies: Vec<Dependency>,
}

/// Why a dependency is not satisfied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "problem", rename_all = "snake_case")]
pub enum Unmet {
    Missing {
        id: ModId,
        requirement: String,
    },
    WrongVersion {
        id: ModId,
        requirement: String,
        installed: String,
    },
    Disabled {
        id: ModId,
    },
}

impl std::fmt::Display for Unmet {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Missing { id, requirement } => write!(f, "needs {id} {requirement}"),
            Self::WrongVersion {
                id,
                requirement,
                installed,
            } => write!(f, "needs {id} {requirement}, {installed} is installed"),
            Self::Disabled { id } => write!(f, "needs {id} enabled"),
        }
    }
}

/// Unmet dependencies of `dependencies` against the installed mods.
#[must_use]
pub fn unmet(
    dependencies: &[Dependency],
    installed: &BTreeMap<ModId, InstalledNode>,
) -> Vec<Unmet> {
    dependencies
        .iter()
        .filter_map(|dependency| {
            let requirement = dependency.requirement.to_string();
            let Some(node) = installed.get(&dependency.id) else {
                return Some(Unmet::Missing {
                    id: dependency.id.clone(),
                    requirement,
                });
            };
            let matches = semver::Version::parse(&node.version)
                .is_ok_and(|version| dependency.requirement.matches(&version));
            if !matches {
                return Some(Unmet::WrongVersion {
                    id: dependency.id.clone(),
                    requirement,
                    installed: node.version.clone(),
                });
            }
            (!node.enabled).then(|| Unmet::Disabled {
                id: dependency.id.clone(),
            })
        })
        .collect()
}

/// Refuse a dependency cycle through `start`.
pub fn check_cycle(start: &ModId, installed: &BTreeMap<ModId, InstalledNode>) -> Result<()> {
    fn visit(
        id: &ModId,
        start: &ModId,
        installed: &BTreeMap<ModId, InstalledNode>,
        seen: &mut BTreeSet<ModId>,
    ) -> Result<()> {
        let Some(node) = installed.get(id) else {
            return Ok(());
        };
        for dependency in &node.dependencies {
            if &dependency.id == start {
                return Err(Error::Denied(format!(
                    "dependency cycle: {start} depends on itself through {id}"
                )));
            }
            if seen.insert(dependency.id.clone()) {
                visit(&dependency.id, start, installed, seen)?;
            }
        }
        Ok(())
    }
    visit(start, start, installed, &mut BTreeSet::new())
}

/// Enabled mods that depend on `id`, directly or not, in the order they must
/// be disabled (dependents first).
#[must_use]
pub fn enabled_dependents(id: &ModId, installed: &BTreeMap<ModId, InstalledNode>) -> Vec<ModId> {
    let mut found: Vec<ModId> = Vec::new();
    let mut queue = vec![id.clone()];
    while let Some(current) = queue.pop() {
        for (other, node) in installed {
            if node.enabled
                && !found.contains(other)
                && other != id
                && node
                    .dependencies
                    .iter()
                    .any(|dependency| dependency.id == current)
            {
                found.push(other.clone());
                queue.push(other.clone());
            }
        }
    }
    found.reverse();
    found
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn id(value: &str) -> ModId {
        ModId::parse(value).unwrap()
    }

    fn node(version: &str, enabled: bool, deps: &[(&str, &str)]) -> InstalledNode {
        InstalledNode {
            version: version.into(),
            enabled,
            dependencies: deps
                .iter()
                .map(|(dep, req)| Dependency {
                    id: id(dep),
                    requirement: semver::VersionReq::parse(req).unwrap(),
                })
                .collect(),
        }
    }

    #[test]
    fn parse_checks_entries() {
        let owner = id("acme.app");
        let ok = BTreeMap::from([("acme.base".to_string(), "^0.2".to_string())]);
        let deps = parse(&owner, &ok).unwrap();
        assert_eq!(deps[0].requirement.to_string(), "^0.2");

        for (dep, req) in [
            ("acme.app", "^1"),
            ("acme.base", "not a req"),
            ("core.base", "^1"),
            ("Bad", "^1"),
        ] {
            let raw = BTreeMap::from([(dep.to_string(), req.to_string())]);
            assert!(parse(&owner, &raw).is_err(), "{dep} {req}");
        }
        let many: BTreeMap<_, _> = (0..17)
            .map(|index| (format!("acme.d{index}"), "*".to_string()))
            .collect();
        assert!(parse(&owner, &many).is_err());
    }

    #[test]
    fn unmet_reports_each_problem() {
        let installed = BTreeMap::from([
            (id("acme.old"), node("0.1.0", true, &[])),
            (id("acme.off"), node("1.0.0", false, &[])),
            (id("acme.ok"), node("1.2.0", true, &[])),
        ]);
        let wanted = node("1.0.0", false, &[
            ("acme.missing", "^1"),
            ("acme.old", "^0.2"),
            ("acme.off", "^1"),
            ("acme.ok", ">=1.1"),
        ]);
        let problems = unmet(&wanted.dependencies, &installed);
        assert_eq!(problems.len(), 3);
        assert!(matches!(problems[0], Unmet::Missing { .. }));
        assert!(matches!(problems[1], Unmet::WrongVersion { .. }));
        assert!(matches!(problems[2], Unmet::Disabled { .. }));
        assert_eq!(problems[0].to_string(), "needs acme.missing ^1");
    }

    #[test]
    fn cycles_are_found() {
        let installed = BTreeMap::from([
            (id("acme.a"), node("1.0.0", false, &[("acme.b", "*")])),
            (id("acme.b"), node("1.0.0", true, &[("acme.c", "*")])),
            (id("acme.c"), node("1.0.0", true, &[("acme.a", "*")])),
            (id("acme.d"), node("1.0.0", true, &[("acme.b", "*")])),
        ]);
        assert!(check_cycle(&id("acme.a"), &installed).is_err());
        let acyclic = BTreeMap::from([
            (id("acme.a"), node("1.0.0", false, &[("acme.b", "*")])),
            (id("acme.b"), node("1.0.0", true, &[])),
        ]);
        assert!(check_cycle(&id("acme.a"), &acyclic).is_ok());
    }

    #[test]
    fn dependents_cascade_in_order() {
        let installed = BTreeMap::from([
            (id("acme.base"), node("1.0.0", true, &[])),
            (id("acme.mid"), node("1.0.0", true, &[("acme.base", "*")])),
            (id("acme.top"), node("1.0.0", true, &[("acme.mid", "*")])),
            (id("acme.off"), node("1.0.0", false, &[("acme.base", "*")])),
            (id("acme.other"), node("1.0.0", true, &[])),
        ]);
        let order = enabled_dependents(&id("acme.base"), &installed);
        assert_eq!(order, vec![id("acme.top"), id("acme.mid")]);
        assert!(enabled_dependents(&id("acme.other"), &installed).is_empty());
    }
}
