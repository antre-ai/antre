//! Questions the gateway asks a channel user and waits on: tool approvals,
//! MCP elicitation, and the agent's `ask_user` questions.
//!
//! A [`ChannelPrompt`] is platform neutral. Each channel type declares in its
//! [`PromptSupport`] how it can render one natively (buttons or a poll, with
//! its limits); anything it cannot render goes out as the plain-text fallback
//! from [`ChannelPrompt::fallback_text`], and replies typed as text are read
//! back with [`ChannelPrompt::parse_reply`] on every channel.

#[path = "prompt/reply.rs"]
mod reply;

pub use reply::{PromptReply, parse_callback};

use std::time::Duration;

use crate::plugin::{ButtonStyle, InteractiveButton, InteractiveMessage};

/// Prefix of the callback data carried by prompt buttons: `prompt:<id>:<n>`.
pub const PROMPT_CALLBACK_PREFIX: &str = "prompt:";

/// What a prompt asks for. Decides who may answer and the wording around it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PromptKind {
    /// Approve or deny a tool call. Only operators in a direct chat answer.
    Approval,
    /// A question from the agent (`ask_user`).
    Question,
    /// A structured question from an MCP server.
    Elicitation,
}

/// One answer a user can pick.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PromptOption {
    pub label: String,
    pub style: ButtonStyle,
    /// Extra words accepted as a typed reply for this option (`yes`, `y`).
    pub aliases: Vec<String>,
}

impl PromptOption {
    #[must_use]
    pub fn new(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            style: ButtonStyle::Default,
            aliases: Vec::new(),
        }
    }

    #[must_use]
    pub fn style(mut self, style: ButtonStyle) -> Self {
        self.style = style;
        self
    }

    #[must_use]
    pub fn aliases(mut self, aliases: &[&str]) -> Self {
        self.aliases = aliases.iter().map(|alias| (*alias).to_string()).collect();
        self
    }
}

/// A question waiting for one channel user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChannelPrompt {
    /// Short random token; travels in button callback data.
    pub id: String,
    pub kind: PromptKind,
    pub text: String,
    pub options: Vec<PromptOption>,
    /// When set, any reply that is not an option is the answer, and this
    /// says what to type.
    pub free_text_hint: Option<String>,
    pub expires_in: Duration,
}

impl ChannelPrompt {
    #[must_use]
    pub fn new(kind: PromptKind, text: impl Into<String>, expires_in: Duration) -> Self {
        Self {
            id: new_prompt_id(),
            kind,
            text: text.into(),
            options: Vec::new(),
            free_text_hint: None,
            expires_in,
        }
    }

    #[must_use]
    pub fn with_options(mut self, options: Vec<PromptOption>) -> Self {
        self.options = options;
        self
    }

    #[must_use]
    pub fn with_free_text(mut self, hint: impl Into<String>) -> Self {
        self.free_text_hint = Some(hint.into());
        self
    }

    #[must_use]
    pub fn callback_data(&self, option: usize) -> String {
        format!("{PROMPT_CALLBACK_PREFIX}{}:{option}", self.id)
    }

    fn expiry_line(&self) -> String {
        let minutes = self.expires_in.as_secs().div_ceil(60).max(1);
        let unit = if minutes == 1 {
            "minute"
        } else {
            "minutes"
        };
        format!("Expires in {minutes} {unit}.")
    }

    /// How to answer by typing, shared by both renderings since typed
    /// replies work on every channel.
    fn reply_instructions(&self) -> String {
        let mut parts = Vec::new();
        if !self.options.is_empty() {
            parts.push(format!(
                "Reply with a number (1–{}) or the option name",
                self.options.len()
            ));
        }
        if let Some(hint) = &self.free_text_hint {
            parts.push(hint.clone());
        }
        parts.push("or \"cancel\"".into());
        let mut line = parts.join(", ");
        line.push_str(". ");
        line.push_str(&self.expiry_line());
        line
    }

    /// Plain-text rendering for channels (or prompts) without native support.
    #[must_use]
    pub fn fallback_text(&self) -> String {
        let mut text = self.text.clone();
        for (index, option) in self.options.iter().enumerate() {
            text.push_str(&format!("\n{}. {}", index + 1, option.label));
        }
        text.push_str("\n\n");
        text.push_str(&self.reply_instructions());
        text
    }

    /// Button rendering, laid out for `support`. `None` when the channel
    /// cannot show this prompt natively and the fallback text must be sent.
    #[must_use]
    pub fn interactive(&self, support: &PromptSupport) -> Option<InteractiveMessage> {
        let native = support.native.as_ref()?;
        if !native.fits(self) {
            return None;
        }
        let buttons: Vec<InteractiveButton> = self
            .options
            .iter()
            .enumerate()
            .map(|(index, option)| InteractiveButton {
                label: option.label.clone(),
                callback_data: self.callback_data(index),
                style: option.style.clone(),
            })
            .collect();
        let button_rows = buttons
            .chunks(native.per_row.max(1))
            .map(<[InteractiveButton]>::to_vec)
            .collect();
        let mut text = self.text.clone();
        text.push_str("\n\n");
        if let Some(hint) = &self.free_text_hint {
            text.push_str(&format!("Tap an option, {hint}, or reply \"cancel\". "));
        } else {
            text.push_str("Tap an option or reply with its number. ");
        }
        text.push_str(&self.expiry_line());
        Some(InteractiveMessage {
            text,
            button_rows,
            replace_message_id: None,
        })
    }
}

/// How a channel shows prompt options natively.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NativePromptStyle {
    /// Clickable buttons (Telegram inline keyboard, Discord components,
    /// Slack Block Kit, Teams Adaptive Card actions).
    Buttons,
    /// A single-choice poll (Matrix).
    Poll,
}

/// Native rendering limits of a channel type.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct NativePrompt {
    pub style: NativePromptStyle,
    pub max_options: usize,
    pub max_label_chars: usize,
    pub per_row: usize,
}

impl NativePrompt {
    /// Whether `prompt` can be shown natively within these limits.
    #[must_use]
    pub fn fits(&self, prompt: &ChannelPrompt) -> bool {
        !prompt.options.is_empty()
            && prompt.options.len() <= self.max_options
            && prompt
                .options
                .iter()
                .all(|option| option.label.chars().count() <= self.max_label_chars)
    }
}

/// Prompt capability declared per channel type in its
/// [`ChannelCapabilities`](crate::plugin::ChannelCapabilities).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, Default)]
pub struct PromptSupport {
    /// `None`: prompts always go out as fallback text.
    pub native: Option<NativePrompt>,
}

impl PromptSupport {
    /// Plain text only.
    pub const TEXT: Self = Self { native: None };

    #[must_use]
    pub const fn buttons(max_options: usize, max_label_chars: usize, per_row: usize) -> Self {
        Self {
            native: Some(NativePrompt {
                style: NativePromptStyle::Buttons,
                max_options,
                max_label_chars,
                per_row,
            }),
        }
    }

    #[must_use]
    pub const fn poll(max_options: usize, max_label_chars: usize) -> Self {
        Self {
            native: Some(NativePrompt {
                style: NativePromptStyle::Poll,
                max_options,
                max_label_chars,
                per_row: max_options,
            }),
        }
    }
}

fn new_prompt_id() -> String {
    format!("{:08x}", rand::random::<u32>())
}

#[cfg(test)]
#[path = "prompt/tests.rs"]
mod tests;
