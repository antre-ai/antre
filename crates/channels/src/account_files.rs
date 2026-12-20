//! Files that a channel keeps on disk for one account: where they go, and how
//! to delete them without touching anything else.

use std::{
    io,
    path::{Component, Path, PathBuf},
};

use tracing::{info, instrument, warn};

use crate::{Error, RemovalWarning, Result};

/// Folder of an account inside the folder of its channel.
///
/// Account ids are free text typed by the user. An id that would leave `root`,
/// or be `root` itself, is refused.
pub fn account_folder(root: &Path, account_id: &str) -> Result<PathBuf> {
    let mut folder = root.to_path_buf();
    for component in Path::new(account_id).components() {
        let Component::Normal(name) = component else {
            return Err(unusable_id(account_id));
        };
        folder.push(name);
    }
    if folder == root {
        return Err(unusable_id(account_id));
    }
    Ok(folder)
}

fn unusable_id(account_id: &str) -> Error {
    Error::invalid_input(format!(
        "the account id {account_id:?} cannot be used as a folder name"
    ))
}

/// Whether deleting `folder` would delete `other` too.
///
/// Two names can be one folder: macOS and Windows ignore the case, and macOS the
/// way an accent is written. Without the folders to ask, a difference of case is
/// taken for the same name.
#[must_use]
pub fn folder_holds(folder: &Path, other: &Path) -> bool {
    if other.starts_with(folder) {
        return true;
    }
    if let (Ok(folder), Ok(other)) = (folder.canonicalize(), other.canonicalize()) {
        return other.starts_with(folder);
    }
    let lowercase = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
    lowercase(other).starts_with(lowercase(folder))
}

/// Delete a file or a folder of an account, and say what could not be deleted.
///
/// `path` must be strictly inside `data_dir`. A symbolic link is never
/// followed: one on the way to `path` stops the deletion, and when `path` is
/// itself a link only the link goes.
#[must_use = "the user must be told about the files that stay"]
#[instrument]
pub async fn erase(data_dir: &Path, path: &Path) -> Option<RemovalWarning> {
    let erased = {
        let (data_dir, path) = (data_dir.to_path_buf(), path.to_path_buf());
        tokio::task::spawn_blocking(move || erase_blocking(&data_dir, &path)).await
    };
    let warning = match erased {
        Ok(Ok(Erased::Missing)) => None,
        Ok(Ok(Erased::Deleted)) => {
            info!("deleted the files of a channel account");
            None
        },
        Ok(Ok(Erased::LinkOnly { target })) => Some(RemovalWarning::files_kept(
            target,
            "only the symbolic link to them was deleted",
        )),
        Ok(Err(error)) => Some(RemovalWarning::files_kept(path, error)),
        Err(error) => Some(RemovalWarning::files_kept(path, error)),
    };
    if let Some(warning) = &warning {
        warn!(%warning, "could not delete all the files of a channel account");
    }
    warning
}

#[derive(Debug, PartialEq, Eq)]
enum Erased {
    Deleted,
    Missing,
    LinkOnly { target: PathBuf },
}

#[derive(Debug, thiserror::Error)]
enum EraseError {
    #[error("this path is not inside the data folder")]
    Outside,
    #[error("{} is a symbolic link", .0.display())]
    Link(PathBuf),
    #[error(transparent)]
    Io(#[from] io::Error),
}

fn erase_blocking(data_dir: &Path, path: &Path) -> std::result::Result<Erased, EraseError> {
    let inside = path
        .strip_prefix(data_dir)
        .map_err(|_| EraseError::Outside)?;
    let names = inside
        .components()
        .map(|component| match component {
            Component::Normal(name) => Ok(name),
            _ => Err(EraseError::Outside),
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let Some((leaf, parents)) = names.split_last() else {
        return Err(EraseError::Outside);
    };

    let mut current = data_dir.to_path_buf();
    for name in parents {
        current.push(name);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.is_symlink() => return Err(EraseError::Link(current)),
            Ok(_) => {},
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Erased::Missing),
            Err(error) => return Err(error.into()),
        }
    }

    current.push(leaf);
    let metadata = match std::fs::symlink_metadata(&current) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Erased::Missing),
        Err(error) => return Err(error.into()),
    };
    if metadata.is_symlink() {
        let target = current
            .parent()
            .unwrap_or(data_dir)
            .join(std::fs::read_link(&current)?);
        remove_link(&current)?;
        return Ok(if matches!(target.try_exists(), Ok(false)) {
            Erased::Deleted
        } else {
            Erased::LinkOnly { target }
        });
    }
    if metadata.is_dir() {
        std::fs::remove_dir_all(&current)?;
    } else {
        std::fs::remove_file(&current)?;
    }
    Ok(Erased::Deleted)
}

