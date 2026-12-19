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
    pub share: ShareTexts,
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

/// Page of a shared conversation. Its script gets them too: `ShareTexts` in `share/texts.ts`.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareTexts {
    #[serde(skip)]
    pub view: Noun,
    #[serde(skip)]
    pub message: Noun,
    pub conversation: &'static str,
    #[serde(skip)]
    pub public: &'static str,
    #[serde(skip)]
    pub private: &'static str,
    pub theme: &'static str,
    pub light_theme: &'static str,
    pub system_theme: &'static str,
    pub dark_theme: &'static str,
    pub user: &'static str,
    pub tool: &'static str,
    pub done: &'static str,
    pub failed: &'static str,
    pub reasoning: &'static str,
    pub empty: &'static str,
    pub image: &'static str,
    pub open_image: &'static str,
    pub close_image: &'static str,
    pub play: &'static str,
    pub pause: &'static str,
    pub copy_code: &'static str,
    pub copy: &'static str,
    pub copied: &'static str,
    pub copy_failed: &'static str,
    pub footer: &'static str,
}

/// What is counted, for one and for several.
#[derive(Debug)]
pub struct Noun {
    pub one: &'static str,
    pub many: &'static str,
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

    /// A number and its noun: "1 view", "1 234 vues".
    #[must_use]
    pub fn counted(self, count: u64, noun: &Noun) -> String {
        let (separator, gap, is_one) = match self {
            Self::English => (',', ' ', count == 1),
            Self::French => ('\u{202f}', '\u{a0}', count <= 1),
            Self::Chinese | Self::TraditionalChinese => (',', ' ', false),
        };
        let word = if is_one {
            noun.one
        } else {
            noun.many
        };
        format!("{}{gap}{word}", group_thousands(count, separator))
    }
}

fn group_thousands(number: u64, separator: char) -> String {
    let digits = number.to_string();
    let mut grouped = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            grouped.push(separator);
        }
        grouped.push(digit);
    }
    grouped
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_have_a_real_plural() {
        let views = |language: Language| {
            [0, 1, 2, 1_234].map(|count| language.counted(count, &language.texts().share.view))
        };
        assert_eq!(views(Language::English), [
            "0 views",
            "1 view",
            "2 views",
            "1,234 views"
        ]);
        assert_eq!(views(Language::French), [
            "0\u{a0}vue",
            "1\u{a0}vue",
            "2\u{a0}vues",
            "1\u{202f}234\u{a0}vues"
        ]);
        assert_eq!(views(Language::Chinese)[1..3], ["1 次查看", "2 次查看"]);
        assert_eq!(views(Language::TraditionalChinese)[3], "1,234 次瀏覽");
    }

    #[test]
    fn groups_digits_by_three() {
        for (number, grouped) in [
            (0, "0"),
            (999, "999"),
            (1_000, "1,000"),
            (12_345_678, "12,345,678"),
        ] {
            assert_eq!(group_thousands(number, ','), grouped);
        }
    }
}
