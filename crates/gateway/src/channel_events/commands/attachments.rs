use std::sync::Arc;

use tracing::{debug, error, warn};

#[cfg(feature = "metrics")]
use antre_metrics::{counter, labels, media as media_metrics};

use {
    antre_channels::{
        ChannelAttachment, ChannelDocumentFile, ChannelMessageMeta, ChannelReplyTarget,
    },
    antre_media::image_ops::MAX_INLINE_IMAGE_BYTES,
    antre_sessions::{ContentBlock, MediaImage, store::SessionStore},
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

use super::super::{
    apply_untrusted_channel_context, default_channel_session_key, is_trusted_channel_turn,
    resolve_channel_agent_id, resolve_channel_session, resolve_sender_role,
    start_channel_typing_loop,
};

/// The message part for an inbound image. Up to [`MAX_INLINE_IMAGE_BYTES`]
/// it is inlined in the history; a larger original is kept as a file in the
/// session's media folder and referenced, so it is never reduced.
async fn image_content_part(
    store: Option<&SessionStore>,
    session_key: &str,
    attachment: &ChannelAttachment,
    documents: &[ChannelDocumentFile],
) -> serde_json::Value {
    if attachment.data.len() > MAX_INLINE_IMAGE_BYTES
        && let Some(store) = store
    {
        match media_file_for(store, session_key, attachment, documents).await {
            Ok(filename) => {
                let image = MediaImage {
                    filename,
                    media_type: attachment.media_type.clone(),
                    size_bytes: u64::try_from(attachment.data.len()).ok(),
                };
                #[cfg(feature = "metrics")]
                counter!(media_metrics::INBOUND_IMAGES_TOTAL, labels::MODE => "file").increment(1);
                return serde_json::to_value(ContentBlock::MediaImage(image)).unwrap_or_default();
            },
            // Inline is heavy for the history, but keeps the original.
            Err(error) => warn!(
                session_key,
                %error,
                "could not save a large channel image to session media, storing it inline"
            ),
        }
    }
    #[cfg(feature = "metrics")]
    counter!(media_metrics::INBOUND_IMAGES_TOTAL, labels::MODE => "inline").increment(1);
    let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &attachment.data);
    serde_json::json!({
        "type": "image_url",
        "image_url": { "url": format!("data:{};base64,{data}", attachment.media_type) },
    })
}

/// The session media file holding `attachment`: the inbound document the
/// channel already saved with the same bytes (WhatsApp saves every photo), or
/// a new file.
async fn media_file_for(
    store: &SessionStore,
    session_key: &str,
    attachment: &ChannelAttachment,
    documents: &[ChannelDocumentFile],
) -> antre_sessions::Result<String> {
    let size = u64::try_from(attachment.data.len()).ok();
    for document in documents
        .iter()
        .filter(|document| document.size_bytes == size)
    {
        if store
            .read_media(session_key, &document.stored_filename)
            .await
            .is_ok_and(|saved| saved == attachment.data)
        {
            return Ok(document.stored_filename.clone());
        }
    }
    let filename = format!(
        "image-{}.{}",
        uuid::Uuid::new_v4().simple(),
        antre_media::mime::extension_for_mime(&attachment.media_type)
    );
    store
        .save_media(session_key, &filename, &attachment.data)
        .await?;
    Ok(filename)
}

