//! Cargo does not pass the `-rpath` that `zvec-rust-sys` asks for on to the
//! final binary, so `target/<profile>/antre` would not find `libzvec_c_api`.
//! Emit it again here. `cargo run` hides the problem: it sets the library path.

use std::{
    fs,
    path::{Path, PathBuf},
};

fn main() {
    println!("cargo:rerun-if-env-changed=ZVEC_LIB_DIR");

    if std::env::var_os("CARGO_FEATURE_ZVEC").is_none() {
        return;
    }

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "macos" && target_os != "linux" {
        return;
    }

    for dir in zvec_link_search_dirs() {
        println!("cargo:rustc-link-arg=-Wl,-rpath,{}", dir.display());
    }
}

/// Library folders from the build output of `zvec-rust-sys`, a dependency and
/// so built before this script runs.
fn zvec_link_search_dirs() -> Vec<PathBuf> {
    let Some(build_root) = build_root() else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(&build_root) else {
        return Vec::new();
    };

    let mut dirs = Vec::new();
    for entry in entries.flatten() {
        if !entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with("zvec-rust-sys-"))
        {
            continue;
        }
        let Ok(contents) = fs::read_to_string(entry.path().join("output")) else {
            continue;
        };
        for line in contents.lines() {
            let Some(dir) = line
                .strip_prefix("cargo:rustc-link-search=native=")
                .or_else(|| line.strip_prefix("cargo::rustc-link-search=native="))
            else {
                continue;
            };
            let path = PathBuf::from(dir);
            if path.is_dir() && !dirs.contains(&path) {
                dirs.push(path);
            }
        }
    }
    dirs
}

/// `<target>/<profile>/build` — the parent of this crate's own `OUT_DIR`
/// (`<target>/<profile>/build/<pkg>-<hash>/out`).
fn build_root() -> Option<PathBuf> {
    let out_dir = std::env::var_os("OUT_DIR")?;
    Path::new(&out_dir)
        .parent()?
        .parent()
        .map(Path::to_path_buf)
}
