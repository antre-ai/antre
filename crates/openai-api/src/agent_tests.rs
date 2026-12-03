use super::*;

fn request(tools: OpenAiAgentTools) -> AgentRequest {
    AgentRequest {
        agent_id: "main".into(),
        session_key: "openai:1:abc".into(),
        text: "hello".into(),
        tools,
        timeout: Duration::from_secs(5),
    }
}

#[test]
fn session_keys_are_namespaced_per_key() {
    let fresh = session_key(7, None).unwrap();
    assert!(fresh.starts_with("openai:7:"));
    assert_ne!(fresh, session_key(7, None).unwrap());
    assert_eq!(
        session_key(7, Some("thread-1")).unwrap(),
        "openai:7:thread-1"
    );
    assert!(session_key(7, Some("  ")).unwrap().starts_with("openai:7:"));
    assert!(session_key(7, Some("../main")).is_err());
    assert!(session_key(7, Some(&"a".repeat(65))).is_err());
}

#[test]
fn tool_access_maps_to_send_params() {
    let trusted = send_params(&request(OpenAiAgentTools::Trusted));
    assert_eq!(trusted["agent_id"], "main");
    assert_eq!(trusted["_session_key"], "openai:1:abc");
    assert!(trusted.get("_tool_audience").is_none());

    let public = send_params(&request(OpenAiAgentTools::Public));
    assert_eq!(public["_tool_audience"], "public");
    assert!(public.get("_tool_policy").is_none());

    let none = send_params(&request(OpenAiAgentTools::None));
    assert_eq!(none["_tool_policy"], json!({"deny": ["*"]}));
}

#[test]
fn parses_only_this_sessions_chat_frames() {
    let delta =
        json!({"event": "chat", "payload": {"sessionKey": "s", "state": "delta", "text": "hi"}});
    assert_eq!(
        parse_frame(&delta.to_string(), "s"),
        Frame::Delta("hi".into())
    );
    assert_eq!(parse_frame(&delta.to_string(), "other"), Frame::Other);
    let iteration = json!({"event": "chat", "payload": {"sessionKey": "s", "state": "iteration"}});
    assert_eq!(parse_frame(&iteration.to_string(), "s"), Frame::Iteration);
    let empty =
        json!({"event": "chat", "payload": {"sessionKey": "s", "state": "delta", "text": ""}});
    assert_eq!(parse_frame(&empty.to_string(), "s"), Frame::Other);
    assert_eq!(parse_frame("not json", "s"), Frame::Other);
}

#[test]
fn reads_usage_and_text_from_send_sync_results() {
    let result = json!({
        "text": "answer",
        "inputTokens": 10,
        "outputTokens": 3,
        "cacheReadTokens": 4,
        "cacheWriteTokens": 1
    });
    assert_eq!(result_text(&result), "answer");
    assert_eq!(result_usage(&result), TurnUsage {
        input_tokens: 15,
        cached_tokens: 4,
        output_tokens: 3,
    });
    assert_eq!(result_usage(&json!({})), TurnUsage::default());
}