/// Windows removes a link to a folder as a folder.
fn remove_link(link: &Path) -> io::Result<()> {
    match std::fs::remove_file(link) {
        Err(error) if cfg!(windows) => std::fs::remove_dir(link).map_err(|_| error),
        removed => removed,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn data_dir_with(files: &[&str]) -> tempfile::TempDir {
        let data_dir = tempfile::tempdir().unwrap();
        for file in files {
            write(&data_dir.path().join(file));
        }
        data_dir
    }

    fn write(file: &Path) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, b"secret").unwrap();
    }

    #[test]
    fn an_account_id_is_one_folder_of_the_channel() {
        let root = Path::new("/data/whatsapp");

        for account_id in [
            "main",
            "my phone",
            "été 📱",
            "..hidden",
            "a:b",
            "-rf",
            "%2e%2e",
        ] {
            assert_eq!(
                account_folder(root, account_id).unwrap(),
                root.join(account_id)
            );
        }
        assert_eq!(
            account_folder(root, "team/main").unwrap(),
            root.join("team/main")
        );
    }

    #[test]
    fn an_account_id_cannot_leave_the_folder_of_the_channel() {
        let root = Path::new("/data/whatsapp");

        for account_id in [
            "",
            ".",
            "./",
            "..",
            "../",
            "../matrix",
            "a/../../matrix",
            "/",
            "/etc",
        ] {
            assert!(account_folder(root, account_id).is_err(), "{account_id:?}");
        }
    }

    #[test]
    fn a_folder_holds_itself_and_what_is_under_it() {
        let folder = Path::new("/data/whatsapp/main");

        assert!(folder_holds(folder, folder));
        assert!(folder_holds(folder, Path::new("/data/whatsapp/Main")));
        assert!(folder_holds(folder, Path::new("/data/whatsapp/main/team")));
        assert!(!folder_holds(folder, Path::new("/data/whatsapp/main2")));
        assert!(!folder_holds(folder, Path::new("/data/whatsapp")));
    }

    /// The answer depends on the disk, as the deletion does.
    #[test]
    fn two_names_of_one_folder_are_the_same_folder() {
        let data_dir = tempfile::tempdir().unwrap();
        for (made, asked) in [("main", "Main"), ("\u{e9}t\u{e9}", "e\u{301}te\u{301}")] {
            let (made, asked) = (data_dir.path().join(made), data_dir.path().join(asked));
            std::fs::create_dir(&made).unwrap();
            let is_one_folder = asked.exists();
            std::fs::create_dir_all(&asked).unwrap();

            assert_eq!(folder_holds(&asked, &made), is_one_folder, "{asked:?}");
            assert_eq!(folder_holds(&made, &asked), is_one_folder, "{asked:?}");
        }
    }

    #[tokio::test]
    async fn erases_the_folder_and_nothing_else() {
        let data_dir = data_dir_with(&[
            "whatsapp/main/db",
            "whatsapp/main/blobs/1",
            "whatsapp/main2/db",
            "antre.db",
        ]);

        let warning = erase(data_dir.path(), &data_dir.path().join("whatsapp/main")).await;

        assert_eq!(warning, None);
        assert!(!data_dir.path().join("whatsapp/main").exists());
        assert!(data_dir.path().join("whatsapp/main2/db").exists());
        assert!(data_dir.path().join("antre.db").exists());
    }

    #[tokio::test]
    async fn erases_a_single_file() {
        let data_dir = data_dir_with(&["matrix/main-oidc-session.json", "matrix/main/db"]);

        let file = data_dir.path().join("matrix/main-oidc-session.json");

        assert_eq!(erase(data_dir.path(), &file).await, None);
        assert!(!file.exists());
        assert!(data_dir.path().join("matrix/main/db").exists());
    }

    #[tokio::test]
    async fn nothing_to_erase_is_not_a_problem() {
        let data_dir = data_dir_with(&[]);

        for path in ["whatsapp/main", "whatsapp"] {
            assert_eq!(
                erase(data_dir.path(), &data_dir.path().join(path)).await,
                None
            );
        }
    }

    #[tokio::test]
    async fn keeps_what_is_not_strictly_inside_the_data_folder() {
        let elsewhere = data_dir_with(&["keys/db"]);
        let data_dir = data_dir_with(&["whatsapp/main/db"]);

        for path in [
            elsewhere.path().join("keys"),
            data_dir.path().to_path_buf(),
            data_dir.path().join("whatsapp/../.."),
            data_dir.path().join("whatsapp/main/../.."),
        ] {
            let warning = erase(data_dir.path(), &path).await;
            assert!(
                matches!(&warning, Some(RemovalWarning::FilesKept { path: kept, .. }) if *kept == path),
                "{warning:?}"
            );
        }
        assert!(elsewhere.path().join("keys/db").exists());
        assert!(data_dir.path().join("whatsapp/main/db").exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn never_follows_a_link_out_of_the_data_folder() {
        let elsewhere = data_dir_with(&["keys/main/db"]);
        let data_dir = data_dir_with(&["whatsapp/inner/db"]);
        let link = |target: &Path, name: &str| {
            std::os::unix::fs::symlink(target, data_dir.path().join(name)).unwrap();
        };
        link(&elsewhere.path().join("keys"), "matrix");
        link(&elsewhere.path().join("keys/main"), "whatsapp/linked");
        link(&elsewhere.path().join("keys"), "whatsapp/inner/keys");
        link(&elsewhere.path().join("gone"), "whatsapp/dangling");

        let through_a_link = erase(data_dir.path(), &data_dir.path().join("matrix/main")).await;
        let the_link_itself =
            erase(data_dir.path(), &data_dir.path().join("whatsapp/linked")).await;
        let a_link_inside = erase(data_dir.path(), &data_dir.path().join("whatsapp/inner")).await;
        let a_dangling_link =
            erase(data_dir.path(), &data_dir.path().join("whatsapp/dangling")).await;

        assert!(
            through_a_link
                .unwrap()
                .to_string()
                .contains("symbolic link")
        );
        assert_eq!(
            the_link_itself,
            Some(RemovalWarning::files_kept(
                elsewhere.path().join("keys/main"),
                "only the symbolic link to them was deleted",
            ))
        );
        assert!(
            data_dir
                .path()
                .join("whatsapp/linked")
                .symlink_metadata()
                .is_err()
        );
        assert_eq!(a_link_inside, None);
        assert_eq!(a_dangling_link, None);
        assert!(!data_dir.path().join("whatsapp/inner").exists());
        assert!(elsewhere.path().join("keys/main/db").exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_data_folder_behind_a_link_still_works() {
        let real = data_dir_with(&["whatsapp/main/db"]);
        let home = tempfile::tempdir().unwrap();
        let data_dir = home.path().join("data");
        std::os::unix::fs::symlink(real.path(), &data_dir).unwrap();

        assert_eq!(
            erase(&data_dir, &data_dir.join("whatsapp/main")).await,
            None
        );
        assert!(!real.path().join("whatsapp/main").exists());
    }

    #[tokio::test]
    async fn a_path_the_system_refuses_is_reported() {
        let data_dir = data_dir_with(&[]);

        let warning = erase(data_dir.path(), &data_dir.path().join("a\0b")).await;

        assert!(matches!(warning, Some(RemovalWarning::FilesKept { .. })));
    }
}
