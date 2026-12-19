//! What the outside pages say, in the languages of the application.
//!
//! A missing translation does not compile. Between backticks, a text is code.

use super::Language;

mod en;
mod fr;
mod zh;
mod zh_tw;

/// A title and the paragraphs under it.
#[derive(Debug)]
pub struct Message {
    pub title: &'static str,
    pub paragraphs: &'static [&'static str],
}

#[derive(Debug)]
pub struct Texts {
    pub actions: ActionTexts,
    pub not_found: Message,
    pub server_error: Message,
    pub setup_required: Message,
    /// Under the button, for readers who are not setting up a new instance.
    pub setup_required_note: &'static str,
    pub offline: OfflineTexts,
    pub sign_in: SignInTexts,
    pub share_not_found: Message,
}

/// Labels of the main button of a page.
#[derive(Debug)]
pub struct ActionTexts {
    pub back: &'static str,
    /// For readers who may not come from Antre.
    pub open: &'static str,
    pub retry: &'static str,
    pub continue_setup: &'static str,
}

#[derive(Debug)]
pub struct OfflineTexts {
    pub message: Message,
    pub still_offline: &'static str,
    pub back_online: &'static str,
}

/// End of a sign-in with another service.
#[derive(Debug)]
pub struct SignInTexts {
    pub done: Message,
    pub failed_title: &'static str,
    pub refused: &'static str,
    pub incomplete: &'static str,
    pub expired: &'static str,
    pub not_finished: &'static str,
    pub start_again: &'static str,
}

impl Language {
    #[must_use]
    pub const fn texts(self) -> &'static Texts {
        match self {
            Self::English => &en::TEXTS,
            Self::French => &fr::TEXTS,
            Self::Chinese => &zh::TEXTS,
            Self::TraditionalChinese => &zh_tw::TEXTS,
        }
    }
}
