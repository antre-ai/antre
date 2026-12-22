//! What the model is told right after a summary: how to read the messages
//! that follow, where the whole conversation is, and to carry on.

use {
    antre_agents::{model::LlmProvider, tool_registry::ToolRegistry},
    antre_config::ToolMode,
    antre_sessions::{compaction::SUMMARY_END, metadata::SessionEntry},
    antre_tools::policy::PolicyContext,
    serde_json::Value,
};

use crate::{
    agent_loop::effective_tool_mode,
    compaction_run::{is_compaction_message, is_session_state},
    prompt::{
        apply_runtime_tool_filters, resolve_channel_runtime_context, resolve_prompt_agent_id,
    },
};

/// The tool that reads a stored session.
const TRANSCRIPT_TOOL: &str = "sessions_history";

/// Add the note to the summary in `kept`. `readable` is the key of the
/// session when the agent may read its whole transcript.
pub(super) fn add_note(kept: &mut [Value], readable: Option<&str>) {
    let Some(index) = kept
        .iter()
        .rposition(|message| is_compaction_message(message) && !is_session_state(message))
    else {
        return;
    };
    let Some(summary) = kept[index].get("content").and_then(Value::as_str) else {
        return;
    };
    let note = note(index + 1 < kept.len(), readable);
    kept[index]["content"] = Value::String(format!("{summary}{SUMMARY_END}{note}"));
}

fn note(has_recent: bool, readable: Option<&str>) -> String {
    let mut lines = vec![
        "Older messages were replaced by the text above to make room. The user did not write it."
            .to_string(),
    ];
    if has_recent {
        lines.push(
            "The messages that follow are the most recent ones, word for word. Some may have been \
             written after the summary, whose author then did not see them: where they go further \
             than the summary or contradict it, trust the messages."
                .to_string(),
        );
    }
    lines.push(
        "The summary may have left out something that mattered. Before you say where the work \
         stands, call something blocked or done, or change direction, check it against the \
         reports, files and artifacts the summary names, and against the recent messages."
            .to_string(),
    );
    if let Some(key) = readable {
        let key = Value::from(key);
        lines.push(format!(
            "The whole conversation is still stored. When you need an exact detail that is not \
             here, or the summary seems to have lost a thread, read it with the `{TRANSCRIPT_TOOL}` tool (key {key}; `offset` skips the newest \
             messages) rather than guess, a few messages at a time."
        ));
    }
    lines.push(
        "Carry on with the work where it stopped: no recap, no mention of the summary, and no \
         question the conversation already answers."
            .to_string(),
    );
    lines.join("\n")
}

/// Whether the agent of this session can call [`TRANSCRIPT_TOOL`].
pub(super) fn can_read_transcript(
    registry: &ToolRegistry,
    provider: &dyn LlmProvider,
    session_key: &str,
    entry: Option<&SessionEntry>,
    sandboxed: bool,
) -> bool {
    if matches!(effective_tool_mode(provider), ToolMode::Off) {
        return false;
    }
    let channel = resolve_channel_runtime_context(session_key, entry);
    let policy = PolicyContext {
        agent_id: resolve_prompt_agent_id(entry),
        provider: Some(provider.name().to_string()),
        channel: channel.channel_type,
        channel_account_id: channel.account_id,
        group_id: channel.chat_type,
        sender_id: None,
        sandboxed,
    };
    let mcp_disabled = entry.and_then(|entry| entry.mcp_disabled).unwrap_or(false);
    let config = antre_config::discover_and_load();
    apply_runtime_tool_filters(registry, &config, &[], mcp_disabled, &policy)
        .get(TRANSCRIPT_TOOL)
        .is_some()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, antre_sessions::compaction::summary_body, serde_json::json};

    fn kept(recent: bool) -> Vec<Value> {
        let mut kept = vec![
            json!({"role": "user", "content": "first"}),
            json!({"role": "user", "content": "[Conversation Summary]\n\nnotes"}),
        ];
        if recent {
            kept.push(json!({"role": "user", "content": "recent"}));
        }
        kept
    }

    fn text(kept: &[Value]) -> &str {
        kept[1]["content"].as_str().unwrap()
    }

    #[test]
    fn the_note_follows_the_summary_and_is_not_part_of_it() {
        let mut messages = kept(true);
        add_note(&mut messages, Some("session:\"a\""));
        assert_eq!(summary_body(&messages), Some("notes"));
        let text = text(&messages);
        assert!(text.contains("word for word"));
        assert!(text.contains("did not see them"));
        assert!(text.contains(r#"key "session:\"a\"""#), "{text}");
        assert!(text.contains("no recap"));
        assert!(text.contains("lost a thread"));
        assert_eq!(messages[0]["content"], "first");
    }

    #[test]
    fn it_asks_to_check_the_sources_before_saying_where_the_work_stands() {
        for (recent, readable) in [(true, Some("main")), (false, None)] {
            let mut messages = kept(recent);
            add_note(&mut messages, readable);
            let text = text(&messages);
            assert!(text.contains("may have left out"), "{text}");
            assert!(text.contains("call something blocked or done"), "{text}");
            assert!(text.contains("reports, files and artifacts"), "{text}");
        }
    }

    #[test]
    fn it_only_claims_what_is_true() {
        let mut messages = kept(false);
        add_note(&mut messages, None);
        assert!(!text(&messages).contains("word for word"));
        assert!(!text(&messages).contains(TRANSCRIPT_TOOL));

        let mut no_summary = vec![json!({"role": "user", "content": "x"})];
        add_note(&mut no_summary, None);
        assert_eq!(no_summary[0]["content"], "x");
    }
}
