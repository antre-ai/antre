//! Conversion of client requests into Antre [`Prompt`]s.
//!
//! Client JSON is never handed to Antre's session-history converters: those
//! read persisted fields such as media paths, which a client must not control.
//! Images are accepted only as `data:` URIs, so the gateway never fetches a
//! client-supplied URL.

use antre_agents::{
    model::{ChatMessage, ContentPart as AntrePart, ToolCall, ToolChoice, UserContent},
    multimodal::parse_data_uri,
};

use crate::{
    error::ApiError,
    turn::Prompt,
    wire::{
        chat::{
            ChatCompletionRequest, ContentPart, MessageContent, RequestMessage, RequestToolCall,
            ToolChoiceMode, ToolChoiceParam, ToolDefinition,
        },
        responses::{
            InputContent, InputItem, InputItemKind, InputPart, InputRole, ResponsesInput,
            ResponsesRequest, ResponsesToolChoice, ResponsesToolKind,
        },
    },
};

/// Build the prompt of a Chat Completions request.
pub fn chat_prompt(request: &ChatCompletionRequest) -> Result<Prompt, ApiError> {
    if request.messages.is_empty() {
        return Err(ApiError::invalid_request("messages must not be empty").with_param("messages"));
    }
    let messages = request
        .messages
        .iter()
        .map(chat_message)
        .collect::<Result<Vec<_>, _>>()?;
    let tools = request
        .tools
        .iter()
        .flatten()
        .map(|tool: &ToolDefinition| {
            tool_schema(
                &tool.function.name,
                tool.function.description.as_deref(),
                tool.function.parameters.as_ref(),
            )
        })
        .collect::<Result<Vec<_>, _>>()?;
    let tool_choice = request.tool_choice.as_ref().map(|choice| match choice {
        ToolChoiceParam::Mode(mode) => mode_choice(*mode),
        ToolChoiceParam::Named { function } => ToolChoice::Tool {
            name: function.name.clone(),
        },
    });
    Ok(Prompt {
        messages,
        tool_choice: tool_choice.filter(|_| !tools.is_empty()),
        tools,
    })
}

fn chat_message(message: &RequestMessage) -> Result<ChatMessage, ApiError> {
    Ok(match message {
        RequestMessage::System { content } | RequestMessage::Developer { content } => {
            ChatMessage::system(text_only(content)?)
        },
        RequestMessage::User { content, name } => {
            let content = user_content(content)?;
            let name = name.as_deref().and_then(ChatMessage::sanitize_message_name);
            ChatMessage::User { content, name }
        },
        RequestMessage::Assistant {
            content,
            tool_calls,
        } => {
            let text = content.as_ref().map(text_only).transpose()?;
            let calls = tool_calls
                .iter()
                .flatten()
                .map(request_tool_call)
                .collect::<Result<Vec<_>, _>>()?;
            ChatMessage::assistant_with_tools(text.filter(|t| !t.is_empty()), calls)
        },
        RequestMessage::Tool {
            content,
            tool_call_id,
        } => ChatMessage::tool(tool_call_id.clone(), text_only(content)?),
    })
}

fn request_tool_call(call: &RequestToolCall) -> Result<ToolCall, ApiError> {
    tool_call(&call.id, &call.function.name, &call.function.arguments)
}

fn tool_call(id: &str, name: &str, arguments: &str) -> Result<ToolCall, ApiError> {
    let arguments = if arguments.trim().is_empty() {
        serde_json::Value::Object(serde_json::Map::new())
    } else {
        serde_json::from_str(arguments).map_err(|_| {
            ApiError::invalid_request(format!(
                "tool call '{id}' has arguments that are not valid JSON"
            ))
        })?
    };
    Ok(ToolCall {
        id: id.to_string(),
        name: name.to_string(),
        arguments,
        argument_diagnostic: None,
        metadata: None,
    })
}

fn text_only(content: &MessageContent) -> Result<String, ApiError> {
    match content {
        MessageContent::Text(text) => Ok(text.clone()),
        MessageContent::Parts(parts) => parts
            .iter()
            .map(|part| match part {
                ContentPart::Text { text } => Ok(text.as_str()),
                ContentPart::ImageUrl { .. } => Err(ApiError::invalid_request(
                    "images are only accepted in user messages",
                )),
                ContentPart::Unsupported => Err(unsupported_part()),
            })
            .collect::<Result<Vec<_>, _>>()
            .map(|texts| texts.concat()),
    }
}

