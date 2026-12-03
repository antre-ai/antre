//! Responses API wire types (`POST /v1/responses`), stateless subset: no
//! `previous_response_id`, no stored responses, function tools only.

use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct ResponsesRequest {
    pub model: String,
    pub input: ResponsesInput,
    #[serde(default)]
    pub instructions: Option<String>,
    #[serde(default)]
    pub stream: bool,
    #[serde(default)]
    pub tools: Option<Vec<ResponsesTool>>,
    #[serde(default)]
    pub tool_choice: Option<ResponsesToolChoice>,
    #[serde(default)]
    pub previous_response_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum ResponsesInput {
    Text(String),
    Items(Vec<InputItem>),
}

/// One input item. `type` may be left out for messages, so the variant is
/// chosen by [`InputItem::kind`] rather than by a serde tag.
#[derive(Debug, Deserialize)]
pub struct InputItem {
    #[serde(rename = "type", default)]
    pub kind: InputItemKind,
    #[serde(default)]
    pub role: Option<InputRole>,
    #[serde(default)]
    pub content: Option<InputContent>,
    #[serde(default)]
    pub call_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub arguments: Option<String>,
    #[serde(default)]
    pub output: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputItemKind {
    #[default]
    Message,
    FunctionCall,
    FunctionCallOutput,
    #[serde(other)]
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputRole {
    System,
    Developer,
    User,
    Assistant,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum InputContent {
    Text(String),
    Parts(Vec<InputPart>),
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum InputPart {
    InputText {
        text: String,
    },
    OutputText {
        text: String,
    },
    InputImage {
        #[serde(default)]
        image_url: Option<String>,
    },
    #[serde(other)]
    Unsupported,
}

#[derive(Debug, Deserialize)]
pub struct ResponsesTool {
    #[serde(rename = "type")]
    pub kind: ResponsesToolKind,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub parameters: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResponsesToolKind {
    Function,
    #[serde(other)]
    Unsupported,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum ResponsesToolChoice {
    Mode(super::chat::ToolChoiceMode),
    Named { name: String },
}

// ── Response objects ────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct ResponseObject {
    pub id: String,
    pub object: &'static str,
    pub created_at: i64,
    pub status: ResponseStatus,
    pub model: String,
    pub output: Vec<OutputItem>,
    pub usage: Option<ResponseUsage>,
    pub parallel_tool_calls: bool,
    pub error: Option<ResponseErrorBody>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ResponseStatus {
    InProgress,
    Completed,
    Failed,
    Incomplete,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum OutputItem {
    Message {
        id: String,
        role: &'static str,
        status: ItemStatus,
        content: Vec<OutputContent>,
    },
    FunctionCall {
        id: String,
        call_id: String,
        name: String,
        arguments: String,
        status: ItemStatus,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemStatus {
    InProgress,
    Completed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum OutputContent {
    OutputText { text: String, annotations: Vec<()> },
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct ResponseUsage {
    pub input_tokens: u64,
    pub input_tokens_details: InputTokensDetails,
    pub output_tokens: u64,
    pub output_tokens_details: OutputTokensDetails,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct InputTokensDetails {
    pub cached_tokens: u64,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct OutputTokensDetails {
    pub reasoning_tokens: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResponseErrorBody {
    pub code: String,
    pub message: String,
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn parses_text_and_item_inputs() {
        let text: ResponsesRequest =
            serde_json::from_value(serde_json::json!({"model": "m", "input": "hello"})).unwrap();
        assert!(matches!(text.input, ResponsesInput::Text(ref t) if t == "hello"));

        let items: ResponsesRequest = serde_json::from_value(serde_json::json!({
            "model": "m",
            "input": [
                {"role": "user", "content": "hi"},
                {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "x"}]},
                {"type": "function_call", "call_id": "c1", "name": "f", "arguments": "{}"},
                {"type": "function_call_output", "call_id": "c1", "output": "42"},
                {"type": "reasoning", "summary": []}
            ],
            "tools": [{"type": "function", "name": "f"}, {"type": "web_search"}]
        }))
        .unwrap();
        let ResponsesInput::Items(items_list) = items.input else {
            panic!("expected items");
        };
        let kinds: Vec<_> = items_list.iter().map(|i| i.kind).collect();
        assert_eq!(kinds, vec![
            InputItemKind::Message,
            InputItemKind::Message,
            InputItemKind::FunctionCall,
            InputItemKind::FunctionCallOutput,
            InputItemKind::Unsupported,
        ]);
        let tools = items.tools.unwrap();
        assert_eq!(tools[1].kind, ResponsesToolKind::Unsupported);
    }

    #[test]
    fn output_items_serialize_with_type_tag() {
        let item = OutputItem::Message {
            id: "msg_1".into(),
            role: "assistant",
            status: ItemStatus::Completed,
            content: vec![OutputContent::OutputText {
                text: "hi".into(),
                annotations: Vec::new(),
            }],
        };
        let value = serde_json::to_value(item).unwrap();
        assert_eq!(value["type"], "message");
        assert_eq!(value["content"][0]["type"], "output_text");
        assert_eq!(value["content"][0]["annotations"], serde_json::json!([]));
    }
}
