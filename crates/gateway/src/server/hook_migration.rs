//! One-time startup conversion of shell hooks to the Claude Code protocol.
//!
//! Hooks that can block and were written for the old exit codes are disabled
//! rather than left running with a meaning their author did not intend: a
//! guard that exits 1 to block would silently stop blocking.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use {
    antre_common::hooks::HookEvent,
    antre_plugins::{
        hook_discovery::{FsHookDiscoverer, HookDiscoverer},
        hook_migration::convert_hook_md,
    },
    tracing::{info, warn},
};

/// Written under `data_dir()/hooks` once the conversion has run.
const MARKER: &str = ".claude-hook-protocol";

const MARKER_TEXT: &str = "Antre converted the hooks in this directory to the Claude Code hook \
                           protocol. Delete this file to run the conversion again.\n";

/// A hook file the conversion rewrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ConvertedHookFile {
    pub name: String,
    pub dir: PathBuf,
    pub needs_review: bool,
}

/// Convert legacy user hooks and `antre.toml` hooks, once per data directory.
pub(crate) async fn convert_legacy_hooks(
    config_hooks: &[antre_config::schema::ShellHookConfigEntry],
) {
    let hooks_root = antre_config::data_dir().join("hooks");
    let marker = hooks_root.join(MARKER);
    if marker.exists() {
        return;
    }

    let discovered = FsHookDiscoverer::new(FsHookDiscoverer::default_paths())
        .discover()
        .await
        .unwrap_or_default();
    let candidates: Vec<(String, PathBuf)> = discovered
        .iter()
        .map(|(parsed, _source)| (parsed.metadata.name.clone(), parsed.source_path.clone()))
        .filter(|(_name, dir)| !super::hooks::is_current_seed(dir))
        .collect();

    #[cfg(feature = "mods")]
    let held_back = crate::mods::shell_hook_approvals(candidates.clone()).await;

    let today = time::OffsetDateTime::now_utc().date().to_string();
    let converted = convert_hook_files(&candidates, &today);

    #[cfg(feature = "mods")]
    for hook in converted
        .iter()
        .filter(|hook| !held_back.contains_key(&hook.name))
    {
        if let Err(error) = crate::mods::approve_shell_hook(&hook.name, hook.dir.clone()).await {
            warn!(hook = %hook.name, %error, "could not re-approve converted hook");
        }
    }

    let mut to_disable: Vec<String> = converted
        .iter()
        .filter(|hook| hook.needs_review)
        .map(|hook| hook.name.clone())
        .collect();
    to_disable.extend(blocking_config_hooks(config_hooks));
    if !to_disable.is_empty() {
        let mut disabled = crate::methods::load_disabled_hooks();
        disabled.extend(to_disable.iter().cloned());
        if let Err(error) = crate::methods::save_disabled_hooks(&disabled) {
            warn!(%error, "could not persist hooks disabled by the Claude protocol conversion");
        }
    }

    for hook in &converted {
        warn!(
            hook = %hook.name,
            path = %hook.dir.display(),
            disabled = hook.needs_review,
            "converted HOOK.md to the Claude Code hook protocol (exit 2 blocks, exit 1 is now an error)"
        );
    }
    for name in blocking_config_hooks(config_hooks) {
        warn!(
            hook = %name,
            "antre.toml hook can block and now speaks the Claude Code hook protocol; \
             disabled until you update its handler and enable it on the Hooks page"
        );
    }
    if !converted.is_empty() || !to_disable.is_empty() {
        info!(
            converted = converted.len(),
            disabled = to_disable.len(),
            "shell hook conversion to the Claude Code protocol finished"
        );
    }

    if let Err(error) =
        std::fs::create_dir_all(&hooks_root).and_then(|()| std::fs::write(&marker, MARKER_TEXT))
    {
        warn!(%error, "could not record the hook protocol conversion; it will run again");
    }
}

