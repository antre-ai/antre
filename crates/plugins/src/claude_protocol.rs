//! Claude Code wire format spoken by every shell hook.
//!
//! stdin carries the payload with Claude field names (`hook_event_name`,
//! `session_id`, `tool_input`, `tool_response`); exit code 2 blocks with
//! stderr as the reason; on exit 0, stdout may carry a JSON decision, or plain
//! text for the model on the events that take some.
//! `hookSpecificOutput.updatedPayload` is an Antre extension for events
//! Claude Code does not have (see `docs/src/hooks.md`).

use {
    serde::Deserialize,
    serde_json::{Map, Value},
};

use {
    crate::hooks::{HookAction, HookEvent, HookPayload},
    antre_common::{Error as HookError, Result as HookResult},
};

/// Build the Claude-style stdin document for `payload`.
pub fn claude_stdin(event: HookEvent, payload: &HookPayload) -> HookResult<String> {
    let value = serde_json::to_value(payload)
        .map_err(|source| HookError::message(format!("failed to serialize payload: {source}")))?;
    let mut object = match value {
        Value::Object(object) => object,
        other => {
            let mut object = Map::new();
            object.insert("payload".into(), other);
            object
        },
    };
    object.remove("event");
    for (from, to) in [
        ("session_key", "session_id"),
        ("arguments", "tool_input"),
        ("result", "tool_response"),
    ] {
        if let Some(value) = object.remove(from) {
            object.insert(to.into(), value);
        }
    }
    object.insert(
        "hook_event_name".into(),
        Value::String(event.as_str().into()),
    );
    serde_json::to_string(&Value::Object(object))
        .map_err(|source| HookError::message(format!("failed to serialize payload: {source}")))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeOutput {
    #[serde(default)]
    decision: Option<String>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default, rename = "continue")]
    keep_going: Option<bool>,
    #[serde(default)]
    stop_reason: Option<String>,
    #[serde(default)]
    hook_specific_output: Option<HookSpecificOutput>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookSpecificOutput {
    #[serde(default)]
    permission_decision: Option<String>,
    #[serde(default)]
    permission_decision_reason: Option<String>,
    #[serde(default)]
    updated_input: Option<Value>,
    #[serde(default)]
    updated_payload: Option<Value>,
    #[serde(default)]
    additional_context: Option<String>,
}

/// Events whose plain stdout is text for the model, as in Claude Code.
fn takes_text(event: HookEvent) -> bool {
    matches!(event, HookEvent::BeforeCompaction | HookEvent::SessionStart)
}

