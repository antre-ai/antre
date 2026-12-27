//! Replies a model writes as a tag in place of saying nothing.

/// Tags some models (GLM) write as their whole reply when the prompt asks
/// for an empty one.
const MARKERS: &[&str] = &[
    "<silent_reply>",
    "<silent_reply/>",
    "<silent_reply />",
    "<silent_reply></silent_reply>",
    "</silent_reply>",
];

/// Whether `text` is nothing but a silent-reply tag.
#[must_use]
pub(crate) fn is_marker(text: &str) -> bool {
    let text = text.trim();
    MARKERS
        .iter()
        .any(|marker| text.eq_ignore_ascii_case(marker))
}

/// The reply to keep: empty when the model only wrote a silent-reply tag,
/// so the turn ends like any silent one. A tag inside a longer reply stays.
#[must_use]
pub(crate) fn settle(text: String) -> String {
    if is_marker(&text) {
        String::new()
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_that_is_only_the_tag_is_silent() {
        for reply in [
            "<silent_reply>",
            "  <silent_reply>\n",
            "<SILENT_REPLY>",
            "<Silent_Reply/>",
            "<silent_reply />",
            "<silent_reply></silent_reply>",
            "</silent_reply>",
        ] {
            assert_eq!(settle(reply.to_string()), "", "{reply:?}");
        }
    }

    #[test]
    fn the_tag_inside_a_reply_is_kept() {
        for reply in [
            "Done. <silent_reply>",
            "<silent_reply> but here is the result",
            "<silent>",
            "NO_REPLY",
            "",
        ] {
            assert_eq!(settle(reply.to_string()), reply, "{reply:?}");
        }
    }
}
