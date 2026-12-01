//! `@path` mentions in a chat message, resolved against the session's
//! working directory so the agent knows exactly which files and folders the
//! user means.

use std::path::{Path, PathBuf};

/// Mentions resolved per message; more are left as plain text.
const MAX_MENTIONS: usize = 20;

/// A mention that names an existing file or folder inside the root.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mention {
    /// The path as the user wrote it after `@`.
    pub reference: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub size_bytes: Option<u64>,
}

/// The `@path` tokens of `text` that name a file or folder under `root`.
/// A token is `@` at the start or after whitespace; trailing punctuation is
/// not part of the path. Paths that leave `root` (through `..` or a symlink)
/// are ignored.
#[must_use]
pub fn resolve_mentions(root: &Path, text: &str) -> Vec<Mention> {
    let Ok(root) = root.canonicalize() else {
        return Vec::new();
    };
    let mut mentions: Vec<Mention> = Vec::new();
    for reference in mention_tokens(text) {
        if mentions.len() >= MAX_MENTIONS {
            break;
        }
        if mentions
            .iter()
            .any(|mention| mention.reference == reference)
        {
            continue;
        }
        let Some(mention) = resolve(&root, reference) else {
            continue;
        };
        mentions.push(mention);
    }
    mentions
}

fn mention_tokens(text: &str) -> impl Iterator<Item = &str> {
    text.split_whitespace()
        .filter_map(|word| word.strip_prefix('@'))
        .map(|token| {
            token.trim_end_matches(|c: char| {
                matches!(
                    c,
                    '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '"' | '\''
                )
            })
        })
        .filter(|token| !token.is_empty())
}

fn resolve(root: &Path, reference: &str) -> Option<Mention> {
    let relative = reference.trim_end_matches('/');
    if relative.is_empty() || Path::new(relative).is_absolute() {
        return None;
    }
    let path = root.join(relative).canonicalize().ok()?;
    if !path.starts_with(root) || path == root {
        return None;
    }
    let metadata = std::fs::metadata(&path).ok()?;
    Some(Mention {
        reference: reference.to_string(),
        is_dir: metadata.is_dir(),
        size_bytes: metadata.is_file().then_some(metadata.len()),
        path,
    })
}

/// The context block a model gets for `mentions`, or `None` when empty.
#[must_use]
pub fn format_mentions_context(mentions: &[Mention]) -> Option<String> {
    if mentions.is_empty() {
        return None;
    }
    let lines: Vec<String> = mentions
        .iter()
        .map(|mention| {
            let kind = if mention.is_dir {
                "folder".to_string()
            } else {
                mention
                    .size_bytes
                    .map_or_else(|| "file".to_string(), |size| format!("file, {size} bytes"))
            };
            format!(
                "@{} → {} ({kind})",
                mention.reference,
                mention.path.display()
            )
        })
        .collect();
    Some(format!(
        "[Mentioned paths, readable with your file tools]\n{}",
        lines.join("\n")
    ))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src/chat")).unwrap();
        std::fs::write(dir.path().join("src/main.rs"), "fn main() {}").unwrap();
        std::fs::write(dir.path().join("README.md"), "hi").unwrap();
        dir
    }

    #[test]
    fn files_and_folders_resolve_inside_the_root() {
        let dir = tree();
        let mentions = resolve_mentions(
            dir.path(),
            "Look at @src/main.rs, then @src/chat/ and @README.md.",
        );
        let root = dir.path().canonicalize().unwrap();
        assert_eq!(mentions.len(), 3);
        assert_eq!(mentions[0].reference, "src/main.rs");
        assert_eq!(mentions[0].path, root.join("src/main.rs"));
        assert_eq!(mentions[0].size_bytes, Some(12));
        assert!(!mentions[0].is_dir);
        assert_eq!(mentions[1].reference, "src/chat/");
        assert!(mentions[1].is_dir);
        assert_eq!(mentions[1].size_bytes, None);
        assert_eq!(mentions[2].reference, "README.md");
    }

    #[test]
    fn missing_escaping_and_non_mention_tokens_are_ignored() {
        let dir = tree();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.txt"), "x").unwrap();
        let escape = format!(
            "@../{}/secret.txt",
            outside.path().file_name().unwrap().to_string_lossy()
        );
        let text = format!(
            "mail me at me@example.com, @nope.rs, @/etc/passwd, @. {escape} @src/main.rs @src/main.rs"
        );
        let mentions = resolve_mentions(dir.path(), &text);
        assert_eq!(mentions.len(), 1);
        assert_eq!(mentions[0].reference, "src/main.rs");
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_out_of_the_root_are_ignored() {
        let dir = tree();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.txt"), "x").unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        assert!(resolve_mentions(dir.path(), "@link/secret.txt").is_empty());
    }

    #[test]
    fn the_context_lists_each_path_with_its_kind() {
        let dir = tree();
        let mentions = resolve_mentions(dir.path(), "@src/main.rs @src/");
        let context = format_mentions_context(&mentions).unwrap();
        assert!(context.starts_with("[Mentioned paths"));
        assert!(context.contains("@src/main.rs → "));
        assert!(context.contains("(file, 12 bytes)"));
        assert!(context.contains("@src/ → "));
        assert!(context.contains("(folder)"));
        assert!(format_mentions_context(&[]).is_none());
    }
}
