//! `@path` imports in context files, as Claude Code reads them in `CLAUDE.md`.
//!
//! `@docs/style.md` pulls that file into the context after the file that
//! imports it. Relative paths resolve from the importing file's directory,
//! imports nest up to four hops, and text in code spans or fenced code blocks
//! is never an import. Unlike Claude Code, which asks before loading an import
//! from outside the working directory, Antre has no one to ask: imports that
//! leave the project directory are skipped with a warning, so a repository's
//! `CLAUDE.md` cannot pull `@~/.ssh/id_ed25519` into a prompt.

use std::path::{Path, PathBuf};

/// Claude Code's documented limit.
pub const MAX_IMPORT_DEPTH: usize = 4;

/// Larger files are not imported.
pub const MAX_IMPORT_BYTES: u64 = 256 * 1024;

/// The `@path` references in `content`, in order, with `\ ` unescaped.
#[must_use]
pub fn find_imports(content: &str) -> Vec<String> {
    let mut imports = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in content.lines() {
        let trimmed = line.trim_start();
        if let Some(marker) = fence_marker(trimmed) {
            match fence {
                None => fence = Some(marker),
                Some((ch, len)) if marker.0 == ch && marker.1 >= len => fence = None,
                Some(_) => {},
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        imports.extend(imports_in_line(&strip_code_spans(line)));
    }
    imports
}

/// A fence opener or closer: three or more backticks or tildes.
fn fence_marker(line: &str) -> Option<(char, usize)> {
    let ch = line.chars().next().filter(|ch| *ch == '`' || *ch == '~')?;
    let len = line.chars().take_while(|c| *c == ch).count();
    (len >= 3).then_some((ch, len))
}

/// Replace inline code spans with spaces so their text is never parsed.
fn strip_code_spans(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] != '`' {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let run = chars[i..].iter().take_while(|c| **c == '`').count();
        let close = (i + run..chars.len()).find(|&j| {
            chars[j..].iter().take_while(|c| **c == '`').count() == run
                && chars.get(j.wrapping_sub(1)) != Some(&'`')
        });
        match close {
            Some(j) => {
                out.extend(std::iter::repeat_n(' ', j + run - i));
                i = j + run;
            },
            None => {
                out.extend(&chars[i..i + run]);
                i += run;
            },
        }
    }
    out
}

fn imports_in_line(line: &str) -> Vec<String> {
    let chars: Vec<char> = line.chars().collect();
    let mut imports = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let at_start = i == 0 || chars[i - 1].is_whitespace();
        if chars[i] != '@' || !at_start {
            i += 1;
            continue;
        }
        let mut path = String::new();
        let mut j = i + 1;
        while j < chars.len() {
            match chars[j] {
                '\\' if chars.get(j + 1) == Some(&' ') => {
                    path.push(' ');
                    j += 2;
                },
                ch if ch.is_whitespace() => break,
                ch => {
                    path.push(ch);
                    j += 1;
                },
            }
        }
        // A quoted path is not an import, as in Claude Code.
        if !path.is_empty() && !path.starts_with(['"', '\'']) {
            imports.push(path);
        }
        i = j;
    }
    imports
}

/// Why an import was not loaded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkippedImport {
    /// Resolves outside the project directory, or uses `~`.
    External(String),
    /// Too large to import.
    TooLarge(String),
    /// More than [`MAX_IMPORT_DEPTH`] hops from a context file.
    TooDeep(String),
}

impl SkippedImport {
    #[must_use]
    pub fn message(&self) -> String {
        match self {
            Self::External(path) => {
                format!("import @{path} skipped: it is outside the project directory")
            },
            Self::TooLarge(path) => format!(
                "import @{path} skipped: larger than {} KiB",
                MAX_IMPORT_BYTES / 1024
            ),
            Self::TooDeep(path) => {
                format!("import @{path} skipped: more than {MAX_IMPORT_DEPTH} nested imports")
            },
        }
    }
}

/// What an `@path` reference points to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImportTarget {
    File(PathBuf),
    Skipped(SkippedImport),
    /// Not an existing file: an `@mention`, a typo, a directory.
    NotAFile,
}

