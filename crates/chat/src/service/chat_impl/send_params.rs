use {serde_json::Value, tracing::debug};

use {
    antre_config::schema::AgentToolControls,
    antre_service_traits::ServiceError,
    antre_sessions::{ContentBlock, MessageContent},
    antre_tools::policy::ToolPolicy,
};

use crate::{
    message::infer_reply_medium,
    types::{AssistantTurnOutput, ReplyMedium},
};

pub(super) struct SendParams {
    pub(super) history_limits: Option<(usize, usize)>,
    pub(super) text: String,
    pub(super) message_content: MessageContent,
    pub(super) desired_reply_medium: ReplyMedium,
    pub(super) conn_id: Option<String>,
    pub(super) explicit_model: Option<String>,
    pub(super) tool_controls: AgentToolControls,
    pub(super) request_tool_policy: Option<ToolPolicy>,
    pub(super) ephemeral: bool,
    pub(super) stream_only: bool,
}

pub(super) fn parse(params: &Value, has_tools: bool) -> Result<SendParams, ServiceError> {
    let history_limits = params
        .get("_history_limits")
        .and_then(Value::as_object)
        .and_then(|limits| {
            let max_messages = usize::try_from(limits.get("max_messages")?.as_u64()?).ok()?;
            let max_bytes = usize::try_from(limits.get("max_bytes")?.as_u64()?).ok()?;
            Some((max_messages, max_bytes))
        });
    let (text, message_content) = parse_message_content(params)?;
    let desired_reply_medium = infer_reply_medium(params, &text);
    let conn_id = params
        .get("_conn_id")
        .and_then(Value::as_str)
        .map(String::from);
    let explicit_model = params
        .get("model")
        .and_then(Value::as_str)
        .map(String::from);
    let tool_controls = AgentToolControls::from_tool_context(Some(params));
    let request_tool_policy = params
        .get("_tool_policy")
        .cloned()
        .map(serde_json::from_value::<ToolPolicy>)
        .transpose()
        .map_err(|error| format!("invalid '_tool_policy' parameter: {error}"))?;
    let ephemeral = params
        .get("_ephemeral")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let explicit_stream_only = params
        .get("stream_only")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let stream_only = explicit_stream_only || !has_tools;
    debug!(
        explicit_stream_only,
        has_tools, stream_only, "send() mode decision"
    );

    Ok(SendParams {
        history_limits,
        text,
        message_content,
        desired_reply_medium,
        conn_id,
        explicit_model,
        tool_controls,
        request_tool_policy,
        ephemeral,
        stream_only,
    })
}

