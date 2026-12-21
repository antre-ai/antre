//! Session token totals for `chat.context`, from loaded messages or from a
//! transcript summary.

use {crate::types::SessionTokenUsage, serde_json::Value};

#[must_use]
pub(crate) fn session_token_usage_from_messages(messages: &[Value]) -> SessionTokenUsage {
    let session_input_tokens = messages
        .iter()
        .filter_map(|m| m.get("inputTokens").and_then(|v| v.as_u64()))
        .sum();
    let session_output_tokens = messages
        .iter()
        .filter_map(|m| m.get("outputTokens").and_then(|v| v.as_u64()))
        .sum();
    let session_cache_read_tokens = messages
        .iter()
        .filter_map(|m| m.get("cacheReadTokens").and_then(|v| v.as_u64()))
        .sum();
    let session_cache_write_tokens = messages
        .iter()
        .filter_map(|m| m.get("cacheWriteTokens").and_then(|v| v.as_u64()))
        .sum();

    let (
        current_request_input_tokens,
        current_request_output_tokens,
        current_request_cache_read_tokens,
        current_request_cache_write_tokens,
    ) = messages
        .iter()
        .rev()
        .find(|m| m.get("role").and_then(|v| v.as_str()) == Some("assistant"))
        .map_or((0, 0, 0, 0), request_usage);

    SessionTokenUsage {
        session_input_tokens,
        session_output_tokens,
        session_cache_read_tokens,
        session_cache_write_tokens,
        current_request_input_tokens,
        current_request_output_tokens,
        current_request_cache_read_tokens,
        current_request_cache_write_tokens,
    }
}

/// Tokens of the request that produced assistant message `m`: the
/// `request*` counts when recorded, else the message's own counts.
fn request_usage(m: &Value) -> (u64, u64, u64, u64) {
    let input = m
        .get("requestInputTokens")
        .and_then(|v| v.as_u64())
        .or_else(|| m.get("inputTokens").and_then(|v| v.as_u64()))
        .unwrap_or(0);
    let output = m
        .get("requestOutputTokens")
        .and_then(|v| v.as_u64())
        .or_else(|| m.get("outputTokens").and_then(|v| v.as_u64()))
        .unwrap_or(0);
    let cache_read = m
        .get("requestCacheReadTokens")
        .and_then(|v| v.as_u64())
        .or_else(|| m.get("cacheReadTokens").and_then(|v| v.as_u64()))
        .unwrap_or(0);
    let cache_write = m
        .get("requestCacheWriteTokens")
        .and_then(|v| v.as_u64())
        .or_else(|| m.get("cacheWriteTokens").and_then(|v| v.as_u64()))
        .unwrap_or(0);
    (input, output, cache_read, cache_write)
}

/// [`session_token_usage_from_messages`] from a transcript summary, which
/// holds the same sums and last assistant reply without the entries.
pub(crate) fn session_token_usage_from_summary(
    summary: &antre_sessions::TranscriptSummary,
) -> SessionTokenUsage {
    let (
        current_request_input_tokens,
        current_request_output_tokens,
        current_request_cache_read_tokens,
        current_request_cache_write_tokens,
    ) = summary
        .last_assistant
        .as_ref()
        .map_or((0, 0, 0, 0), request_usage);
    SessionTokenUsage {
        session_input_tokens: summary.tokens.input_tokens,
        session_output_tokens: summary.tokens.output_tokens,
        session_cache_read_tokens: summary.tokens.cache_read_tokens,
        session_cache_write_tokens: summary.tokens.cache_write_tokens,
        current_request_input_tokens,
        current_request_output_tokens,
        current_request_cache_read_tokens,
        current_request_cache_write_tokens,
    }
}
