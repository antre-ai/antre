//! Default config and data directories per platform, and the older layouts
//! they replace.
//!
//! - Unix: `~/.config/antre` and `~/.antre`.
//! - Windows: `%APPDATA%\Antre` (roaming, small and edited by hand) and
//!   `%LOCALAPPDATA%\Antre` (databases, sandboxes, caches: machine-local).
//!   Earlier versions used the Unix layout under `%USERPROFILE%`; it is
//!   migrated once (see `legacy_brand::migrate_legacy_install`).
//!
//! Directory overrides (`--config-dir`, `ANTRE_CONFIG_DIR`, ...) are applied
//! by the loader before these defaults.

use std::path::{Path, PathBuf};

/// Which directory layout applies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layout {
    Unix,
    Windows,
}

impl Layout {
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else {
            Self::Unix
        }
    }
}

/// A default directory and the older locations it was moved from, most
/// recent first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DefaultDir {
    pub current: PathBuf,
    pub previous: Vec<PathBuf>,
}

impl DefaultDir {
    /// `current` when it exists, else the first previous location that is a
    /// directory (before migration, or when migration failed), else
    /// `current`.
    #[must_use]
    pub fn resolve(&self) -> PathBuf {
        if self.current.exists() {
            return self.current.clone();
        }
        self.previous
            .iter()
            .find(|dir| dir.is_dir())
            .cloned()
            .unwrap_or_else(|| self.current.clone())
    }
}

/// Platform folders the Windows layout is built from.
#[derive(Debug, Clone, Default)]
pub struct KnownFolders {
    pub home: Option<PathBuf>,
    /// `%APPDATA%`.
    pub roaming: Option<PathBuf>,
    /// `%LOCALAPPDATA%`.
    pub local: Option<PathBuf>,
}

impl KnownFolders {
    /// This user's folders.
    #[must_use]
    pub fn of_current_user() -> Self {
        match directories::BaseDirs::new() {
            Some(dirs) => Self {
                home: Some(dirs.home_dir().to_path_buf()),
                roaming: Some(dirs.config_dir().to_path_buf()),
                local: Some(dirs.data_local_dir().to_path_buf()),
            },
            None => Self::default(),
        }
    }
}

fn unix_config(home: &Path) -> PathBuf {
    home.join(".config").join("antre")
}

fn unix_data(home: &Path) -> PathBuf {
    home.join(".antre")
}

/// Default config directory for `layout`, or `None` without a home.
#[must_use]
pub fn config_dir(layout: Layout, folders: &KnownFolders) -> Option<DefaultDir> {
    let home = folders.home.as_deref()?;
    let legacy = crate::legacy_brand::legacy_config_dir(home);
    Some(match (layout, folders.roaming.as_deref()) {
        (Layout::Windows, Some(roaming)) => DefaultDir {
            current: roaming.join("Antre"),
            previous: vec![unix_config(home), legacy],
        },
        _ => DefaultDir {
            current: unix_config(home),
            previous: vec![legacy],
        },
    })
}

/// Default data directory for `layout`, or `None` without a home.
#[must_use]
pub fn data_dir(layout: Layout, folders: &KnownFolders) -> Option<DefaultDir> {
    let home = folders.home.as_deref()?;
    let legacy = crate::legacy_brand::legacy_data_dir(home);
    Some(match (layout, folders.local.as_deref()) {
        (Layout::Windows, Some(local)) => DefaultDir {
            current: local.join("Antre"),
            previous: vec![unix_data(home), legacy],
        },
        _ => DefaultDir {
            current: unix_data(home),
            previous: vec![legacy],
        },
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn folders(root: &Path) -> KnownFolders {
        KnownFolders {
            home: Some(root.join("home")),
            roaming: Some(root.join("home/AppData/Roaming")),
            local: Some(root.join("home/AppData/Local")),
        }
    }

    #[test]
    fn windows_uses_appdata_and_lists_older_layouts() {
        let root = Path::new("/r");
        let config = config_dir(Layout::Windows, &folders(root)).unwrap();
        assert_eq!(config.current, root.join("home/AppData/Roaming/Antre"));
        assert_eq!(config.previous, vec![
            root.join("home/.config/antre"),
            crate::legacy_brand::legacy_config_dir(&root.join("home")),
        ]);
        let data = data_dir(Layout::Windows, &folders(root)).unwrap();
        assert_eq!(data.current, root.join("home/AppData/Local/Antre"));
        assert_eq!(data.previous, vec![
            root.join("home/.antre"),
            crate::legacy_brand::legacy_data_dir(&root.join("home")),
        ]);
    }

    #[test]
    fn unix_keeps_dot_directories() {
        let root = Path::new("/r");
        let config = config_dir(Layout::Unix, &folders(root)).unwrap();
        assert_eq!(config.current, root.join("home/.config/antre"));
        assert_eq!(config.previous.len(), 1);
        let data = data_dir(Layout::Unix, &folders(root)).unwrap();
        assert_eq!(data.current, root.join("home/.antre"));
    }

    #[test]
    fn windows_without_known_folders_falls_back_to_the_unix_layout() {
        let folders = KnownFolders {
            home: Some(PathBuf::from("/h")),
            ..Default::default()
        };
        assert_eq!(
            data_dir(Layout::Windows, &folders).unwrap().current,
            PathBuf::from("/h/.antre")
        );
        assert!(config_dir(Layout::Windows, &KnownFolders::default()).is_none());
    }

    #[test]
    fn resolve_prefers_current_then_the_most_recent_previous() {
        let root = tempfile::tempdir().unwrap();
        let dir = data_dir(Layout::Windows, &folders(root.path())).unwrap();
        assert_eq!(dir.resolve(), dir.current);

        std::fs::create_dir_all(&dir.previous[1]).unwrap();
        assert_eq!(dir.resolve(), dir.previous[1]);
        std::fs::create_dir_all(&dir.previous[0]).unwrap();
        assert_eq!(dir.resolve(), dir.previous[0]);
        std::fs::create_dir_all(&dir.current).unwrap();
        assert_eq!(dir.resolve(), dir.current);
    }
}