/// Rewrite each hook's `HOOK.md` in place. Files that fail to convert are
/// logged and left untouched.
pub(crate) fn convert_hook_files(
    hooks: &[(String, PathBuf)],
    today: &str,
) -> Vec<ConvertedHookFile> {
    hooks
        .iter()
        .filter_map(|(name, dir)| match convert_one(dir, today) {
            Ok(Some(needs_review)) => Some(ConvertedHookFile {
                name: name.clone(),
                dir: dir.clone(),
                needs_review,
            }),
            Ok(None) => None,
            Err(error) => {
                warn!(hook = %name, path = %dir.display(), %error, "could not convert HOOK.md");
                None
            },
        })
        .collect()
}

fn convert_one(dir: &Path, today: &str) -> anyhow::Result<Option<bool>> {
    let path = dir.join("HOOK.md");
    let content = std::fs::read_to_string(&path)?;
    let Some(converted) = convert_hook_md(&content, dir, today)? else {
        return Ok(None);
    };
    std::fs::write(&path, converted.content)?;
    Ok(Some(converted.needs_review))
}

/// `antre.toml` hooks cannot be rewritten safely, so every one subscribed to
/// an event that can block or modify is disabled instead.
fn blocking_config_hooks(hooks: &[antre_config::schema::ShellHookConfigEntry]) -> Vec<String> {
    hooks
        .iter()
        .filter(|hook| {
            hook.events.iter().any(|event| {
                event
                    .parse::<HookEvent>()
                    .is_ok_and(|event| !event.is_read_only())
            })
        })
        .map(|hook| hook.name.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect()
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, std::collections::HashMap};

    fn write_hook(root: &Path, name: &str, frontmatter: &str) -> PathBuf {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("HOOK.md"),
            format!("+++\nname = \"{name}\"\n{frontmatter}+++\n\nBody\n"),
        )
        .unwrap();
        dir
    }

    #[test]
    fn converts_files_and_reports_which_need_review() {
        let tmp = tempfile::tempdir().unwrap();
        let guard = write_hook(
            tmp.path(),
            "guard",
            "events = [\"BeforeToolCall\"]\ncommand = \"./h.sh\"\n",
        );
        let logger = write_hook(
            tmp.path(),
            "logger",
            "events = [\"AgentEnd\"]\ncommand = \"./h.sh\"\n",
        );
        let modern = write_hook(tmp.path(), "modern", "events = [\"SessionStart\"]\n");
        let broken = tmp.path().join("broken");
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::write(broken.join("HOOK.md"), "no frontmatter").unwrap();

        let hooks = [
            ("guard".to_string(), guard.clone()),
            ("logger".to_string(), logger.clone()),
            ("modern".to_string(), modern.clone()),
            ("broken".to_string(), broken.clone()),
        ];
        let converted = convert_hook_files(&hooks, "2026-11-29");

        assert_eq!(converted, vec![
            ConvertedHookFile {
                name: "guard".into(),
                dir: guard.clone(),
                needs_review: true,
            },
            ConvertedHookFile {
                name: "logger".into(),
                dir: logger,
                needs_review: false,
            },
        ]);
        let guard_md = std::fs::read_to_string(guard.join("HOOK.md")).unwrap();
        assert!(guard_md.contains("\"PreToolUse\""));
        assert_eq!(
            std::fs::read_to_string(broken.join("HOOK.md")).unwrap(),
            "no frontmatter"
        );
        assert!(convert_hook_files(&hooks, "2026-11-30").is_empty());
    }

    #[test]
    fn only_config_hooks_that_can_block_are_disabled() {
        let entry = |name: &str, events: &[&str]| antre_config::schema::ShellHookConfigEntry {
            name: name.into(),
            command: "./h.sh".into(),
            events: events.iter().map(|event| event.to_string()).collect(),
            timeout: 10,
            env: HashMap::new(),
        };
        let mut names = blocking_config_hooks(&[
            entry("guard", &["BeforeToolCall"]),
            entry("inbound", &["AgentEnd", "MessageReceived"]),
            entry("logger", &["PostToolUse", "SessionEnd"]),
            entry("typo", &["NoSuchEvent"]),
        ]);
        names.sort();
        assert_eq!(names, vec!["guard", "inbound"]);
    }
}
