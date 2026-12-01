//! How the next request fills the model's context window, by category, for
//! `/context`. Categories are estimated from text size; when the provider
//! reported the last request's input tokens, the conversation takes the rest
//! of that real count.

use serde::Serialize;

/// Rough characters per token for estimates; providers tokenize differently.
const CHARS_PER_TOKEN: u64 = 4;

/// Text sizes, in characters, of what the next request sends.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct BreakdownInput {
    /// The whole system prompt, memory and project files included.
    pub system_prompt_chars: u64,
    /// Memory and instruction files inside the system prompt.
    pub memory_chars: u64,
    /// Built-in tool schemas sent beside the prompt (native tool calling).
    pub tool_schema_chars: u64,
    /// MCP tool schemas sent beside the prompt.
    pub mcp_tool_schema_chars: u64,
    /// The conversation history.
    pub message_chars: u64,
    /// Input tokens the provider reported for the latest request, cache
    /// reads and writes included; 0 when unknown.
    pub reported_input_tokens: u64,
    pub context_window: u64,
    pub context_window_known: bool,
}

/// Tokens per category. `free` is what is left of the window.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContextBreakdown {
    pub system_prompt: u64,
    pub tools: u64,
    pub mcp_tools: u64,
    pub memory_files: u64,
    pub messages: u64,
    pub free: u64,
    pub used: u64,
    pub context_window: u64,
    pub context_window_known: bool,
    /// True when the conversation size is an estimate, not derived from the
    /// provider's reported count.
    pub estimated: bool,
}

fn tokens(chars: u64) -> u64 {
    chars.div_ceil(CHARS_PER_TOKEN)
}

#[must_use]
pub(crate) fn breakdown(input: BreakdownInput) -> ContextBreakdown {
    let memory_files = tokens(input.memory_chars);
    let system_prompt = tokens(input.system_prompt_chars.saturating_sub(input.memory_chars));
    let tools = tokens(input.tool_schema_chars);
    let mcp_tools = tokens(input.mcp_tool_schema_chars);
    let fixed = system_prompt + memory_files + tools + mcp_tools;
    let estimated_messages = tokens(input.message_chars);
    let (messages, estimated) = if input.reported_input_tokens > fixed {
        (input.reported_input_tokens - fixed, false)
    } else {
        (estimated_messages, true)
    };
    let used = fixed + messages;
    ContextBreakdown {
        system_prompt,
        tools,
        mcp_tools,
        memory_files,
        messages,
        free: input.context_window.saturating_sub(used),
        used,
        context_window: input.context_window,
        context_window_known: input.context_window_known,
        estimated,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> BreakdownInput {
        BreakdownInput {
            system_prompt_chars: 4_000,
            memory_chars: 1_000,
            tool_schema_chars: 2_000,
            mcp_tool_schema_chars: 800,
            message_chars: 400,
            reported_input_tokens: 0,
            context_window: 10_000,
            context_window_known: true,
        }
    }

    #[test]
    fn estimates_every_category_from_text_size() {
        let result = breakdown(input());
        assert_eq!(result, ContextBreakdown {
            system_prompt: 750,
            tools: 500,
            mcp_tools: 200,
            memory_files: 250,
            messages: 100,
            free: 8_200,
            used: 1_800,
            context_window: 10_000,
            context_window_known: true,
            estimated: true,
        });
    }

    #[test]
    fn reported_input_gives_the_conversation_its_real_share() {
        let result = breakdown(BreakdownInput {
            reported_input_tokens: 4_700,
            ..input()
        });
        assert_eq!(result.messages, 3_000);
        assert_eq!(result.used, 4_700);
        assert_eq!(result.free, 5_300);
        assert!(!result.estimated);
    }

    #[test]
    fn overfull_or_unknown_windows_leave_nothing_free() {
        let result = breakdown(BreakdownInput {
            context_window: 1_000,
            ..input()
        });
        assert_eq!(result.free, 0);

        let unknown = breakdown(BreakdownInput {
            context_window: 0,
            context_window_known: false,
            ..input()
        });
        assert_eq!(unknown.free, 0);
        assert!(!unknown.context_window_known);
    }
}