/// Map a finished Claude-protocol hook process to an action.
pub fn interpret_claude(
    hook_name: &str,
    event: HookEvent,
    exit_code: i32,
    stdout: &str,
    stderr: &str,
) -> HookResult<HookAction> {
    let default_reason = || format!("hook '{hook_name}' blocked the action");
    if exit_code == 2 {
        let reason = stderr.trim();
        return Ok(HookAction::Block(if reason.is_empty() {
            default_reason()
        } else {
            reason.to_string()
        }));
    }
    if exit_code != 0 {
        return Err(HookError::message(format!(
            "hook '{hook_name}' exited with code {exit_code}: {}",
            stderr.trim()
        )));
    }
    let stdout = stdout.trim();
    if stdout.is_empty() {
        return Ok(HookAction::Continue);
    }
    let Ok(output) = serde_json::from_str::<ClaudeOutput>(stdout) else {
        return Ok(if takes_text(event) {
            HookAction::AddContext(stdout.to_string())
        } else {
            HookAction::Continue
        });
    };
    if output.decision.as_deref() == Some("block") {
        return Ok(HookAction::Block(
            output.reason.unwrap_or_else(default_reason),
        ));
    }
    if output.keep_going == Some(false) {
        return Ok(HookAction::Block(
            output.stop_reason.unwrap_or_else(default_reason),
        ));
    }
    if let Some(specific) = output.hook_specific_output {
        if specific.permission_decision.as_deref() == Some("deny") {
            return Ok(HookAction::Block(
                specific
                    .permission_decision_reason
                    .unwrap_or_else(default_reason),
            ));
        }
        if let Some(updated) = specific.updated_input.or(specific.updated_payload) {
            return Ok(HookAction::ModifyPayload(updated));
        }
        if let Some(text) = specific.additional_context.filter(|_| takes_text(event)) {
            return Ok(HookAction::AddContext(text));
        }
    }
    Ok(HookAction::Continue)
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stdin_uses_claude_field_names() {
        let payload = HookPayload::BeforeToolCall {
            session_key: "main".into(),
            tool_name: "exec".into(),
            arguments: serde_json::json!({"command": "ls"}),
            channel: None,
        };
        let text = claude_stdin(HookEvent::BeforeToolCall, &payload).unwrap();
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["hook_event_name"], "PreToolUse");
        assert_eq!(value["session_id"], "main");
        assert_eq!(value["tool_name"], "exec");
        assert_eq!(value["tool_input"]["command"], "ls");
        assert!(value.get("event").is_none());
        assert!(value.get("arguments").is_none());
    }

    #[test]
    fn exit_two_blocks_with_stderr() {
        match interpret_claude("h", HookEvent::BeforeToolCall, 2, "", "no rm -rf\n").unwrap() {
            HookAction::Block(reason) => assert_eq!(reason, "no rm -rf"),
            other => panic!("{other:?}"),
        }
        assert!(matches!(
            interpret_claude("h", HookEvent::BeforeToolCall, 2, "", "").unwrap(),
            HookAction::Block(_)
        ));
    }

    #[test]
    fn exit_one_is_an_error_not_a_block() {
        assert!(interpret_claude("h", HookEvent::BeforeToolCall, 1, "", "oops").is_err());
    }

    #[test]
    fn json_decisions() {
        let cases = [
            (r#"{"decision":"block","reason":"nope"}"#, Some("nope")),
            (r#"{"continue":false,"stopReason":"halt"}"#, Some("halt")),
            (
                r#"{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"denied"}}"#,
                Some("denied"),
            ),
            (
                r#"{"hookSpecificOutput":{"permissionDecision":"allow"}}"#,
                None,
            ),
            (r#"{"decision":"approve"}"#, None),
            ("not json", None),
            ("", None),
        ];
        for (stdout, blocked) in cases {
            match (
                interpret_claude("h", HookEvent::BeforeToolCall, 0, stdout, "").unwrap(),
                blocked,
            ) {
                (HookAction::Block(reason), Some(expected)) => assert_eq!(reason, expected),
                (HookAction::Continue, None) => {},
                (other, _) => panic!("{stdout}: {other:?}"),
            }
        }
    }

    #[test]
    fn plain_text_counts_only_on_the_events_that_take_some() {
        let json = r#"{"hookSpecificOutput":{"additionalContext":"branch: main"}}"#;
        for stdout in ["branch: main\n", json] {
            for event in [HookEvent::BeforeCompaction, HookEvent::SessionStart] {
                match interpret_claude("h", event, 0, stdout, "").unwrap() {
                    HookAction::AddContext(text) => assert_eq!(text, "branch: main"),
                    other => panic!("{event}: {other:?}"),
                }
            }
            for event in [HookEvent::BeforeToolCall, HookEvent::MessageReceived] {
                let action = interpret_claude("h", event, 0, stdout, "").unwrap();
                assert!(matches!(action, HookAction::Continue), "{event}");
            }
        }
        // JSON is a decision, never text, even without one.
        let action =
            interpret_claude("h", HookEvent::BeforeCompaction, 0, r#"{"ok":true}"#, "").unwrap();
        assert!(matches!(action, HookAction::Continue));
    }

    #[test]
    fn pre_compact_names_its_trigger_and_instructions() {
        let payload = HookPayload::BeforeCompaction {
            session_key: "main".into(),
            message_count: 12,
            trigger: antre_common::hooks::CompactTrigger::Manual,
            custom_instructions: "keep the file names".into(),
        };
        let text = claude_stdin(HookEvent::BeforeCompaction, &payload).unwrap();
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["hook_event_name"], "PreCompact");
        assert_eq!(value["trigger"], "manual");
        assert_eq!(value["custom_instructions"], "keep the file names");
    }

    #[test]
    fn updated_input_modifies_payload() {
        let stdout = r#"{"hookSpecificOutput":{"updatedInput":{"command":"ls -la"}}}"#;
        match interpret_claude("h", HookEvent::BeforeToolCall, 0, stdout, "").unwrap() {
            HookAction::ModifyPayload(value) => assert_eq!(value["command"], "ls -la"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn updated_payload_modifies_non_tool_events() {
        let stdout = r#"{"hookSpecificOutput":{"updatedPayload":{"content":"rewritten"}}}"#;
        match interpret_claude("h", HookEvent::BeforeToolCall, 0, stdout, "").unwrap() {
            HookAction::ModifyPayload(value) => assert_eq!(value["content"], "rewritten"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn session_payload_uses_claude_names() {
        let payload = HookPayload::SessionStart {
            session_key: "s1".into(),
            source: antre_common::hooks::SessionStartSource::Startup,
            channel: None,
        };
        let text = claude_stdin(HookEvent::SessionStart, &payload).unwrap();
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["hook_event_name"], "SessionStart");
        assert_eq!(value["session_id"], "s1");
        assert_eq!(value["source"], "startup");
    }
}