fn user_content(content: &MessageContent) -> Result<UserContent, ApiError> {
    let parts = match content {
        MessageContent::Text(text) => return Ok(UserContent::text(text.clone())),
        MessageContent::Parts(parts) => parts,
    };
    let converted = parts
        .iter()
        .map(|part| match part {
            ContentPart::Text { text } => Ok(AntrePart::Text(text.clone())),
            ContentPart::ImageUrl { image_url } => image_part(&image_url.url),
            ContentPart::Unsupported => Err(unsupported_part()),
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(collapse_parts(converted))
}

fn collapse_parts(parts: Vec<AntrePart>) -> UserContent {
    if parts.iter().all(|part| matches!(part, AntrePart::Text(_))) {
        let text = parts
            .into_iter()
            .filter_map(|part| match part {
                AntrePart::Text(text) => Some(text),
                AntrePart::Image { .. } => None,
            })
            .collect::<String>();
        return UserContent::text(text);
    }
    UserContent::Multimodal(parts)
}

fn image_part(url: &str) -> Result<AntrePart, ApiError> {
    let (media_type, data) = parse_data_uri(url).ok_or_else(|| {
        ApiError::invalid_request(
            "images must be sent inline as data: URIs; remote image URLs are not fetched",
        )
    })?;
    if !media_type.starts_with("image/") {
        return Err(ApiError::invalid_request(format!(
            "unsupported image type '{media_type}'"
        )));
    }
    Ok(AntrePart::Image {
        media_type: media_type.to_string(),
        data: data.to_string(),
    })
}

fn unsupported_part() -> ApiError {
    ApiError::invalid_request("only text and image_url content parts are supported")
}

fn mode_choice(mode: ToolChoiceMode) -> ToolChoice {
    match mode {
        ToolChoiceMode::None => ToolChoice::None,
        ToolChoiceMode::Auto => ToolChoice::Auto,
        ToolChoiceMode::Required => ToolChoice::Any,
    }
}

fn tool_schema(
    name: &str,
    description: Option<&str>,
    parameters: Option<&serde_json::Value>,
) -> Result<serde_json::Value, ApiError> {
    let valid_name = !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid_name {
        return Err(ApiError::invalid_request(format!(
            "invalid tool name '{name}': use 1-64 letters, digits, '_' or '-'"
        ))
        .with_param("tools"));
    }
    let parameters = parameters
        .cloned()
        .unwrap_or_else(|| serde_json::json!({"type": "object", "properties": {}}));
    Ok(serde_json::json!({
        "name": name,
        "description": description.unwrap_or_default(),
        "parameters": parameters,
    }))
}

/// Build the prompt of a Responses API request.
pub fn responses_prompt(request: &ResponsesRequest) -> Result<Prompt, ApiError> {
    if request.previous_response_id.is_some() {
        return Err(ApiError::invalid_request(
            "previous_response_id is not supported: responses are not stored, send the full input",
        )
        .with_param("previous_response_id"));
    }
    let mut messages = Vec::new();
    if let Some(instructions) = request.instructions.as_deref().filter(|s| !s.is_empty()) {
        messages.push(ChatMessage::system(instructions));
    }
    match &request.input {
        ResponsesInput::Text(text) => messages.push(ChatMessage::user(text.clone())),
        ResponsesInput::Items(items) => append_items(items, &mut messages)?,
    }
    if !messages
        .iter()
        .any(|m| !matches!(m, ChatMessage::System { .. }))
    {
        return Err(ApiError::invalid_request("input must not be empty").with_param("input"));
    }
    let tools = request
        .tools
        .iter()
        .flatten()
        .map(|tool| match (tool.kind, tool.name.as_deref()) {
            (ResponsesToolKind::Function, Some(name)) => {
                tool_schema(name, tool.description.as_deref(), tool.parameters.as_ref())
            },
            (ResponsesToolKind::Function, None) => {
                Err(ApiError::invalid_request("function tools need a name").with_param("tools"))
            },
            (ResponsesToolKind::Unsupported, _) => Err(ApiError::invalid_request(
                "only function tools are supported",
            )
            .with_param("tools")),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let tool_choice = request.tool_choice.as_ref().map(|choice| match choice {
        ResponsesToolChoice::Mode(mode) => mode_choice(*mode),
        ResponsesToolChoice::Named { name } => ToolChoice::Tool { name: name.clone() },
    });
    Ok(Prompt {
        messages,
        tool_choice: tool_choice.filter(|_| !tools.is_empty()),
        tools,
    })
}

fn append_items(items: &[InputItem], messages: &mut Vec<ChatMessage>) -> Result<(), ApiError> {
    for item in items {
        match item.kind {
            InputItemKind::Message => messages.push(input_message(item)?),
            InputItemKind::FunctionCall => {
                let (Some(call_id), Some(name)) = (item.call_id.as_deref(), item.name.as_deref())
                else {
                    return Err(ApiError::invalid_request(
                        "function_call items need call_id and name",
                    ));
                };
                let call = tool_call(call_id, name, item.arguments.as_deref().unwrap_or(""))?;
                // Consecutive calls belong to one assistant turn.
                match messages.last_mut() {
                    Some(ChatMessage::Assistant { tool_calls, .. }) => tool_calls.push(call),
                    _ => messages.push(ChatMessage::assistant_with_tools(None, vec![call])),
                }
            },
            InputItemKind::FunctionCallOutput => {
                let call_id = item.call_id.as_deref().ok_or_else(|| {
                    ApiError::invalid_request("function_call_output items need call_id")
                })?;
                messages.push(ChatMessage::tool(
                    call_id,
                    item.output.clone().unwrap_or_default(),
                ));
            },
            InputItemKind::Unsupported => {
                return Err(ApiError::invalid_request(
                    "only message, function_call and function_call_output input items are supported",
                )
                .with_param("input"));
            },
        }
    }
    Ok(())
}

fn input_message(item: &InputItem) -> Result<ChatMessage, ApiError> {
    let role = item
        .role
        .ok_or_else(|| ApiError::invalid_request("message items need a role"))?;
    let content = item
        .content
        .as_ref()
        .ok_or_else(|| ApiError::invalid_request("message items need content"))?;
    let parts = match content {
        InputContent::Text(text) => vec![AntrePart::Text(text.clone())],
        InputContent::Parts(parts) => parts
            .iter()
            .map(|part| match part {
                InputPart::InputText { text } | InputPart::OutputText { text } => {
                    Ok(AntrePart::Text(text.clone()))
                },
                InputPart::InputImage {
                    image_url: Some(url),
                } => image_part(url),
                InputPart::InputImage { image_url: None } => Err(ApiError::invalid_request(
                    "input_image parts need an inline image_url (data: URI)",
                )),
                InputPart::Unsupported => Err(ApiError::invalid_request(
                    "only input_text, output_text and input_image parts are supported",
                )),
            })
            .collect::<Result<Vec<_>, _>>()?,
    };
    let content = collapse_parts(parts);
    let text_of = |content: UserContent| match content {
        UserContent::Text(text) => Ok(text),
        UserContent::Multimodal(_) => Err(ApiError::invalid_request(
            "images are only accepted in user messages",
        )),
    };
    Ok(match role {
        InputRole::System | InputRole::Developer => ChatMessage::system(text_of(content)?),
        InputRole::Assistant => ChatMessage::assistant(text_of(content)?),
        InputRole::User => ChatMessage::User {
            content,
            name: None,
        },
    })
}

/// Text of an agent-mode request: the last user message, preceded by the
/// client's instructions and earlier turns when the request carries them.
pub fn agent_text(prompt: &Prompt) -> Result<String, ApiError> {
    if !prompt.tools.is_empty() {
        return Err(ApiError::invalid_request(
            "client tools are only supported with provider models; agents use their own tools",
        )
        .with_param("tools"));
    }
    let Some((ChatMessage::User { content, .. }, earlier)) = prompt.messages.split_last() else {
        return Err(ApiError::invalid_request(
            "the last message of an agent request must come from the user",
        )
        .with_param("messages"));
    };
    let last = plain_text(content)?;
    let mut instructions = Vec::new();
    let mut transcript = Vec::new();
    for message in earlier {
        match message {
            ChatMessage::System { content } => instructions.push(content.clone()),
            ChatMessage::User { content, .. } => {
                transcript.push(format!("User: {}", plain_text(content)?));
            },
            ChatMessage::Assistant {
                content: Some(text),
                ..
            } => transcript.push(format!("Assistant: {text}")),
            ChatMessage::Assistant { content: None, .. } | ChatMessage::Tool { .. } => {},
        }
    }
    if instructions.is_empty() && transcript.is_empty() {
        return Ok(last);
    }
    let mut text = String::new();
    if !instructions.is_empty() {
        text.push_str("Instructions from the API client:\n");
        text.push_str(&instructions.join("\n"));
        text.push_str("\n\n");
    }
    if !transcript.is_empty() {
        text.push_str("Conversation so far:\n");
        text.push_str(&transcript.join("\n"));
        text.push_str("\n\n");
    }
    text.push_str(&last);
    Ok(text)
}

fn plain_text(content: &UserContent) -> Result<String, ApiError> {
    match content {
        UserContent::Text(text) => Ok(text.clone()),
        UserContent::Multimodal(_) => Err(ApiError::invalid_request(
            "images are not supported in agent requests",
        )),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "convert_tests.rs"]
mod tests;
