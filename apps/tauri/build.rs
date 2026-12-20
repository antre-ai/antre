//! Puts the app's own pages where Tauri embeds them from.
//!
//! The pages live in `pages/`, with the fonts of the web UI copied beside
//! them. The mobile apps embed that folder; the desktop app embeds `dist/`,
//! which also holds the benchmark pages (`bench/build.mjs`).

use std::{fs, io, path::Path};

const FONTS: &str = "../../crates/web/src/assets/fonts";
const FONT_FILES: &[&str] = &[
    "atkinson-hyperlegible-next-OFL.txt",
    "atkinson-hyperlegible-next-latin.woff2",
    "geologica-OFL.txt",
    "geologica-latin.woff2",
];
const PAGE_FILES: &[&str] = &["index.html", "servers-text.js", "servers.css", "servers.js"];

fn main() -> io::Result<()> {
    let (pages, dist) = (Path::new("pages"), Path::new("dist"));
    copy(Path::new(FONTS), &pages.join("fonts"), FONT_FILES)?;
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if !matches!(os.as_str(), "ios" | "android") {
        copy(pages, dist, PAGE_FILES)?;
        copy(&pages.join("fonts"), &dist.join("fonts"), FONT_FILES)?;
    }
    tauri_build::build();
    Ok(())
}

/// Leaves alone the files that are already the same, so that watching them
/// does not build again without end.
fn copy(from: &Path, to: &Path, names: &[&str]) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for name in names {
        let source = from.join(name);
        println!("cargo:rerun-if-changed={}", source.display());
        let content = fs::read(&source)?;
        let target = to.join(name);
        if fs::read(&target).ok().as_deref() != Some(&content) {
            fs::write(target, content)?;
        }
    }
    Ok(())
}
