//! One-time conversion of `HOOK.md` files written for the pre-Claude hook
//! format (exit 1 blocks, `{"action":"modify"}` on stdout, `BeforeToolCall`
//! style event names) to the Claude Code protocol every shell hook now speaks.

use std::path::Path;

use {antre_common::hooks::HookEvent, toml_edit::DocumentMut};

/// First words of the note left in converted frontmatter; its presence marks a
/// file as already converted.
const NOTE_PREFIX: &str = "# Converted to the Claude Code hook protocol";

/// A rewritten `HOOK.md`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConvertedHook {
    pub content: String,
    /// The hook runs a command on an event that can block or modify, and it
    /// was written for the old exit codes: a guard that exits 1 would no
    /// longer block, so the hook must stay off until its handler is checked.
    pub needs_review: bool,
}

/// Rewrite `content` for the Claude protocol, or `None` when the file needs
/// no change. `today` goes into the note left in the frontmatter.
pub fn convert_hook_md(
    content: &str,
    source_path: &Path,
    today: &str,
) -> crate::Result<Option<ConvertedHook>> {
    let trimmed = content.trim_start();
    let leading = &content[..content.len() - trimmed.len()];
    let after_open = trimmed.strip_prefix("+++").ok_or_else(|| {
        crate::Error::invalid_hook_metadata(source_path, "HOOK.md must start with +++")
    })?;
    let end = after_open.find("\n+++").ok_or_else(|| {
        crate::Error::invalid_hook_metadata(source_path, "missing closing +++ in HOOK.md")
    })?;
    let frontmatter = &after_open[..end];
    let rest = &after_open[end..];

    let mut doc: DocumentMut = frontmatter.parse().map_err(|source| {
        crate::Error::external(
            format!(
                "failed to parse HOOK.md frontmatter at {}",
                source_path.display()
            ),
            source,
        )
    })?;

    let protocol = doc
        .remove("protocol")
        .and_then(|item| item.as_str().map(str::to_owned));
    let already_claude = protocol.as_deref() == Some("claude") || frontmatter.contains(NOTE_PREFIX);

    let mut renamed = false;
    let mut can_intercept = false;
    if let Some(events) = doc.get_mut("events").and_then(|item| item.as_array_mut()) {
        for value in events.iter_mut() {
            let Some(name) = value.as_str() else {
                continue;
            };
            let Ok(event) = name.parse::<HookEvent>() else {
                continue;
            };
            can_intercept |= !event.is_read_only();
            if event.as_str() != name {
                let decor = value.decor().clone();
                *value = event.as_str().into();
                *value.decor_mut() = decor;
                renamed = true;
            }
        }
    }

    let has_command = doc
        .get("command")
        .is_some_and(|item| item.as_str().is_some());
    let semantics_change = !already_claude && has_command;
    if protocol.is_none() && !renamed && !semantics_change {
        return Ok(None);
    }

    let needs_review = semantics_change && can_intercept;
    let note = if semantics_change {
        let mut note = format!(
            "{NOTE_PREFIX} on {today}: exit 2 blocks (exit 1 is now an error),\n\
             # and decisions are Claude Code JSON on stdout. See the Hooks page of the docs.\n"
        );
        if needs_review {
            note.push_str(
                "# Antre disabled this hook during the conversion: update the handler, then\n\
                 # enable it again on the Hooks page.\n",
            );
        }
        note
    } else {
        String::new()
    };

    let body = doc.to_string();
    let body = body.trim_start_matches('\n').trim_end();
    Ok(Some(ConvertedHook {
        content: format!("{leading}+++\n{note}{body}{rest}"),
        needs_review,
    }))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn convert(content: &str) -> Option<ConvertedHook> {
        convert_hook_md(content, Path::new("/tmp/hook"), "2026-11-29").unwrap()
    }

    #[test]
    fn legacy_guard_is_renamed_annotated_and_held_for_review() {
        let content = "+++\nname = \"guard\"\n# keep me\nevents = [\"BeforeToolCall\", \"AfterToolCall\"]\ncommand = \"./handler.sh\"\n+++\n\n# Guard\nBody.\n";
        let converted = convert(content).unwrap();
        assert!(converted.needs_review);
        assert!(
            converted
                .content
                .starts_with("+++\n# Converted to the Claude Code hook protocol on 2026-11-29")
        );
        assert!(
            converted
                .content
                .contains("events = [\"PreToolUse\", \"PostToolUse\"]")
        );
        assert!(converted.content.contains("# keep me"));
        assert!(converted.content.contains("disabled this hook"));
        assert!(converted.content.ends_with("\n+++\n\n# Guard\nBody.\n"));
        let parsed =
            crate::hook_metadata::parse_hook_md(&converted.content, Path::new("/tmp/hook"))
                .unwrap();
        assert_eq!(parsed.metadata.events, vec![
            HookEvent::BeforeToolCall,
            HookEvent::AfterToolCall
        ]);
        assert_eq!(parsed.body, "# Guard\nBody.");
    }

    #[test]
    fn claude_protocol_hooks_only_lose_the_protocol_key() {
        let content = "+++\nname = \"c\"\nevents = [\"BeforeToolCall\"]\ncommand = \"./h.sh\"\nprotocol = \"claude\"\n+++\n";
        let converted = convert(content).unwrap();
        assert!(!converted.needs_review);
        assert!(!converted.content.contains("protocol"));
        assert!(!converted.content.contains(NOTE_PREFIX));
        assert!(converted.content.contains("\"PreToolUse\""));
    }

    #[test]
    fn observer_hooks_are_annotated_but_stay_enabled() {
        let content = "+++\nname = \"log\"\nevents = [\"AgentEnd\"]\ncommand = \"./log.sh\"\n+++\n";
        let converted = convert(content).unwrap();
        assert!(!converted.needs_review);
        assert!(converted.content.contains(NOTE_PREFIX));
        assert!(converted.content.contains("\"Stop\""));
        assert!(!converted.content.contains("disabled this hook"));
    }

    #[test]
    fn native_protocol_key_counts_as_legacy() {
        let content = "+++\nname = \"n\"\nevents = [\"MessageReceived\"]\ncommand = \"./h.sh\"\nprotocol = \"native\"\n+++\n";
        let converted = convert(content).unwrap();
        assert!(converted.needs_review);
        assert!(!converted.content.contains("protocol ="));
    }

    #[test]
    fn hooks_without_command_only_get_renamed() {
        let content = "+++\nname = \"example\"\nevents = [\"BeforeToolCall\"]\n# command = \"./handler.sh\"\n+++\n";
        let converted = convert(content).unwrap();
        assert!(!converted.needs_review);
        assert!(!converted.content.contains(NOTE_PREFIX));
        assert!(converted.content.contains("# command = \"./handler.sh\""));
        assert!(converted.content.contains("\"PreToolUse\""));
    }

    #[test]
    fn nothing_to_do_returns_none() {
        assert!(convert("+++\nname = \"x\"\nevents = [\"SessionStart\"]\n+++\n").is_none());
    }

    #[test]
    fn converting_twice_is_a_no_op() {
        let content = "+++\nname = \"guard\"\nevents = [\"BeforeToolCall\"]\ncommand = \"./handler.sh\"\n+++\n";
        let once = convert(content).unwrap();
        assert!(convert(&once.content).is_none());
    }

    #[test]
    fn unknown_event_names_are_left_alone() {
        let content = "+++\nname = \"x\"\nevents = [\"NoSuchEvent\", \"Command\"]\n+++\n";
        let converted = convert(content).unwrap();
        assert!(
            converted
                .content
                .contains("\"NoSuchEvent\", \"SlashCommand\"")
        );
    }

    #[test]
    fn malformed_files_are_errors() {
        let path = Path::new("/tmp/hook");
        assert!(convert_hook_md("no frontmatter", path, "d").is_err());
        assert!(convert_hook_md("+++\nname = \"x\"\n", path, "d").is_err());
        assert!(convert_hook_md("+++\nname = = 1\n+++\n", path, "d").is_err());
    }
}
