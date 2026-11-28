//! Interactive messages as inline keyboards.

use {
    teloxide::{
        payloads::SendMessageSetters,
        prelude::*,
        types::{InlineKeyboardButton, InlineKeyboardMarkup, ParseMode},
    },
    tracing::warn,
};

use antre_channels::{
    Result,
    plugin::{ChannelOutbound, InteractiveMessage},
};

use crate::{
    markdown::{self, TELEGRAM_MAX_MESSAGE_LEN},
    topic::parse_chat_target,
};

use super::{TelegramOutbound, retry::RequestResultExt};

/// Telegram rejects callback data longer than this many bytes.
const MAX_CALLBACK_DATA_BYTES: usize = 64;

/// Inline keyboard for `message`, or `None` when a button cannot be carried
/// (callback data over Telegram's limit) and the text fallback must be used.
pub(super) fn inline_keyboard(message: &InteractiveMessage) -> Option<InlineKeyboardMarkup> {
    let rows = message
        .button_rows
        .iter()
        .map(|row| {
            row.iter()
                .map(|button| {
                    (button.callback_data.len() <= MAX_CALLBACK_DATA_BYTES).then(|| {
                        InlineKeyboardButton::callback(
                            button.label.clone(),
                            button.callback_data.clone(),
                        )
                    })
                })
                .collect::<Option<Vec<_>>>()
        })
        .collect::<Option<Vec<_>>>()?;
    (!rows.is_empty()).then(|| InlineKeyboardMarkup::new(rows))
}

impl TelegramOutbound {
    pub(super) async fn send_interactive_impl(
        &self,
        account_id: &str,
        to: &str,
        message: &InteractiveMessage,
        reply_to: Option<&str>,
    ) -> Result<()> {
        let html = markdown::markdown_to_telegram_html(&message.text);
        let Some(keyboard) =
            inline_keyboard(message).filter(|_| html.len() <= TELEGRAM_MAX_MESSAGE_LEN)
        else {
            warn!(
                account_id,
                "telegram interactive message falls back to text"
            );
            return self
                .send_text(account_id, to, &numbered_text(message), reply_to)
                .await;
        };
        let bot = self.get_bot(account_id)?;
        let (chat_id, thread_id) = parse_chat_target(to)?;
        let mut request = bot
            .send_message(chat_id, html)
            .parse_mode(ParseMode::Html)
            .reply_markup(keyboard);
        if let Some(thread_id) = thread_id {
            request = request.message_thread_id(thread_id);
        }
        if let Some(reply) = self.reply_params(account_id, reply_to) {
            request = request.reply_parameters(reply);
        }
        request.await.channel_context("send interactive")?;
        Ok(())
    }
}

fn numbered_text(message: &InteractiveMessage) -> String {
    let mut text = message.text.clone();
    for (index, button) in message.button_rows.iter().flatten().enumerate() {
        text.push_str(&format!("\n{}. {}", index + 1, button.label));
    }
    text
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use antre_channels::plugin::{ButtonStyle, InteractiveButton};

    use super::*;

    fn button(label: &str, data: &str) -> InteractiveButton {
        InteractiveButton {
            label: label.into(),
            callback_data: data.into(),
            style: ButtonStyle::Default,
        }
    }

    fn message(rows: Vec<Vec<InteractiveButton>>) -> InteractiveMessage {
        InteractiveMessage {
            text: "Approve?".into(),
            button_rows: rows,
            replace_message_id: None,
        }
    }

    #[test]
    fn keyboard_keeps_rows_and_callback_data() {
        let keyboard = inline_keyboard(&message(vec![
            vec![
                button("Approve", "prompt:ab12cd34:0"),
                button("Deny", "prompt:ab12cd34:1"),
            ],
            vec![button("Later", "prompt:ab12cd34:2")],
        ]))
        .expect("keyboard");
        let rows = &keyboard.inline_keyboard;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].len(), 2);
        assert_eq!(rows[0][1].text, "Deny");
        let json = serde_json::to_value(&rows[1][0]).expect("json");
        assert_eq!(json["callback_data"], "prompt:ab12cd34:2");
    }

    #[test]
    fn oversized_callback_data_or_no_buttons_fall_back() {
        assert!(inline_keyboard(&message(vec![vec![button("x", &"a".repeat(65))]])).is_none());
        assert!(inline_keyboard(&message(Vec::new())).is_none());
    }

    #[test]
    fn numbered_text_lists_every_button() {
        let text = numbered_text(&message(vec![vec![button("Approve", "a")], vec![button(
            "Deny", "b",
        )]]));
        assert_eq!(text, "Approve?\n1. Approve\n2. Deny");
    }
}