/// Resolve `raw` from the directory of the importing file, keeping it inside
/// `root` (both canonical).
#[must_use]
pub fn resolve_import(raw: &str, base_dir: &Path, root: &Path) -> ImportTarget {
    if raw.starts_with('~') {
        return ImportTarget::Skipped(SkippedImport::External(raw.to_string()));
    }
    let trimmed = raw.trim_end_matches(['.', ',', ';', ':', '!', '?', ')']);
    let candidates = [raw, trimmed];
    let candidates = if trimmed.is_empty() || trimmed == raw {
        &candidates[..1]
    } else {
        &candidates[..]
    };
    for candidate in candidates {
        // A missing target is a mention or a typo, not an import.
        let Ok(canonical) = base_dir.join(candidate).canonicalize() else {
            continue;
        };
        if !canonical.starts_with(root) {
            return ImportTarget::Skipped(SkippedImport::External(raw.to_string()));
        }
        let Ok(metadata) = canonical.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        if metadata.len() > MAX_IMPORT_BYTES {
            return ImportTarget::Skipped(SkippedImport::TooLarge(raw.to_string()));
        }
        return ImportTarget::File(canonical);
    }
    ImportTarget::NotAFile
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_imports_outside_code() {
        let content = "See @AGENTS.md and @docs/style.md.\n\
                       Mail me@example.com, ping @ alone.\n\
                       `@inline/code.md` stays literal, ``a `@x` b`` too.\n\
                       ```md\n@fenced.md\n```\n\
                       ~~~~\n@tilde.md\n~~~\n~~~~\n\
                       @Design\\ Docs/api.md @\"quoted.md\"\n";
        assert_eq!(find_imports(content), vec![
            "AGENTS.md",
            "docs/style.md.",
            "Design Docs/api.md"
        ]);
    }

    #[test]
    fn unclosed_code_span_is_plain_text() {
        assert_eq!(find_imports("a ` @x.md"), vec!["x.md"]);
    }

    fn project() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::write(root.join("docs/style.md"), "style").unwrap();
        std::fs::write(tmp.path().join("secret.txt"), "secret").unwrap();
        let root = root.canonicalize().unwrap();
        (tmp, root)
    }

    #[test]
    fn resolves_relative_paths_and_trailing_punctuation() {
        let (_tmp, root) = project();
        let expected = ImportTarget::File(root.join("docs/style.md"));
        assert_eq!(resolve_import("docs/style.md", &root, &root), expected);
        assert_eq!(resolve_import("docs/style.md.", &root, &root), expected);
        assert_eq!(
            resolve_import("style.md", &root.join("docs"), &root),
            expected
        );
        assert_eq!(
            resolve_import(
                &root.join("docs/style.md").display().to_string(),
                &root,
                &root
            ),
            expected
        );
    }

    #[test]
    fn refuses_paths_outside_the_project() {
        let (_tmp, root) = project();
        for raw in ["../secret.txt", "~/.ssh/id_ed25519", "/etc/hosts"] {
            assert_eq!(
                resolve_import(raw, &root, &root),
                ImportTarget::Skipped(SkippedImport::External(raw.to_string())),
                "{raw}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_that_leave_the_project() {
        let (tmp, root) = project();
        std::os::unix::fs::symlink(tmp.path().join("secret.txt"), root.join("link.md")).unwrap();
        assert_eq!(
            resolve_import("link.md", &root, &root),
            ImportTarget::Skipped(SkippedImport::External("link.md".into()))
        );
    }

    #[test]
    fn mentions_directories_and_big_files_are_not_imported() {
        let (_tmp, root) = project();
        assert_eq!(
            resolve_import("someone", &root, &root),
            ImportTarget::NotAFile
        );
        assert_eq!(
            resolve_import("../missing.md", &root, &root),
            ImportTarget::NotAFile
        );
        assert_eq!(resolve_import("docs", &root, &root), ImportTarget::NotAFile);
        let big = root.join("big.md");
        std::fs::write(&big, vec![
            b'a';
            usize::try_from(MAX_IMPORT_BYTES).unwrap() + 1
        ])
        .unwrap();
        assert_eq!(
            resolve_import("big.md", &root, &root),
            ImportTarget::Skipped(SkippedImport::TooLarge("big.md".into()))
        );
    }
}