fn parse_message_content(params: &Value) -> Result<(String, MessageContent), ServiceError> {
    let Some(content) = params.get("content") else {
        let text = params
            .get("text")
            .or_else(|| params.get("message"))
            .and_then(Value::as_str)
            .ok_or_else(|| "missing 'text', 'message', or 'content' parameter".to_string())?
            .to_string();
        return Ok((text.clone(), MessageContent::Text(text)));
    };

    let text = content
        .as_array()
        .and_then(|blocks| {
            blocks
                .iter()
                .find(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                .and_then(|block| block.get("text").and_then(Value::as_str))
        })
        .unwrap_or("[Image]")
        .to_string();
    let blocks = content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| match block.get("type")?.as_str()? {
                    "text" => Some(ContentBlock::text(block.get("text")?.as_str()?.to_string())),
                    "image_url" => Some(ContentBlock::ImageUrl {
                        image_url: antre_sessions::message::ImageUrl {
                            url: block.get("image_url")?.get("url")?.as_str()?.to_string(),
                        },
                    }),
                    "media_image" => parse_media_image(block).map(ContentBlock::MediaImage),
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    Ok((text, MessageContent::Multimodal(blocks)))
}

/// A `media_image` block names a file of the session's own media folder: one
/// path component, and an image type.
fn parse_media_image(block: &Value) -> Option<antre_sessions::MediaImage> {
    let image: antre_sessions::MediaImage = serde_json::from_value(block.clone()).ok()?;
    let single_component = matches!(
        std::path::Path::new(&image.filename)
            .components()
            .collect::<Vec<_>>()
            .as_slice(),
        [std::path::Component::Normal(_)]
    );
    (single_component && !image.filename.contains('\\') && image.media_type.starts_with("image/"))
        .then_some(image)
}

pub(super) fn turn_result(output: &AssistantTurnOutput) -> Value {
    serde_json::json!({
        "text": output.text,
        "inputTokens": output.input_tokens,
        "outputTokens": output.output_tokens,
        "cacheReadTokens": output.cache_read_tokens,
        "cacheWriteTokens": output.cache_write_tokens,
        "durationMs": output.duration_ms,
        "requestInputTokens": output.request_input_tokens,
        "requestOutputTokens": output.request_output_tokens,
        "requestCacheReadTokens": output.request_cache_read_tokens,
        "requestCacheWriteTokens": output.request_cache_write_tokens,
    })
}

/// The `user_message` chat event that echoes a sent message to other clients.
///
/// It has no `messageIndex` (same rationale as `channel_user` in dispatch.rs)
/// and carries `seq` so the web client that sent the message can drop the echo
/// of what it already rendered. The run id links the echo to the persisted
/// message when a client's history load overlaps a send.
pub(super) fn user_message_event(
    text: &str,
    run_id: &str,
    session_key: &str,
    client_seq: Option<u64>,
    origin: Option<&antre_protocol::MessageOrigin>,
) -> Value {
    serde_json::json!({
        "state": "user_message",
        "text": text,
        "runId": run_id,
        "sessionKey": session_key,
        "seq": client_seq,
        "origin": origin,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn media_block(filename: &str, media_type: &str) -> Value {
        serde_json::json!({
            "type": "media_image",
            "filename": filename,
            "media_type": media_type,
            "size_bytes": 12_000_000,
        })
    }

    #[test]
    fn content_keeps_media_image_blocks() {
        let params = serde_json::json!({
            "content": [{"type": "text", "text": "look"}, media_block("image-1.jpg", "image/jpeg")],
        });
        let (text, content) = parse_message_content(&params).unwrap();
        assert_eq!(text, "look");
        let MessageContent::Multimodal(blocks) = content else {
            panic!("expected multimodal content");
        };
        assert!(matches!(
            &blocks[1],
            ContentBlock::MediaImage(image)
                if image.filename == "image-1.jpg" && image.size_bytes == Some(12_000_000)
        ));
    }

    #[test]
    fn media_image_blocks_outside_the_session_folder_are_dropped() {
        for block in [
            media_block("../other/secret.jpg", "image/jpeg"),
            media_block("/etc/passwd", "image/jpeg"),
            media_block("a\\b.jpg", "image/jpeg"),
            media_block("", "image/jpeg"),
            media_block("notes.pdf", "application/pdf"),
        ] {
            let (_, content) =
                parse_message_content(&serde_json::json!({ "content": [block] })).unwrap();
            let MessageContent::Multimodal(blocks) = content else {
                panic!("expected multimodal content");
            };
            assert!(blocks.is_empty(), "{blocks:?}");
        }
    }

    #[test]
    fn user_message_events_carry_the_origin() {
        let origin: antre_protocol::MessageOrigin = serde_json::from_value(serde_json::json!({
            "kind": "background_task",
            "taskId": "sh-1",
            "command": "make",
            "status": "exited",
            "exitCode": 0,
            "durationMs": 10,
        }))
        .unwrap();
        let event = user_message_event("hi", "run-1", "main", Some(3), Some(&origin));
        assert_eq!(event["state"], "user_message");
        assert_eq!(event["seq"], 3);
        assert_eq!(event["origin"]["taskId"], "sh-1");
        assert!(event.get("messageIndex").is_none());
        let plain = user_message_event("hi", "run-1", "main", None, None);
        assert!(plain["origin"].is_null());
    }
}
