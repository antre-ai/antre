//! Reading a prompt answer back from a button callback or a typed reply.

use super::{ChannelPrompt, PROMPT_CALLBACK_PREFIX};

/// Words that cancel a pending prompt on every channel.
const CANCEL_WORDS: &[&str] = &["cancel", "stop", "abort", "nevermind", "never mind"];

/// A user's answer to a [`ChannelPrompt`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PromptReply {
    /// Zero-based index into [`ChannelPrompt::options`].
    Choice(usize),
    /// Free-form answer; only for prompts with a free-text hint.
    Text(String),
    Cancel,
}

/// Split callback data `prompt:<id>:<n>` into the prompt id and option index.
#[must_use]
pub fn parse_callback(data: &str) -> Option<(&str, usize)> {
    let rest = data.trim().strip_prefix(PROMPT_CALLBACK_PREFIX)?;
    let (id, index) = rest.split_once(':')?;
    let index = index.parse().ok()?;
    (!id.is_empty()).then_some((id, index))
}

impl ChannelPrompt {
    /// Answer carried by button callback data, when it belongs to this prompt.
    #[must_use]
    pub fn parse_callback(&self, data: &str) -> Option<PromptReply> {
        let (id, index) = parse_callback(data)?;
        (id == self.id && index < self.options.len()).then_some(PromptReply::Choice(index))
    }

    /// Read a typed reply. `None` means the text is not an answer, so the
    /// caller should treat it as an ordinary message and remind the user.
    ///
    /// Accepted, in order: callback data echoed as text (Teams `imBack`
    /// buttons), a cancel word, an option number, an option label or alias
    /// (case-insensitive), then any text when the prompt takes free text.
    #[must_use]
    pub fn parse_reply(&self, text: &str) -> Option<PromptReply> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Some(reply) = self.parse_callback(trimmed) {
            return Some(reply);
        }
        let normalized = normalize(trimmed);
        if CANCEL_WORDS.contains(&normalized.as_str()) {
            return Some(PromptReply::Cancel);
        }
        if let Ok(number) = normalized.parse::<usize>()
            && (1..=self.options.len()).contains(&number)
        {
            return Some(PromptReply::Choice(number - 1));
        }
        let matched = self.options.iter().position(|option| {
            normalize(&option.label) == normalized
                || option
                    .aliases
                    .iter()
                    .any(|alias| normalize(alias) == normalized)
        });
        if let Some(index) = matched {
            return Some(PromptReply::Choice(index));
        }
        self.free_text_hint
            .is_some()
            .then(|| PromptReply::Text(trimmed.to_string()))
    }
}

/// Lowercase, trim and drop trailing punctuation so "Yes!" matches "yes".
fn normalize(text: &str) -> String {
    text.trim()
        .trim_end_matches(['.', '!', '?'])
        .trim()
        .to_lowercase()
}
