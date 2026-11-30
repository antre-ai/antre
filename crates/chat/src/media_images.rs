//! Images kept as files in the session's media folder (`media_image` blocks).
//!
//! The history references these originals instead of inlining them. A model
//! request gets the model-sized copy as an inline image, or a placeholder when
//! the file is gone or cannot be reduced.

use std::{borrow::Cow, sync::Arc};

use {serde_json::Value, tracing::warn};

use {
    antre_agents::model_images::model_image_for_file,
    antre_sessions::{ContentBlock, MediaImage, MessageContent, store::SessionStore},
};

const MEDIA_IMAGE_TYPE: &str = "media_image";

/// The block a model gets for `image`: the model-sized copy, or a text
/// placeholder when there is none.
async fn model_block(
    store: Option<&Arc<SessionStore>>,
    session_key: &str,
    image: &MediaImage,
) -> ContentBlock {
    match model_copy(store, session_key, image).await {
        Some((media_type, data)) => ContentBlock::image_base64(&media_type, &data),
        None => {
            warn!(
                session_key,
                filename = %image.filename,
                "session image unavailable to the model, sent a placeholder"
            );
            ContentBlock::text(format!(
                "[Image {} could not be sent to the model]",
                image.filename
            ))
        },
    }
}

async fn model_copy(
    store: Option<&Arc<SessionStore>>,
    session_key: &str,
    image: &MediaImage,
) -> Option<(String, String)> {
    let path = store?.media_path_for(session_key, &image.filename).ok()?;
    let id = SessionStore::media_reference(session_key, &image.filename).ok()?;
    let media_type = image.media_type.clone();
    let copy = tokio::task::spawn_blocking(move || {
        model_image_for_file(&id, &media_type, || std::fs::read(&path).ok())
    })
    .await
    .ok()??;
    Some((copy.media_type, copy.data))
}

/// `content` as a model receives it: each `media_image` block becomes an
/// inline model-sized copy. Borrowed when there is none.
pub(crate) async fn resolve_content<'a>(
    content: &'a MessageContent,
    store: Option<&Arc<SessionStore>>,
    session_key: &str,
) -> Cow<'a, MessageContent> {
    let MessageContent::Multimodal(blocks) = content else {
        return Cow::Borrowed(content);
    };
    if !blocks
        .iter()
        .any(|block| matches!(block, ContentBlock::MediaImage(_)))
    {
        return Cow::Borrowed(content);
    }
    let mut resolved = Vec::with_capacity(blocks.len());
    for block in blocks {
        resolved.push(match block {
            ContentBlock::MediaImage(image) => model_block(store, session_key, image).await,
            other => other.clone(),
        });
    }
    Cow::Owned(MessageContent::Multimodal(resolved))
}

fn has_media_image(message: &Value) -> bool {
    message["role"] == "user"
        && message["content"]
            .as_array()
            .is_some_and(|blocks| blocks.iter().any(|block| block["type"] == MEDIA_IMAGE_TYPE))
}

/// `history` as a model receives it, see [`resolve_content`]. Only the copy
/// changes: the persisted history keeps its references.
pub(crate) async fn resolve_history<'a>(
    history: &'a [Value],
    store: Option<&Arc<SessionStore>>,
    session_key: &str,
) -> Cow<'a, [Value]> {
    if !history.iter().any(has_media_image) {
        return Cow::Borrowed(history);
    }
    let mut resolved = history.to_vec();
    for message in resolved
        .iter_mut()
        .filter(|message| has_media_image(message))
    {
        let Some(blocks) = message["content"].as_array_mut() else {
            continue;
        };
        for block in blocks.iter_mut() {
            if block["type"] != MEDIA_IMAGE_TYPE {
                continue;
            }
            let replacement = match serde_json::from_value::<MediaImage>(block.clone()) {
                Ok(image) => model_block(store, session_key, &image).await,
                Err(_) => ContentBlock::text("[Image could not be sent to the model]"),
            };
            *block = serde_json::to_value(replacement).unwrap_or_default();
        }
    }
    Cow::Owned(resolved)
}

#[cfg(test)]
#[path = "media_images_tests.rs"]
mod tests;
