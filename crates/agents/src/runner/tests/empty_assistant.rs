//! A retry must not send an empty assistant message: strict providers
//! (Kimi) reject the whole request.

use {
    super::helpers::*,
    crate::model::{ChatMessage, CompletionResponse, LlmProvider, StreamEvent, ToolCall, Usage},
    async_trait::async_trait,
    std::{
        collections::VecDeque,
        pin::Pin,
        sync::{Arc, Mutex},
    },
    tokio_stream::Stream,
};

struct RecordingProvider {
    responses: Mutex<VecDeque<CompletionResponse>>,
    requests: Mutex<Vec<Vec<ChatMessage>>>,
}

impl RecordingProvider {
    fn next(&self, messages: Vec<ChatMessage>) -> CompletionResponse {
        self.requests.lock().unwrap().push(messages);
        self.responses.lock().unwrap().pop_front().unwrap()
    }
}

#[async_trait]
impl LlmProvider for RecordingProvider {
    fn name(&self) -> &str {
        "strict"
    }

    fn id(&self) -> &str {
        "strict-model"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn complete(
        &self,
        messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Ok(self.next(messages.to_vec()))
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        panic!("runner must use stream_with_tools")
    }

    fn stream_with_tools(
        &self,
        messages: Vec<ChatMessage>,
        _tools: Vec<serde_json::Value>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let response = self.next(messages);
        let mut events = Vec::new();
        if let Some(text) = response.text {
            events.push(StreamEvent::Delta(text));
        }
        for (index, call) in response.tool_calls.into_iter().enumerate() {
            events.push(StreamEvent::ToolCallStart {
                id: call.id,
                name: call.name,
                index,
                metadata: None,
            });
            events.push(StreamEvent::ToolCallArgumentsDelta {
                index,
                delta: call.arguments.to_string(),
            });
            events.push(StreamEvent::ToolCallComplete { index });
        }
        events.push(StreamEvent::Done(response.usage));
        Box::pin(tokio_stream::iter(events))
    }
}

fn response(text: Option<&str>, tool_calls: Vec<ToolCall>) -> CompletionResponse {
    CompletionResponse {
        text: text.map(String::from),
        tool_calls,
        usage: Usage::default(),
        reasoning: None,
    }
}

async fn check_retry_after_an_unnamed_tool_call(streaming: bool) {
    let unnamed = ToolCall {
        id: "call-1".into(),
        name: String::new(),
        arguments: serde_json::json!({}),
        argument_diagnostic: None,
        metadata: None,
    };
    let provider = Arc::new(RecordingProvider {
        responses: Mutex::new(VecDeque::from([
            response(None, vec![unnamed]),
            response(Some("done"), vec![]),
        ])),
        requests: Mutex::new(Vec::new()),
    });
    let mut tools = ToolRegistry::new();
    tools.register(Box::new(EchoTool));
    let user = UserContent::text("go");
    let result = if streaming {
        run_agent_loop_streaming(
            provider.clone(),
            &tools,
            "Test bot",
            &user,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .await
    } else {
        run_agent_loop_with_context(
            provider.clone(),
            &tools,
            "Test bot",
            &user,
            None,
            None,
            None,
            None,
            None,
        )
        .await
    };
    assert_eq!(result.unwrap().text, "done");

    let requests = provider.requests.lock().unwrap();
    assert_eq!(requests.len(), 2, "the unnamed call is retried once");
    let empty = requests[1].iter().any(|message| match message {
        ChatMessage::Assistant {
            content,
            tool_calls,
            ..
        } => tool_calls.is_empty() && content.as_deref().is_none_or(|text| text.trim().is_empty()),
        _ => false,
    });
    assert!(
        !empty,
        "retry sent an empty assistant message: {:?}",
        requests[1]
    );
}

#[tokio::test]
async fn streaming_retry_sends_no_empty_assistant_message() {
    check_retry_after_an_unnamed_tool_call(true).await;
}

#[tokio::test]
async fn non_streaming_retry_sends_no_empty_assistant_message() {
    check_retry_after_an_unnamed_tool_call(false).await;
}
