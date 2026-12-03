use serde_json::json;

use super::*;

fn chat(value: serde_json::Value) -> Result<Prompt, ApiError> {
    chat_prompt(&serde_json::from_value(value).unwrap())
}

fn responses(value: serde_json::Value) -> Result<Prompt, ApiError> {
    responses_prompt(&serde_json::from_value(value).unwrap())
}

#[test]
fn converts_full_chat_conversation() {
    let prompt = chat(json!({
        "model": "m",
        "messages": [
            {"role": "system", "content": "sys"},
            {"role": "user", "content": [
                {"type": "text", "text": "look"},
                {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}
            ], "name": "bob"},
            {"role": "assistant", "content": "", "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": "get", "arguments": "{\"a\":1}"}}
            ]},
            {"role": "tool", "tool_call_id": "c1", "content": [{"type": "text", "text": "res"}]}
        ],
        "tools": [{"type": "function", "function": {"name": "get", "description": "d"}}],
        "tool_choice": "required"
    }))
    .unwrap();

    assert_eq!(prompt.messages.len(), 4);
    assert!(matches!(&prompt.messages[0], ChatMessage::System { content } if content == "sys"));
    let ChatMessage::User {
        content: UserContent::Multimodal(parts),
        name,
    } = &prompt.messages[1]
    else {
        panic!("expected multimodal user message");
    };
    assert_eq!(name.as_deref(), Some("bob"));
    assert!(
        matches!(&parts[1], AntrePart::Image { media_type, data } if media_type == "image/png" && data == "AAAA")
    );
    let ChatMessage::Assistant {
        content,
        tool_calls,
        ..
    } = &prompt.messages[2]
    else {
        panic!("expected assistant");
    };
    assert!(content.is_none());
    assert_eq!(tool_calls[0].arguments, json!({"a": 1}));
    assert!(
        matches!(&prompt.messages[3], ChatMessage::Tool { tool_call_id, content } if tool_call_id == "c1" && content == "res")
    );
    assert_eq!(prompt.tools[0]["name"], "get");
    assert_eq!(prompt.tools[0]["parameters"]["type"], "object");
    assert_eq!(prompt.tool_choice, Some(ToolChoice::Any));
}

#[test]
fn rejects_remote_images_and_unknown_parts() {
    let remote = chat(
        json!({"model": "m", "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "http://169.254.169.254/latest"}}
        ]}]}),
    );
    assert!(remote.unwrap_err().message.contains("data: URIs"));

    let not_image = chat(
        json!({"model": "m", "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:text/html;base64,PGI+"}}
        ]}]}),
    );
    assert!(not_image.is_err());

    let audio = chat(
        json!({"model": "m", "messages": [{"role": "user", "content": [
            {"type": "input_audio", "input_audio": {"data": "x"}}
        ]}]}),
    );
    assert!(audio.is_err());
}

#[test]
fn rejects_bad_tools_and_empty_messages() {
    assert!(chat(json!({"model": "m", "messages": []})).is_err());
    let bad_name = chat(
        json!({"model": "m", "messages": [{"role": "user", "content": "x"}],
        "tools": [{"type": "function", "function": {"name": "../etc"}}]}),
    );
    assert_eq!(bad_name.unwrap_err().param, Some("tools"));
    let bad_args = chat(json!({"model": "m", "messages": [
        {"role": "assistant", "tool_calls": [{"id": "c", "type": "function", "function": {"name": "f", "arguments": "{oops"}}]}
    ]}));
    assert!(bad_args.is_err());
}

#[test]
fn tool_choice_without_tools_is_dropped() {
    let prompt = chat(
        json!({"model": "m", "messages": [{"role": "user", "content": "x"}],
        "tool_choice": "none"}),
    )
    .unwrap();
    assert!(prompt.tool_choice.is_none());
}

#[test]
fn converts_responses_items() {
    let prompt = responses(json!({
        "model": "m",
        "instructions": "be terse",
        "input": [
            {"role": "user", "content": [{"type": "input_text", "text": "q"}]},
            {"type": "function_call", "call_id": "c1", "name": "f", "arguments": "{}"},
            {"type": "function_call", "call_id": "c2", "name": "g", "arguments": ""},
            {"type": "function_call_output", "call_id": "c1", "output": "1"},
            {"type": "function_call_output", "call_id": "c2", "output": "2"},
            {"role": "assistant", "content": [{"type": "output_text", "text": "done"}]}
        ],
        "tools": [{"type": "function", "name": "f", "parameters": {"type": "object"}}],
        "tool_choice": {"type": "function", "name": "f"}
    }))
    .unwrap();
    assert_eq!(prompt.messages.len(), 6);
    assert!(matches!(&prompt.messages[0], ChatMessage::System { .. }));
    let ChatMessage::Assistant { tool_calls, .. } = &prompt.messages[2] else {
        panic!("expected grouped calls");
    };
    assert_eq!(tool_calls.len(), 2);
    assert!(
        matches!(&prompt.messages[5], ChatMessage::Assistant { content: Some(t), .. } if t == "done")
    );
    assert_eq!(
        prompt.tool_choice,
        Some(ToolChoice::Tool { name: "f".into() })
    );
}

#[test]
fn responses_rejects_unsupported_features() {
    assert!(
        responses(json!({"model": "m", "input": "x", "previous_response_id": "resp_1"})).is_err()
    );
    assert!(
        responses(json!({"model": "m", "input": "x", "tools": [{"type": "web_search"}]})).is_err()
    );
    assert!(responses(json!({"model": "m", "input": [{"type": "reasoning"}]})).is_err());
    assert!(responses(json!({"model": "m", "input": [], "instructions": "only this"})).is_err());
}

#[test]
fn agent_text_folds_history() {
    let prompt = chat(json!({"model": "agent:main", "messages": [
        {"role": "system", "content": "answer in French"},
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "hello"},
        {"role": "user", "content": "how are you?"}
    ]}))
    .unwrap();
    let text = agent_text(&prompt).unwrap();
    assert_eq!(
        text,
        "Instructions from the API client:\nanswer in French\n\nConversation so far:\nUser: hi\nAssistant: hello\n\nhow are you?"
    );

    let single =
        chat(json!({"model": "agent:main", "messages": [{"role": "user", "content": "q"}]}))
            .unwrap();
    assert_eq!(agent_text(&single).unwrap(), "q");
}

#[test]
fn agent_text_rejects_tools_and_non_user_last() {
    let with_tools = chat(
        json!({"model": "agent:main", "messages": [{"role": "user", "content": "q"}],
        "tools": [{"type": "function", "function": {"name": "f"}}]}),
    )
    .unwrap();
    assert_eq!(agent_text(&with_tools).unwrap_err().param, Some("tools"));

    let assistant_last = chat(json!({"model": "agent:main", "messages": [
        {"role": "user", "content": "q"}, {"role": "assistant", "content": "a"}
    ]}))
    .unwrap();
    assert!(agent_text(&assistant_last).is_err());
}
