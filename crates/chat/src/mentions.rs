//! `@path` mentions in the user's message, resolved in the session's working
//! directory and added to what the model receives (not to the history).

use std::path::PathBuf;

use {
    antre_agents::{ContentPart, UserContent},
    antre_projects::mentions::{format_mentions_context, resolve_mentions},
    antre_sessions::{ContentBlock, MessageContent},
};

fn message_text(content: &MessageContent) -> String {
    match content {
        MessageContent::Text(text) => text.clone(),
        MessageContent::Multimodal(blocks) => blocks
            .iter()
            .filter_map(|block| match block {
                ContentBlock::Text { text } => Some(text.as_str()),
                ContentBlock::ImageUrl { .. } | ContentBlock::MediaImage(_) => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

/// The model context for the mentions in `content`, or `None` without a
/// working directory or a mention that resolves in it.
pub(crate) async fn mentions_context(
    working_dir: Option<PathBuf>,
    content: &MessageContent,
) -> Option<String> {
    let dir = working_dir?;
    let text = message_text(content);
    if !text.contains('@') {
        return None;
    }
    tokio::task::spawn_blocking(move || format_mentions_context(&resolve_mentions(&dir, &text)))
        .await
        .ok()
        .flatten()
}

/// `content` with `context` after the user's text.
pub(crate) fn append_context(content: UserContent, context: Option<String>) -> UserContent {
    let Some(context) = context else {
        return content;
    };
    match content {
        UserContent::Text(text) => UserContent::Text(format!("{text}\n\n{context}")),
        UserContent::Multimodal(mut parts) => {
            parts.push(ContentPart::Text(context));
            UserContent::Multimodal(parts)
        },
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mentioned_files_are_listed_for_the_model() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("plan.md"), "plan").unwrap();
        let content = MessageContent::Text("Follow @plan.md please".into());

        let context = mentions_context(Some(dir.path().to_path_buf()), &content)
            .await
            .unwrap();
        assert!(context.contains("@plan.md → "), "{context}");

        let UserContent::Text(text) =
            append_context(UserContent::Text("Follow".into()), Some(context))
        else {
            panic!("expected text content");
        };
        assert!(text.starts_with("Follow\n\n[Mentioned paths"), "{text}");
    }

    #[tokio::test]
    async fn no_working_dir_or_no_mention_adds_nothing() {
        let content = MessageContent::Text("hello @plan.md".into());
        assert!(mentions_context(None, &content).await.is_none());
        let dir = tempfile::tempdir().unwrap();
        let plain = MessageContent::Text("hello".into());
        assert!(
            mentions_context(Some(dir.path().to_path_buf()), &plain)
                .await
                .is_none()
        );
        let parts = append_context(UserContent::Multimodal(vec![]), Some("ctx".into()));
        assert!(matches!(parts, UserContent::Multimodal(parts) if parts.len() == 1));
    }
}
