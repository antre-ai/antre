//! "Always allow" entries of the exec allowlist: which entries an approval
//! may store, and where they are persisted.

use async_trait::async_trait;

use super::{check_dangerous, extract_first_bin};

/// Persists allowlist entries chosen with "always allow" or revoked later.
#[async_trait]
pub trait AllowlistStore: Send + Sync {
    async fn add(&self, entry: &str) -> crate::Result<()>;
    async fn remove(&self, entry: &str) -> crate::Result<()>;
}

/// Characters that chain, substitute or redirect in a shell. A prefix
/// pattern would also cover whatever follows them, so commands holding one
/// are only offered their exact form.
const SHELL_CONTROL: &[char] = &[';', '&', '|', '\n', '`', '$', '(', ')', '<', '>'];

/// The allowlist entries "always allow" may store for `command`: the exact
/// command first, then broader `prefix *` patterns, narrowest first.
///
/// Empty when the command must keep asking: dangerous commands and env-var
/// prefixes stay behind the safety floor, and a command ending in `*` would
/// read back as a pattern.
#[must_use]
pub fn always_options(command: &str) -> Vec<String> {
    let exact = command.trim();
    if exact.is_empty()
        || exact.ends_with('*')
        || check_dangerous(exact).is_some()
        || extract_first_bin(exact).is_none()
    {
        return Vec::new();
    }
    let mut options = vec![exact.to_string()];
    if exact.contains(SHELL_CONTROL) {
        return options;
    }
    let words: Vec<&str> = exact.split_whitespace().collect();
    options.extend(
        (1..words.len())
            .rev()
            .map(|count| format!("{} *", words[..count].join(" "))),
    );
    options
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offers_the_exact_command_then_wider_prefixes() {
        assert_eq!(always_options("  npm run build  "), vec![
            "npm run build".to_string(),
            "npm run *".to_string(),
            "npm *".to_string(),
        ]);
        assert_eq!(always_options("make"), vec!["make".to_string()]);
    }

    #[test]
    fn chained_commands_are_offered_only_exactly() {
        for command in [
            "git status && git push",
            "cat a | wc -l",
            "echo $(id)",
            "ls > out.txt",
        ] {
            assert_eq!(always_options(command), vec![command.to_string()]);
        }
    }

    #[test]
    fn dangerous_or_ambiguous_commands_keep_asking() {
        for command in ["", "   ", "rm -rf /", "LD_PRELOAD=/evil.so cat x", "ls *"] {
            assert!(always_options(command).is_empty(), "{command:?}");
        }
    }
}
