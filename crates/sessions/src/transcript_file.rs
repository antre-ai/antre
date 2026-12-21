//! Writes to a transcript file that no reader or appender sees half done.
//!
//! A rewrite fills a new file next to the transcript and renames it over the
//! old one, so a reader that opened the transcript keeps reading a whole file
//! (the old one) and a reader that opens it later gets the whole new one.
//! Writers hold the file lock of the transcript they found at the path; an
//! appender that finds the path replaced while it waited reopens it, so a line
//! is never written to a file that was renamed away.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufWriter, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use {
    crate::{Error, Result},
    fd_lock::RwLock,
};

/// Reopen attempts when the transcript keeps being replaced under a writer.
const MAX_REOPENS: usize = 16;

/// Run `write` on the transcript at `path`, opened with `options` and locked,
/// once the locked file is still the one at `path`.
fn with_locked<T>(
    path: &Path,
    options: &OpenOptions,
    write: impl FnOnce(&mut File) -> Result<T>,
) -> Result<T> {
    let mut write = Some(write);
    for _ in 0..MAX_REOPENS {
        let mut lock = RwLock::new(options.open(path)?);
        let mut guard = lock
            .write()
            .map_err(|error| Error::lock_failed(error.to_string()))?;
        if !still_at(&guard, path)? {
            continue;
        }
        let write = write
            .take()
            .ok_or_else(|| Error::message("transcript write ran twice"))?;
        return write(&mut guard);
    }
    Err(Error::message("the session file kept being replaced"))
}

#[cfg(unix)]
fn still_at(file: &File, path: &Path) -> Result<bool> {
    use std::os::unix::fs::MetadataExt;
    let open = file.metadata()?;
    match fs::metadata(path) {
        Ok(current) => Ok(open.dev() == current.dev() && open.ino() == current.ino()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

#[cfg(not(unix))]
fn still_at(_file: &File, _path: &Path) -> Result<bool> {
    Ok(true)
}

/// Append one line (without its line end) to the transcript.
pub(crate) fn append_line(path: &Path, line: &str) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut options = OpenOptions::new();
    options.create(true).append(true);
    with_locked(path, &options, |file| {
        let mut bytes = Vec::with_capacity(line.len() + 1);
        bytes.extend_from_slice(line.as_bytes());
        bytes.push(b'\n');
        file.write_all(&bytes)?;
        Ok(())
    })
}

fn temporary_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    path.with_file_name(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()))
}

/// Replace the transcript with its first `keep_bytes` bytes followed by what
/// `write_rest` writes. `write_rest` also gets the locked current file, to
/// copy what was appended since the caller looked at it.
pub(crate) fn rewrite(
    path: &Path,
    keep_bytes: u64,
    write_rest: impl FnOnce(&mut File, &mut dyn Write) -> Result<()>,
) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temporary = temporary_path(path);
    let mut options = OpenOptions::new();
    options.create(true).read(true).append(true);
    let written = with_locked(path, &options, |current| {
        let mut out = BufWriter::new(
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)?,
        );
        current.seek(SeekFrom::Start(0))?;
        let copied = io::copy(&mut Read::take(&mut *current, keep_bytes), &mut out)?;
        if copied != keep_bytes {
            return Err(Error::message("session history changed while it was read"));
        }
        write_rest(current, &mut out)?;
        let file = out.into_inner().map_err(|error| error.into_error())?;
        file.sync_all()?;
        fs::rename(&temporary, path)?;
        crate::transcript_index::note_rewrite();
        Ok(())
    });
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

/// Replace the whole transcript with `lines`, one JSON value per line.
pub(crate) fn replace<I, S>(path: &Path, lines: I) -> Result<()>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    rewrite(path, 0, |_, out| {
        for line in lines {
            out.write_all(line.as_ref().as_bytes())?;
            out.write_all(b"\n")?;
        }
        Ok(())
    })
}

/// Copy bytes `from..to` of `file` to `out`.
pub(crate) fn copy_range(file: &mut File, from: u64, to: u64, out: &mut dyn Write) -> Result<()> {
    if to <= from {
        return Ok(());
    }
    file.seek(SeekFrom::Start(from))?;
    let copied = io::copy(&mut Read::take(&mut *file, to - from), out)?;
    if copied != to - from {
        return Err(Error::message("session history changed while it was read"));
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn rewrite_keeps_the_prefix_and_writes_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.jsonl");
        fs::write(&path, "a\nb\nc\n").unwrap();
        rewrite(&path, 2, |_, out| {
            out.write_all(b"x\n")?;
            Ok(())
        })
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "a\nx\n");
        let leftovers: Vec<_> = fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(leftovers.len(), 1, "no temporary file is left behind");
    }

    #[test]
    fn a_reader_that_opened_the_old_file_reads_it_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.jsonl");
        fs::write(&path, "one\ntwo\nthree\n").unwrap();
        let mut reader = File::open(&path).unwrap();
        replace(&path, ["new"]).unwrap();
        let mut old = String::new();
        reader.read_to_string(&mut old).unwrap();
        assert_eq!(old, "one\ntwo\nthree\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "new\n");
    }

    #[test]
    fn an_append_after_a_rewrite_lands_in_the_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.jsonl");
        append_line(&path, "a").unwrap();
        replace(&path, ["b"]).unwrap();
        append_line(&path, "c").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "b\nc\n");
    }

    #[test]
    fn a_failed_rewrite_leaves_the_file_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.jsonl");
        fs::write(&path, "a\nb\n").unwrap();
        let failed = rewrite(&path, 2, |_, _| Err(Error::message("disk full")));
        assert!(failed.is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "a\nb\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn rewrite_refuses_a_prefix_longer_than_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.jsonl");
        fs::write(&path, "a\n").unwrap();
        assert!(rewrite(&path, 10, |_, _| Ok(())).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "a\n");
    }
}
