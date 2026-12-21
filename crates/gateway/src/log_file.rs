//! Size-capped JSONL file behind the live logs.
//!
//! The active file rotates to `<name>.1`, `<name>.2`, … once it reaches its cap,
//! and the oldest rotation is dropped, so the logs never take more than
//! `max_bytes * (kept + 1)` on disk.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

/// Size at which the active file rotates.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// Rotated files kept next to the active one.
pub const KEPT_ROTATIONS: usize = 3;

pub struct RotatingLogFile {
    path: PathBuf,
    file: File,
    written: u64,
    max_bytes: u64,
    kept: usize,
}

impl RotatingLogFile {
    /// Open `path` for appending. A file already over the cap, written before
    /// rotation existed, is cut down to its last `max_bytes`.
    pub fn open(path: PathBuf, max_bytes: u64, kept: usize) -> io::Result<Self> {
        let written = trim_to_tail(&path, max_bytes)?;
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok(Self {
            path,
            file,
            written,
            max_bytes,
            kept,
        })
    }

    /// Append one line, rotating first when it would cross the cap.
    pub fn write_line(&mut self, line: &str) -> io::Result<()> {
        let len = line.len() as u64 + 1;
        if self.written > 0 && self.written + len > self.max_bytes {
            self.rotate()?;
        }
        writeln!(self.file, "{line}")?;
        self.written += len;
        Ok(())
    }

    fn rotate(&mut self) -> io::Result<()> {
        self.file.flush()?;
        if self.kept == 0 {
            self.file = File::create(&self.path)?;
        } else {
            for index in (1..self.kept).rev() {
                rename_if_exists(
                    &rotated_path(&self.path, index),
                    &rotated_path(&self.path, index + 1),
                )?;
            }
            fs::rename(&self.path, rotated_path(&self.path, 1))?;
            self.file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&self.path)?;
        }
        self.written = 0;
        Ok(())
    }
}

/// `logs.jsonl` → `logs.jsonl.<index>`.
#[must_use]
pub fn rotated_path(path: &Path, index: usize) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(format!(".{index}"));
    PathBuf::from(name)
}

/// The files that exist for `path`, oldest first, the active file last.
#[must_use]
pub fn existing_files(path: &Path, kept: usize) -> Vec<PathBuf> {
    (1..=kept)
        .rev()
        .map(|index| rotated_path(path, index))
        .chain(std::iter::once(path.to_path_buf()))
        .filter(|candidate| candidate.is_file())
        .collect()
}

fn rename_if_exists(from: &Path, to: &Path) -> io::Result<()> {
    match fs::rename(from, to) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Keep the last `max_bytes` of `path`, from the first whole line, and return
/// the resulting size.
fn trim_to_tail(path: &Path, max_bytes: u64) -> io::Result<u64> {
    let len = match fs::metadata(path) {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    if len <= max_bytes {
        return Ok(len);
    }

    let mut source = File::open(path)?;
    source.seek(SeekFrom::Start(len - max_bytes))?;
    let mut reader = BufReader::new(source);
    let mut partial = Vec::new();
    reader.read_until(b'\n', &mut partial)?;

    let mut staging_name = path.as_os_str().to_owned();
    staging_name.push(".trim");
    let staging = PathBuf::from(staging_name);
    let mut target = File::create(&staging)?;
    let kept = io::copy(&mut reader, &mut target)?;
    target.sync_all()?;
    fs::rename(&staging, path)?;
    Ok(kept)
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn read(path: &Path) -> String {
        fs::read_to_string(path).unwrap()
    }

    #[test]
    fn rotates_when_the_cap_is_reached() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        let mut file = RotatingLogFile::open(path.clone(), 10, 2).unwrap();

        file.write_line("aaaa").unwrap();
        file.write_line("bbbb").unwrap();
        file.write_line("cccc").unwrap();

        assert_eq!(read(&rotated_path(&path, 1)), "aaaa\nbbbb\n");
        assert_eq!(read(&path), "cccc\n");
    }

    #[test]
    fn drops_the_oldest_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        let mut file = RotatingLogFile::open(path.clone(), 5, 2).unwrap();

        for line in ["1111", "2222", "3333", "4444"] {
            file.write_line(line).unwrap();
        }

        assert_eq!(read(&rotated_path(&path, 2)), "2222\n");
        assert_eq!(read(&rotated_path(&path, 1)), "3333\n");
        assert_eq!(read(&path), "4444\n");
        assert!(!rotated_path(&path, 3).exists());
    }

    #[test]
    fn without_rotations_the_file_starts_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        let mut file = RotatingLogFile::open(path.clone(), 5, 0).unwrap();

        file.write_line("1111").unwrap();
        file.write_line("2222").unwrap();

        assert_eq!(read(&path), "2222\n");
        assert!(!rotated_path(&path, 1).exists());
    }

    #[test]
    fn a_line_longer_than_the_cap_is_still_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        let mut file = RotatingLogFile::open(path.clone(), 4, 1).unwrap();

        file.write_line("long line").unwrap();

        assert_eq!(read(&path), "long line\n");
    }

    #[test]
    fn reopening_counts_what_is_already_there() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        fs::write(&path, "aaaa\n").unwrap();

        let mut file = RotatingLogFile::open(path.clone(), 10, 1).unwrap();
        file.write_line("bbbb").unwrap();
        file.write_line("cccc").unwrap();

        assert_eq!(read(&rotated_path(&path, 1)), "aaaa\nbbbb\n");
        assert_eq!(read(&path), "cccc\n");
    }

    #[test]
    fn an_oversized_file_keeps_its_last_whole_lines() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        fs::write(&path, "first line\nsecond\nthird\n").unwrap();

        let mut file = RotatingLogFile::open(path.clone(), 12, 1).unwrap();
        assert_eq!(read(&path), "third\n");

        file.write_line("four").unwrap();
        assert_eq!(read(&path), "third\nfour\n");
    }

    #[test]
    fn existing_files_lists_oldest_first() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs.jsonl");
        fs::write(&path, "").unwrap();
        fs::write(rotated_path(&path, 2), "").unwrap();

        assert_eq!(existing_files(&path, 3), vec![rotated_path(&path, 2), path]);
    }
}
