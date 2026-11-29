//! Every crate's migrations share one `_sqlx_migrations` table, keyed by
//! version: two crates using the same version break whichever runs second.

use std::{collections::BTreeMap, path::PathBuf};

#[test]
#[allow(clippy::unwrap_used, clippy::expect_used)]
fn migration_versions_are_unique_across_crates() {
    let crates_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("gateway crate has a parent dir")
        .to_path_buf();
    let mut owners: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for crate_entry in std::fs::read_dir(&crates_dir).unwrap() {
        let migrations = crate_entry.unwrap().path().join("migrations");
        let Ok(files) = std::fs::read_dir(&migrations) else {
            continue;
        };
        for file in files {
            let path = file.unwrap().path();
            if path.extension().is_none_or(|ext| ext != "sql") {
                continue;
            }
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let version = name.split('_').next().unwrap_or_default().to_string();
            let owner = path
                .strip_prefix(&crates_dir)
                .unwrap()
                .display()
                .to_string();
            owners.entry(version).or_default().push(owner);
        }
    }

    assert!(
        owners.len() > 20,
        "expected the workspace migrations under {}",
        crates_dir.display()
    );
    let duplicates: Vec<_> = owners.values().filter(|files| files.len() > 1).collect();
    assert!(
        duplicates.is_empty(),
        "migration versions must be unique across crates: {duplicates:?}"
    );
}
