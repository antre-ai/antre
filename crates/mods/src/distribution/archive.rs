//! Extract a release archive (`<id>-<version>.tar.zst`) into a fresh
//! directory. Only regular files and directories under plain relative paths
//! are accepted; links, devices, absolute paths and `..` refuse the whole
//! archive. Sizes are capped while decompressing, so a zstd bomb stops at the
//! limit. The extracted folder then goes through the same validation as a
//! local install (`package::stage_from_dir`).

use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

use crate::{
    error::{Error, Result},
    package::PackageLimits,
};

fn refuse(message: impl Into<String>) -> Error {
    Error::Package(format!("archive: {}", message.into()))
}

fn safe_relative(path: &Path) -> Result<PathBuf> {
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {},
            _ => return Err(refuse(format!("unsafe path `{}`", path.display()))),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err(refuse("empty path"));
    }
    Ok(clean)
}

/// Extract `bytes` into `target` (created; must not exist).
pub fn extract(bytes: &[u8], target: &Path, limits: PackageLimits) -> Result<()> {
    if target.exists() {
        return Err(refuse("target already exists"));
    }
    fs::create_dir_all(target)?;
    let result = extract_inner(bytes, target, limits);
    if result.is_err() {
        let _ = fs::remove_dir_all(target);
    }
    result
}

fn extract_inner(bytes: &[u8], target: &Path, limits: PackageLimits) -> Result<()> {
    let decoder = zstd::stream::read::Decoder::new(bytes)
        .map_err(|error| refuse(format!("not zstd: {error}")))?;
    // One byte over the cap is enough to know the archive is too large.
    let bounded = decoder.take(limits.max_total_bytes.saturating_add(1024 * 1024));
    let mut archive = tar::Archive::new(bounded);
    let mut files = 0usize;
    let mut total = 0u64;
    let entries = archive
        .entries()
        .map_err(|error| refuse(format!("not a tar archive: {error}")))?;
    for entry in entries {
        let mut entry = entry.map_err(|error| refuse(error.to_string()))?;
        let kind = entry.header().entry_type();
        let path = safe_relative(&entry.path().map_err(|error| refuse(error.to_string()))?)?;
        let destination = target.join(&path);
        if kind.is_dir() {
            fs::create_dir_all(&destination)?;
            continue;
        }
        if !kind.is_file() {
            return Err(refuse(format!(
                "`{}` is not a regular file or directory",
                path.display()
            )));
        }
        files += 1;
        if files > limits.max_files {
            return Err(refuse(format!("more than {} files", limits.max_files)));
        }
        let size = entry
            .header()
            .size()
            .map_err(|error| refuse(error.to_string()))?;
        if size > limits.max_file_bytes {
            return Err(refuse(format!("`{}` is too large", path.display())));
        }
        total = total.saturating_add(size);
        if total > limits.max_total_bytes {
            return Err(refuse("the package is too large"));
        }
        if destination.exists() {
            return Err(refuse(format!("`{}` appears twice", path.display())));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut contents = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
        (&mut entry)
            .take(size.saturating_add(1))
            .read_to_end(&mut contents)
            .map_err(|error| refuse(error.to_string()))?;
        if contents.len() as u64 != size {
            return Err(refuse(format!("`{}` is truncated", path.display())));
        }
        fs::write(&destination, contents)?;
    }
    if files == 0 {
        return Err(refuse("no files"));
    }
    Ok(())
}

/// Build a `.tar.zst` from `(path, contents)` pairs (tests and fixtures).
#[cfg(test)]
pub(crate) fn build(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut tar = tar::Builder::new(Vec::new());
    for (path, contents) in files {
        let mut header = tar::Header::new_gnu();
        header.set_size(contents.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        tar.append_data(&mut header, path, *contents)
            .unwrap_or_else(|error| panic!("append {path}: {error}"));
    }
    let bytes = tar
        .into_inner()
        .unwrap_or_else(|error| panic!("tar: {error}"));
    zstd::encode_all(bytes.as_slice(), 3).unwrap_or_else(|error| panic!("zstd: {error}"))
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn raw_tar(build: impl FnOnce(&mut tar::Builder<Vec<u8>>)) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        build(&mut tar);
        zstd::encode_all(tar.into_inner().unwrap().as_slice(), 3).unwrap()
    }

    #[test]
    fn extracts_regular_files() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("out");
        let bytes = build(&[("antre-mod.toml", b"x"), ("server/a.wasm", b"wasm")]);
        extract(&bytes, &target, PackageLimits::default()).unwrap();
        assert_eq!(fs::read(target.join("server/a.wasm")).unwrap(), b"wasm");
    }

    #[test]
    fn refuses_links_and_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let link = raw_tar(|tar| {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            header.set_cksum();
            tar.append_link(&mut header, "evil", "/etc/passwd").unwrap();
        });
        assert!(extract(&link, &dir.path().join("a"), PackageLimits::default()).is_err());
        assert!(!dir.path().join("a").exists(), "partial output is removed");

        let mut traversal = raw_tar(|tar| {
            let mut header = tar::Header::new_gnu();
            header.set_size(1);
            header.set_cksum();
            tar.append_data(&mut header, "aaaaaaaaaaaaaaaaa", &b"x"[..])
                .unwrap();
        });
        // Rewrite the name in the raw tar to `../escape` style before compressing.
        let mut raw = zstd::decode_all(traversal.as_slice()).unwrap();
        raw[..17].copy_from_slice(b"../../escape.txt\0");
        let mut header = tar::Header::from_byte_slice(&raw[..512]).clone();
        header.set_cksum();
        raw[..512].copy_from_slice(header.as_bytes());
        traversal = zstd::encode_all(raw.as_slice(), 3).unwrap();
        assert!(extract(&traversal, &dir.path().join("b"), PackageLimits::default()).is_err());
        assert!(!dir.path().join("escape.txt").exists());
    }

    #[test]
    fn caps_are_enforced() {
        let dir = tempfile::tempdir().unwrap();
        let limits = PackageLimits {
            max_files: 1,
            max_total_bytes: 8,
            max_file_bytes: 4,
        };
        let two = build(&[("a", b"1"), ("b", b"2")]);
        assert!(extract(&two, &dir.path().join("a"), limits).is_err());
        let big = build(&[("a", b"12345")]);
        assert!(extract(&big, &dir.path().join("b"), limits).is_err());
        assert!(extract(b"not zstd", &dir.path().join("c"), limits).is_err());
        let empty = raw_tar(|_| {});
        assert!(extract(&empty, &dir.path().join("d"), limits).is_err());
    }
}
