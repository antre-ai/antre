//! The copies of the credential files made before they moved to the
//! database. They hold keys in clear, so the user can delete them.

use std::{
    io,
    path::{Path, PathBuf},
};

const NAMES: [&str; 2] = [
    "provider_keys.json.pre-accounts.bak",
    "oauth_tokens.json.pre-accounts.bak",
];

fn is_backup(file_name: &str) -> bool {
    NAMES.iter().any(|name| {
        file_name.strip_prefix(name).is_some_and(|rest| {
            rest.is_empty()
                || rest.strip_prefix('.').is_some_and(|number| {
                    !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
                })
        })
    })
}

/// The backups in a configuration directory, sorted by path.
pub fn credential_backups(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut paths: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_str().is_some_and(is_backup))
        .filter(|entry| entry.file_type().is_ok_and(|kind| !kind.is_dir()))
        .map(|entry| entry.path())
        .collect();
    paths.sort();
    Ok(paths)
}

/// Delete every backup of `dir`; returns how many went.
pub(crate) fn delete(dir: &Path) -> io::Result<usize> {
    let paths = credential_backups(dir)?;
    for path in &paths {
        std::fs::remove_file(path)?;
    }
    Ok(paths.len())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_files_the_import_made_are_listed_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let backups = [
            "oauth_tokens.json.pre-accounts.bak",
            "provider_keys.json.pre-accounts.bak",
            "provider_keys.json.pre-accounts.bak.2",
        ];
        let others = [
            "provider_keys.json",
            "provider_keys.json.bak",
            "provider_keys.json.pre-accounts.bakery",
            "provider_keys.json.pre-accounts.bak.2x",
            "provider_keys.json.pre-accounts.bak.",
            "mcp-servers.json.pre-accounts.bak",
        ];
        for name in backups.iter().chain(&others) {
            std::fs::write(dir.path().join(name), "{}").unwrap();
        }
        let expected: Vec<PathBuf> = backups.iter().map(|name| dir.path().join(name)).collect();
        assert_eq!(credential_backups(dir.path()).unwrap(), expected);
        assert_eq!(delete(dir.path()).unwrap(), 3);
        assert!(credential_backups(dir.path()).unwrap().is_empty());
        for name in others {
            assert!(dir.path().join(name).exists(), "{name} was deleted");
        }
    }

    #[test]
    fn a_missing_directory_has_no_backup() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            credential_backups(&dir.path().join("none"))
                .unwrap()
                .is_empty()
        );
    }
}
