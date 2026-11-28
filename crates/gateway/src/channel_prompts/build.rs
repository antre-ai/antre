//! Channel prompts for each kind of request.

use std::time::Duration;

use {
    antre_channels::{ButtonStyle, ChannelPrompt, PromptKind, PromptOption},
    antre_mcp::{ElicitationChoices, ElicitationView},
    antre_tools::ask_user::UserQuestion,
};

use crate::approval::{MAX_COMMAND_PREVIEW_LEN, truncate_command_preview};

/// Approval prompt for a tool call, with the web UI's three answers. The
/// command is truncated because the chat may be shared and the full text can
/// hold secrets.
pub(crate) fn approval_prompt(command: &str, expires_in: Duration) -> ChannelPrompt {
    let preview = truncate_command_preview(command, MAX_COMMAND_PREVIEW_LEN);
    ChannelPrompt::new(
        PromptKind::Approval,
        format!("Approval needed for `{preview}`."),
        expires_in,
    )
    .with_options(vec![
        PromptOption::new("Allow once")
            .style(ButtonStyle::Primary)
            .aliases(&["yes", "y", "ok", "allow", "approve", "once"]),
        PromptOption::new("Always allow").aliases(&["always"]),
        PromptOption::new("Deny")
            .style(ButtonStyle::Danger)
            .aliases(&["no", "n", "reject"]),
    ])
}

/// Prompt for an MCP elicitation, and the choices its options map to. The
/// last option always declines.
pub(crate) fn elicitation_prompt(view: &ElicitationView) -> (ChannelPrompt, ElicitationChoices) {
    let choices = view.schema.choices();
    let mut text = format!("MCP server '{}' is asking: {}", view.server, view.message);
    if choices == ElicitationChoices::Text {
        let fields = view.schema.describe();
        if !fields.is_empty() {
            text.push('\n');
            text.push_str(&fields);
        }
    }
    let mut options: Vec<PromptOption> = choices
        .labels()
        .into_iter()
        .map(|label| {
            let option = PromptOption::new(label.clone());
            match label.as_str() {
                "Yes" => option.aliases(&["y", "true"]),
                "No" => option.aliases(&["n", "false"]),
                _ => option,
            }
        })
        .collect();
    options.push(PromptOption::new("Decline").style(ButtonStyle::Danger));
    let mut prompt = ChannelPrompt::new(
        PromptKind::Elicitation,
        text,
        Duration::from_secs(view.timeout_secs),
    )
    .with_options(options);
    if choices == ElicitationChoices::Text {
        prompt = prompt.with_free_text(view.schema.text_hint());
    }
    (prompt, choices)
}

/// Prompt for an `ask_user` question.
pub(crate) fn question_prompt(question: &UserQuestion, expires_in: Duration) -> ChannelPrompt {
    let prompt = ChannelPrompt::new(PromptKind::Question, question.question.trim(), expires_in)
        .with_options(
            question
                .options
                .iter()
                .map(|option| PromptOption::new(option.trim()))
                .collect(),
        );
    if question.accepts_free_text() {
        prompt.with_free_text("or type your answer")
    } else {
        prompt
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {antre_channels::PromptReply, serde_json::json};

    use super::*;

    fn view(schema: serde_json::Value) -> ElicitationView {
        ElicitationView {
            id: "e".into(),
            server: "jira".into(),
            session_key: Some("telegram:a:1".into()),
            message: "Which project?".into(),
            schema: serde_json::from_value(schema).unwrap(),
            timeout_secs: 300,
        }
    }

    #[test]
    fn approval_prompt_truncates_and_accepts_yes() {
        let prompt = approval_prompt(&"x".repeat(200), Duration::from_secs(60));
        assert!(prompt.text.contains('…'));
        assert!(prompt.text.len() < 120);
        assert_eq!(prompt.parse_reply("yes"), Some(PromptReply::Choice(0)));
        assert_eq!(prompt.parse_reply("always"), Some(PromptReply::Choice(1)));
        assert_eq!(prompt.parse_reply("deny"), Some(PromptReply::Choice(2)));
        assert_eq!(prompt.kind, PromptKind::Approval);
    }

    #[test]
    fn elicitation_pick_lists_options_then_decline() {
        let (prompt, choices) = elicitation_prompt(&view(json!({"properties": {
            "project": {"type": "string", "enum": ["a", "b"]}
        }})));
        let labels: Vec<_> = prompt.options.iter().map(|o| o.label.as_str()).collect();
        assert_eq!(labels, ["a", "b", "Decline"]);
        assert!(prompt.free_text_hint.is_none());
        assert_eq!(choices.labels().len(), 2);
        assert_eq!(prompt.expires_in, Duration::from_secs(300));
        assert!(
            prompt
                .text
                .starts_with("MCP server 'jira' is asking: Which project?")
        );
    }

    #[test]
    fn elicitation_text_form_describes_fields_and_takes_text() {
        let (prompt, choices) = elicitation_prompt(&view(json!({"properties": {
            "name": {"type": "string"}, "age": {"type": "integer"}
        }})));
        assert_eq!(choices, ElicitationChoices::Text);
        assert!(prompt.text.contains("- name (name, text)"));
        assert!(
            prompt
                .free_text_hint
                .as_deref()
                .unwrap()
                .contains("name: value")
        );
        assert_eq!(prompt.options.len(), 1);
    }

    #[test]
    fn elicitation_yes_no_takes_short_words() {
        let (prompt, _) =
            elicitation_prompt(&view(json!({"properties": {"ok": {"type": "boolean"}}})));
        assert_eq!(prompt.parse_reply("y"), Some(PromptReply::Choice(0)));
        assert_eq!(prompt.parse_reply("n"), Some(PromptReply::Choice(1)));
    }

    #[test]
    fn question_prompt_follows_free_text_choice() {
        let closed: UserQuestion =
            serde_json::from_value(json!({"question": " Branch? ", "options": ["main"]})).unwrap();
        let prompt = question_prompt(&closed, Duration::from_secs(60));
        assert_eq!(prompt.text, "Branch?");
        assert!(prompt.free_text_hint.is_none());
        let open: UserQuestion = serde_json::from_value(json!({"question": "Name?"})).unwrap();
        assert!(
            question_prompt(&open, Duration::from_secs(60))
                .free_text_hint
                .is_some()
        );
    }
}
