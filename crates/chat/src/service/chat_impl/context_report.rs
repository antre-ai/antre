//! The `breakdown` part of `chat.context`: what fills the context window.

use {antre_service_traits::ChatService, serde_json::Value};

use crate::{
    context_breakdown::{BreakdownInput, ContextBreakdown, breakdown},
    service::LiveChatService,
    types::SessionTokenUsage,
};

const MCP_TOOL_PREFIX: &str = "mcp__";

fn json_chars(value: &Value) -> u64 {
    serde_json::to_string(value).map_or(0, |text| text.len() as u64)
}

fn u64_at(value: &Value, key: &str) -> u64 {
    value.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// Characters of memory and instruction files the prompt includes.
fn memory_chars(raw_prompt: &Value, project: &Value) -> u64 {
    let memory = raw_prompt
        .get("promptMemory")
        .map_or(0, |status| u64_at(status, "chars"));
    let workspace: u64 = raw_prompt
        .get("workspaceFiles")
        .and_then(Value::as_array)
        .map_or(0, |files| {
            files
                .iter()
                .map(|file| u64_at(file, "included_chars"))
                .sum()
        });
    let project_files: u64 = project
        .get("contextFiles")
        .and_then(Value::as_array)
        .map_or(0, |files| {
            files.iter().map(|file| u64_at(file, "size")).sum()
        });
    memory + workspace + project_files
}

impl LiveChatService {
    /// `None` when the prompt cannot be built (no provider configured).
    #[allow(clippy::too_many_arguments)]
    pub(super) async fn context_breakdown(
        &self,
        params: &Value,
        tool_schemas: &[Value],
        messages: &[Value],
        project: &Value,
        usage: &SessionTokenUsage,
        context_window: u32,
        context_window_known: bool,
    ) -> Option<ContextBreakdown> {
        let raw_prompt = self.raw_prompt(params.clone()).await.ok()?;
        let native_tools = raw_prompt
            .get("native_tools")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let (mcp_schemas, builtin_schemas): (Vec<&Value>, Vec<&Value>) =
            tool_schemas.iter().partition(|schema| {
                schema
                    .get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|name| name.starts_with(MCP_TOOL_PREFIX))
            });
        // Without native tool calling the schemas are written into the
        // system prompt, which already counts them.
        let schema_chars = |schemas: &[&Value]| -> u64 {
            if native_tools {
                schemas.iter().map(|schema| json_chars(schema)).sum()
            } else {
                0
            }
        };
        let system_prompt_chars = u64_at(&raw_prompt, "charCount");
        Some(breakdown(BreakdownInput {
            system_prompt_chars,
            memory_chars: memory_chars(&raw_prompt, project).min(system_prompt_chars),
            tool_schema_chars: schema_chars(&builtin_schemas),
            mcp_tool_schema_chars: schema_chars(&mcp_schemas),
            message_chars: messages
                .iter()
                .filter_map(|message| message.get("content"))
                .map(json_chars)
                .sum(),
            reported_input_tokens: usage.current_request_input_tokens
                + usage.current_request_cache_read_tokens
                + usage.current_request_cache_write_tokens,
            context_window: u64::from(context_window),
            context_window_known,
        }))
    }
}

#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn memory_counts_memory_workspace_and_project_files() {
        let raw = json!({
            "promptMemory": {"chars": 100},
            "workspaceFiles": [{"included_chars": 30}, {"included_chars": 20}],
        });
        let project = json!({"contextFiles": [{"size": 7}]});
        assert_eq!(memory_chars(&raw, &project), 157);
        assert_eq!(memory_chars(&json!({}), &Value::Null), 0);
    }
}
