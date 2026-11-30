#![allow(clippy::unwrap_used, clippy::expect_used, clippy::await_holding_lock)]

use std::sync::Arc;

use super::*;

struct ConfigDirs {
    _lock: std::sync::MutexGuard<'static, ()>,
    config: tempfile::TempDir,
    data: tempfile::TempDir,
}

impl ConfigDirs {
    fn new(toml: &str) -> Self {
        let lock = crate::config_override_test_lock();
        let config = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        std::fs::write(config.path().join("antre.toml"), toml).unwrap();
        antre_config::set_config_dir(config.path().to_path_buf());
        antre_config::set_data_dir(data.path().to_path_buf());
        Self {
            _lock: lock,
            config,
            data,
        }
    }

    fn toml(&self) -> String {
        std::fs::read_to_string(self.config.path().join("antre.toml")).unwrap()
    }

    fn allowlist(&self) -> Vec<String> {
        antre_config::loader::load_config(&self.config.path().join("antre.toml"))
            .unwrap()
            .tools
            .exec
            .allowlist
    }
}

impl Drop for ConfigDirs {
    fn drop(&mut self) {
        antre_config::clear_config_dir();
        antre_config::clear_data_dir();
    }
}

const COMMENTED: &str = "# my settings\n[tools.exec]\n# keep git open\nallowlist = [\"git *\"]\n";

fn manager(mode: ApprovalMode, allowlist: Vec<String>) -> ApprovalManager {
    let mut manager = ApprovalManager::default();
    manager.mode = mode;
    manager
        .with_allowlist(allowlist)
        .with_allowlist_store(Arc::new(ConfigAllowlistStore))
}

#[tokio::test]
async fn always_allow_writes_the_toml_allowlist_and_keeps_comments() {
    let dirs = ConfigDirs::new(COMMENTED);
    let manager = manager(ApprovalMode::OnMiss, vec!["git *".into()]);

    assert!(manager.allow_always("cargo build").await.unwrap());
    assert_eq!(dirs.allowlist(), vec![
        "git *".to_string(),
        "cargo build".to_string()
    ]);
    let toml = dirs.toml();
    assert!(toml.contains("# my settings"), "{toml}");
    assert!(toml.contains("# keep git open"), "{toml}");

    assert!(manager.revoke("git *").await.unwrap());
    assert_eq!(dirs.allowlist(), vec!["cargo build".to_string()]);
    assert!(!dirs.data.path().join(LEGACY_APPROVALS_FILE).exists());
}

#[tokio::test]
async fn legacy_approvals_move_to_the_allowlist_once() {
    let dirs = ConfigDirs::new(COMMENTED);
    let legacy = dirs.data.path().join(LEGACY_APPROVALS_FILE);
    std::fs::write(&legacy, r#"["cargo build", "rm -rf /", "ls *", "git *"]"#).unwrap();
    let manager = manager(ApprovalMode::OnMiss, vec!["git *".into()]);

    let report = migrate_legacy_approvals(dirs.data.path(), &manager)
        .await
        .unwrap();
    assert_eq!(report.migrated, vec!["cargo build".to_string()]);
    assert_eq!(report.skipped, vec![
        "rm -rf /".to_string(),
        "ls *".to_string(),
        "git *".to_string()
    ]);
    assert_eq!(dirs.allowlist(), vec![
        "git *".to_string(),
        "cargo build".to_string()
    ]);
    assert!(!legacy.exists());
    assert!(
        dirs.data
            .path()
            .join("exec-approved-commands.json.migrated")
            .exists()
    );
    assert!(dirs.toml().contains("# keep git open"));

    assert_eq!(
        migrate_legacy_approvals(dirs.data.path(), &manager).await,
        None
    );
}

#[tokio::test]
async fn off_mode_keeps_the_legacy_file() {
    let dirs = ConfigDirs::new(COMMENTED);
    let legacy = dirs.data.path().join(LEGACY_APPROVALS_FILE);
    std::fs::write(&legacy, r#"["cargo build"]"#).unwrap();
    let manager = manager(ApprovalMode::Off, Vec::new());

    assert_eq!(
        migrate_legacy_approvals(dirs.data.path(), &manager).await,
        None
    );
    assert!(legacy.exists());
    assert!(manager.allowlist().await.is_empty());
}