pub(in crate::channel_events) async fn dispatch_to_chat_with_attachments(
    state: &Arc<tokio::sync::OnceCell<Arc<GatewayState>>>,
    text: &str,
    attachments: Vec<ChannelAttachment>,
    reply_to: ChannelReplyTarget,
    meta: ChannelMessageMeta,
) {
    if attachments.is_empty() {
        // No attachments, use the regular dispatch
        super::super::dispatch::dispatch_to_chat(state, text, reply_to, meta).await;
        return;
    }

    let Some(state) = state.get() else {
        warn!("channel dispatch_to_chat_with_attachments: gateway not ready");
        return;
    };

    // Start typing immediately so image preprocessing/session setup doesn't
    // delay channel feedback.
    let typing_done = start_channel_typing_loop(state, &reply_to);

    let session_key = if let Some(ref sm) = state.services.session_metadata {
        resolve_channel_session(&reply_to, sm).await
    } else {
        default_channel_session_key(&reply_to)
    };

    // Build multimodal content array (OpenAI format)
    let mut content_parts: Vec<serde_json::Value> = Vec::new();

    // Add text part if not empty
    if !text.is_empty() {
        content_parts.push(serde_json::json!({
            "type": "text",
            "text": text,
        }));
    }

    for attachment in &attachments {
        content_parts.push(
            image_content_part(
                state.services.session_store.as_deref(),
                &session_key,
                attachment,
                meta.documents.as_deref().unwrap_or_default(),
            )
            .await,
        );
    }

    debug!(
        session_key = %session_key,
        text_len = text.len(),
        attachment_count = attachments.len(),
        "dispatching multimodal message to chat"
    );

    // Broadcast a "chat" event so the web UI shows the user message.
    // See the text-only dispatch above for why messageIndex is omitted.
    let payload = serde_json::json!({
        "state": "channel_user",
        "text": if text.is_empty() { "[Image]" } else { text },
        "channel": &meta,
        "sessionKey": &session_key,
        "hasAttachments": true,
    });
    broadcast(state, "chat", payload, BroadcastOpts {
        drop_if_slow: true,
        ..Default::default()
    })
    .await;

    // Persist channel binding (ensure session row exists first --
    // set_channel_binding is an UPDATE so the row must already be present).
    if let Ok(binding_json) = serde_json::to_string(&reply_to)
        && let Some(ref session_meta) = state.services.session_metadata
    {
        let entry = session_meta.get(&session_key).await;
        if entry.as_ref().is_none_or(|e| e.channel_binding.is_none()) {
            let existing = session_meta
                .list_channel_sessions(
                    reply_to.channel_type.as_str(),
                    &reply_to.account_id,
                    &reply_to.chat_id,
                )
                .await;
            let n = existing.len() + 1;
            let _ = session_meta
                .upsert(
                    &session_key,
                    Some(format!("{} {n}", reply_to.channel_type.display_name())),
                )
                .await;
        }
        session_meta
            .set_channel_binding(&session_key, Some(binding_json))
            .await;
        if let Some(entry) = session_meta.get(&session_key).await
            && entry
                .agent_id
                .as_deref()
                .map(str::trim)
                .is_none_or(|value| value.is_empty())
        {
            let default_agent =
                resolve_channel_agent_id(state, &session_key, meta.agent_id.as_deref()).await;
            let _ = session_meta
                .set_agent_id(&session_key, Some(&default_agent))
                .await;
        }
    }

    // Channel platforms do not expose bot read receipts. Use inbound
    // user activity as a heuristic and mark prior session history seen.
    state.services.session.mark_seen(&session_key).await;

    let chat = state.chat();
    let mut params = serde_json::json!({
        "content": content_parts,
        "channel": &meta,
        "_session_key": &session_key,
        // Defer reply-target registration until chat.send() actually
        // starts executing this message (after semaphore acquire).
        antre_chat::params::CHANNEL_REPLY_TARGET: &reply_to,
        "_native_channel_request": true,
    });
    if let Some(ref documents) = meta.documents {
        params["_document_files"] = serde_json::json!(documents);
    }

    // Same privilege gate as the text path: an image or voice note from a
    // guest must not hand the agent host-reaching tools either.
    let sender_role =
        resolve_sender_role(state, &reply_to.account_id, meta.sender_id.as_deref()).await;
    if !is_trusted_channel_turn(sender_role, &reply_to) {
        apply_untrusted_channel_context(&mut params);
    }

    // Forward the channel's default model if configured
    if let Some(ref model) = meta.model {
        params["model"] = serde_json::json!(model);

        let session_has_model = if let Some(ref sm) = state.services.session_metadata {
            sm.get(&session_key).await.and_then(|e| e.model).is_some()
        } else {
            false
        };
        if !session_has_model {
            let _ = state
                .services
                .session
                .patch(serde_json::json!({
                    "key": &session_key,
                    "model": model,
                }))
                .await;

            let display: String = if let Ok(models_val) = state.services.model.list().await
                && let Some(models) = models_val.as_array()
            {
                models
                    .iter()
                    .find(|m| m.get("id").and_then(|v| v.as_str()) == Some(model))
                    .and_then(|m| m.get("displayName").and_then(|v| v.as_str()))
                    .unwrap_or(model)
                    .to_string()
            } else {
                model.clone()
            };
            let msg = format!("Using {display}. Use /model to change.");
            state.push_channel_status_log(&session_key, msg).await;
        }
    } else {
        let session_has_model = if let Some(ref sm) = state.services.session_metadata {
            sm.get(&session_key).await.and_then(|e| e.model).is_some()
        } else {
            false
        };
        if !session_has_model
            && let Ok(models_val) = state.services.model.list().await
            && let Some(models) = models_val.as_array()
            && let Some(first) = models.first()
            && let Some(id) = first.get("id").and_then(|v| v.as_str())
        {
            params["model"] = serde_json::json!(id);
            let _ = state
                .services
                .session
                .patch(serde_json::json!({
                    "key": &session_key,
                    "model": id,
                }))
                .await;

            let display = first
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or(id);
            let msg = format!("Using {display}. Use /model to change.");
            state.push_channel_status_log(&session_key, msg).await;
        }
    }

    let send_result = chat.send(params).await;
    if let Some(done_tx) = typing_done {
        let _ = done_tx.send(());
    }

    if let Err(e) = send_result {
        error!("channel dispatch_to_chat_with_attachments failed: {e}");
        if let Some(outbound) = state.services.channel_outbound_arc() {
            let error_msg = format!("\u{26a0}\u{fe0f} {e}");
            if let Err(send_err) = outbound
                .send_text(
                    &reply_to.account_id,
                    &reply_to.outbound_to(),
                    &error_msg,
                    reply_to.message_id.as_deref(),
                )
                .await
            {
                warn!("failed to send error back to channel: {send_err}");
            }
        }
    }
}

#[cfg(test)]
#[path = "attachments_tests.rs"]
mod tests;
