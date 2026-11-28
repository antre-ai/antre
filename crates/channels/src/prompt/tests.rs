#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::time::Duration;

use super::*;

fn approval() -> ChannelPrompt {
    ChannelPrompt::new(
        PromptKind::Approval,
        "Approval needed for `rm -rf build`.",
        Duration::from_secs(120),
    )
    .with_options(vec![
        PromptOption::new("Approve")
            .style(ButtonStyle::Primary)
            .aliases(&["yes", "y", "ok"]),
        PromptOption::new("Deny")
            .style(ButtonStyle::Danger)
            .aliases(&["no", "n"]),
    ])
}

#[test]
fn ids_are_short_and_distinct() {
    let first = approval();
    let second = approval();
    assert_eq!(first.id.len(), 8);
    assert_ne!(first.id, second.id);
}

#[test]
fn fallback_text_numbers_options_and_explains_replies() {
    let prompt = approval();
    let text = prompt.fallback_text();
    assert!(text.starts_with("Approval needed for `rm -rf build`."));
    assert!(text.contains("\n1. Approve\n2. Deny"));
    assert!(text.contains("Reply with a number (1–2) or the option name"));
    assert!(text.contains("\"cancel\""));
    assert!(text.ends_with("Expires in 2 minutes."));
}

#[test]
fn fallback_text_for_free_text_question() {
    let prompt = ChannelPrompt::new(
        PromptKind::Question,
        "Which branch?",
        Duration::from_secs(30),
    )
    .with_free_text("or type your answer");
    let text = prompt.fallback_text();
    assert!(!text.contains("Reply with a number"));
    assert!(text.contains("or type your answer, or \"cancel\". Expires in 1 minute."));
}

#[test]
fn typed_replies_map_to_options() {
    let prompt = approval();
    assert_eq!(prompt.parse_reply("1"), Some(PromptReply::Choice(0)));
    assert_eq!(prompt.parse_reply(" 2 "), Some(PromptReply::Choice(1)));
    assert_eq!(prompt.parse_reply("approve"), Some(PromptReply::Choice(0)));
    assert_eq!(prompt.parse_reply("Yes!"), Some(PromptReply::Choice(0)));
    assert_eq!(prompt.parse_reply("N"), Some(PromptReply::Choice(1)));
    assert_eq!(prompt.parse_reply("cancel"), Some(PromptReply::Cancel));
    assert_eq!(prompt.parse_reply("Never mind."), Some(PromptReply::Cancel));
}

#[test]
fn unrelated_replies_are_not_answers() {
    let prompt = approval();
    assert_eq!(prompt.parse_reply("3"), None);
    assert_eq!(prompt.parse_reply("0"), None);
    assert_eq!(prompt.parse_reply("what does it do?"), None);
    assert_eq!(prompt.parse_reply("   "), None);
}

#[test]
fn free_text_prompts_take_any_other_reply() {
    let prompt = ChannelPrompt::new(PromptKind::Question, "Pick", Duration::from_secs(60))
        .with_options(vec![PromptOption::new("main"), PromptOption::new("dev")])
        .with_free_text("or type another branch");
    assert_eq!(prompt.parse_reply("dev"), Some(PromptReply::Choice(1)));
    assert_eq!(
        prompt.parse_reply("  feature/x "),
        Some(PromptReply::Text("feature/x".into()))
    );
    assert_eq!(prompt.parse_reply("cancel"), Some(PromptReply::Cancel));
}

#[test]
fn callback_data_round_trips_only_for_its_prompt() {
    let prompt = approval();
    let data = prompt.callback_data(1);
    assert_eq!(parse_callback(&data), Some((prompt.id.as_str(), 1)));
    assert_eq!(prompt.parse_callback(&data), Some(PromptReply::Choice(1)));
    assert_eq!(prompt.parse_reply(&data), Some(PromptReply::Choice(1)));
    assert_eq!(approval().parse_callback(&data), None);
    assert_eq!(prompt.parse_callback(&prompt.callback_data(5)), None);
    assert_eq!(parse_callback("prompt::1"), None);
    assert_eq!(parse_callback("model_switch:1"), None);
    assert_eq!(parse_callback("prompt:abc:x"), None);
}

#[test]
fn interactive_lays_out_buttons_per_row() {
    let prompt = ChannelPrompt::new(PromptKind::Question, "Pick", Duration::from_secs(60))
        .with_options(
            (1..=5)
                .map(|n| PromptOption::new(format!("opt {n}")))
                .collect(),
        );
    let message = prompt
        .interactive(&PromptSupport::buttons(25, 80, 2))
        .expect("fits");
    let rows: Vec<usize> = message.button_rows.iter().map(Vec::len).collect();
    assert_eq!(rows, vec![2, 2, 1]);
    assert_eq!(
        message.button_rows[2][0].callback_data,
        prompt.callback_data(4)
    );
    assert!(message.text.starts_with("Pick\n\nTap an option"));
}

#[test]
fn interactive_falls_back_when_limits_are_exceeded() {
    let prompt = approval();
    assert!(prompt.interactive(&PromptSupport::TEXT).is_none());
    assert!(
        prompt
            .interactive(&PromptSupport::buttons(1, 80, 1))
            .is_none()
    );
    assert!(
        prompt
            .interactive(&PromptSupport::buttons(5, 4, 1))
            .is_none()
    );
    let free_text_only = ChannelPrompt::new(PromptKind::Question, "Name?", Duration::from_secs(60))
        .with_free_text("type it");
    assert!(
        free_text_only
            .interactive(&PromptSupport::buttons(25, 80, 5))
            .is_none()
    );
}

#[test]
fn poll_support_keeps_one_row() {
    let prompt = approval();
    let message = prompt
        .interactive(&PromptSupport::poll(20, 100))
        .expect("fits");
    assert_eq!(message.button_rows.len(), 1);
    assert_eq!(message.button_rows[0][1].label, "Deny");
}
