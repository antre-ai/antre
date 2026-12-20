//! `antre config migrate` runs after the startup that prepares the config
//! folder for every command, so it is tested through the binary.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    process::{Command, Output},
};

use antre_config::migrate::CURRENT_VERSION;

/// A version 2 file, with the section version 3 removes.
const V2_CONFIG: &str =
    "# mine\nconfig_version = 2\n\n[server]\nport = 13131\n\n[graphql]\nenabled = true\n";

/// A config folder, a data folder and a home, all in one temporary folder,
/// so that whatever the binary writes shows up in [`Install::snapshot`].
struct Install {
    root: tempfile::TempDir,
}

/// Contents by path: the bytes of a file, `None` for a folder.
type Snapshot = BTreeMap<PathBuf, Option<Vec<u8>>>;

impl Install {
    /// An install whose config folder holds `name`, written with `text`.
    fn with_config(name: &str, text: &str) -> Self {
        let root = tempfile::tempdir().unwrap();
        for dir in ["config", "data", "home"] {
            std::fs::create_dir(root.path().join(dir)).unwrap();
        }
        std::fs::write(root.path().join("config").join(name), text).unwrap();
        Self { root }
    }

    fn config_dir(&self) -> PathBuf {
        self.root.path().join("config")
    }

    fn run(&self, args: &[&str]) -> Output {
        let root = self.root.path();
        let home = root.join("home");
        Command::new(env!("CARGO_BIN_EXE_antre"))
            .arg("--config-dir")
            .arg(self.config_dir())
            .arg("--data-dir")
            .arg(root.join("data"))
            .args(args)
            .current_dir(root)
            .env("HOME", &home)
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("XDG_DATA_HOME", home.join(".local/share"))
            .env_remove("ANTRE_CONFIG_DIR")
            .env_remove("ANTRE_DATA_DIR")
            .output()
            .expect("run antre")
    }

    /// Runs `antre <args>` and returns its stderr, failing on a failed run.
    fn run_ok(&self, args: &[&str]) -> String {
        let output = self.run(args);
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
        assert!(
            output.status.success(),
            "antre {args:?} failed: {stderr}{}",
            String::from_utf8_lossy(&output.stdout)
        );
        stderr
    }

    fn snapshot(&self) -> Snapshot {
        let mut snapshot = Snapshot::new();
        collect(self.root.path(), self.root.path(), &mut snapshot);
        snapshot
    }
}

fn collect(root: &Path, dir: &Path, snapshot: &mut Snapshot) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let relative = path.strip_prefix(root).unwrap().to_path_buf();
        if path.is_dir() {
            snapshot.insert(relative, None);
            collect(root, &path, snapshot);
        } else {
            snapshot.insert(relative, Some(std::fs::read(&path).unwrap()));
        }
    }
}

/// Paths added, removed or changed between two snapshots.
fn changed(before: &Snapshot, after: &Snapshot) -> BTreeSet<PathBuf> {
    before
        .keys()
        .chain(after.keys())
        .filter(|path| before.get(*path) != after.get(*path))
        .cloned()
        .collect()
}

#[test]
fn a_dry_run_reports_the_migration_and_writes_nothing() {
    let install = Install::with_config("antre.toml", V2_CONFIG);
    let before = install.snapshot();

    let stderr = install.run_ok(&["config", "migrate", "--dry-run"]);

    assert!(
        stderr.contains(&format!(
            "Would migrate {} from config_version 2 to {CURRENT_VERSION}.",
            install.config_dir().join("antre.toml").display()
        )),
        "{stderr}"
    );
    assert!(stderr.contains("  - removed [graphql]"), "{stderr}");
    assert!(!stderr.contains("Backup:"), "{stderr}");
    assert_eq!(changed(&before, &install.snapshot()), BTreeSet::new());
}

#[test]
fn a_dry_run_on_a_yaml_file_writes_nothing_either() {
    let install = Install::with_config("antre.yaml", "server:\n  port: 13131\n");
    let before = install.snapshot();

    let output = install.run(&["config", "migrate", "--dry-run"]);

    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{stderr}");
    assert!(stderr.contains("antre.yaml is not TOML"), "{stderr}");
    assert_eq!(changed(&before, &install.snapshot()), BTreeSet::new());
}

#[test]
fn a_migration_is_reported_and_backed_up() {
    let install = Install::with_config("antre.toml", V2_CONFIG);
    let file = install.config_dir().join("antre.toml");
    let backup = install.config_dir().join("antre.toml.v2.bak");

    let stderr = install.run_ok(&["config", "migrate"]);

    assert!(
        stderr.contains(&format!(
            "Migrated {} from config_version 2 to {CURRENT_VERSION}.",
            file.display()
        )),
        "{stderr}"
    );
    assert!(stderr.contains("  - removed [graphql]"), "{stderr}");
    assert!(
        stderr.contains(&format!("Backup: {}", backup.display())),
        "{stderr}"
    );
    assert_eq!(std::fs::read_to_string(&backup).unwrap(), V2_CONFIG);
    let migrated = std::fs::read_to_string(&file).unwrap();
    assert!(
        migrated.starts_with(&format!("# mine\nconfig_version = {CURRENT_VERSION}\n")),
        "{migrated}"
    );
    assert!(!migrated.contains("graphql"), "{migrated}");

    let again = install.run_ok(&["config", "migrate"]);
    assert!(
        again.contains(&format!("is already at config_version {CURRENT_VERSION}.")),
        "{again}"
    );
}
