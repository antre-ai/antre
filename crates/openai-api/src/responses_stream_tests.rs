use {
    super::*,
    crate::turn::{FinishReason, OutputToolCall, TurnSummary},
};

fn base() -> ResponseBase {
    ResponseBase {
        id: "resp_1".into(),
        created_at: 1,
        model: "m".into(),
    }
}

fn finished() -> TurnEvent {
    TurnEvent::Finished(TurnSummary {
        usage: TurnUsage {
            input_tokens: 5,
            cached_tokens: 1,
            output_tokens: 2,
        },
        finish: FinishReason::Stop,
    })
}

fn names(events: &[StreamEvent]) -> Vec<&'static str> {
    events.iter().map(StreamEvent::name).collect()
}

#[test]
fn text_stream_emits_ordered_events() {
    let mut streamer = ResponsesStreamer::new(base());
    let mut events = streamer.start();
    events.extend(streamer.push(TurnEvent::Text("Hel".into())));
    events.extend(streamer.push(TurnEvent::Text("lo".into())));
    events.extend(streamer.push(finished()));
    assert_eq!(names(&events), vec![
        "response.created",
        "response.in_progress",
        "response.output_item.added",
        "response.content_part.added",
        "response.output_text.delta",
        "response.output_text.delta",
        "response.output_text.done",
        "response.content_part.done",
        "response.output_item.done",
        "response.completed",
    ]);
    let sequence: Vec<u64> = events
        .iter()
        .map(|e| {
            serde_json::to_value(e).unwrap()["sequence_number"]
                .as_u64()
                .unwrap()
        })
        .collect();
    assert_eq!(sequence, (0..10).collect::<Vec<_>>());
    let completed = serde_json::to_value(events.last().unwrap()).unwrap();
    assert_eq!(completed["type"], "response.completed");
    assert_eq!(completed["response"]["status"], "completed");
    assert_eq!(
        completed["response"]["output"][0]["content"][0]["text"],
        "Hello"
    );
    assert_eq!(completed["response"]["usage"]["total_tokens"], 7);
    assert_eq!(
        completed["response"]["usage"]["input_tokens_details"]["cached_tokens"],
        1
    );
}

#[test]
fn tool_calls_close_the_message_and_stream_arguments() {
    let mut streamer = ResponsesStreamer::new(base());
    streamer.start();
    let mut events = streamer.push(TurnEvent::Text("let me check".into()));
    events.extend(streamer.push(TurnEvent::ToolCallStart {
        index: 0,
        id: "call_1".into(),
        name: "lookup".into(),
    }));
    events.extend(streamer.push(TurnEvent::ToolCallArguments {
        index: 0,
        delta: "{}".into(),
    }));
    events.extend(streamer.push(TurnEvent::ToolCallArguments {
        index: 3,
        delta: "ignored".into(),
    }));
    events.extend(streamer.push(finished()));
    assert_eq!(names(&events), vec![
        "response.output_item.added",
        "response.content_part.added",
        "response.output_text.delta",
        "response.output_text.done",
        "response.content_part.done",
        "response.output_item.done",
        "response.output_item.added",
        "response.function_call_arguments.delta",
        "response.function_call_arguments.done",
        "response.output_item.done",
        "response.completed",
    ]);
    let completed = serde_json::to_value(events.last().unwrap()).unwrap();
    let call = &completed["response"]["output"][1];
    assert_eq!(call["type"], "function_call");
    assert_eq!(call["call_id"], "call_1");
    assert_eq!(call["arguments"], "{}");
}

#[test]
fn empty_turn_still_has_a_message() {
    let mut streamer = ResponsesStreamer::new(base());
    streamer.start();
    let events = streamer.push(finished());
    let completed = serde_json::to_value(events.last().unwrap()).unwrap();
    assert_eq!(completed["response"]["output"][0]["type"], "message");
    assert_eq!(completed["response"]["output"][0]["content"][0]["text"], "");
}

#[test]
fn failure_emits_error_then_failed() {
    let mut streamer = ResponsesStreamer::new(base());
    streamer.start();
    let events = streamer.fail(&ApiError::upstream("down"));
    assert_eq!(names(&events), vec!["error", "response.failed"]);
    let failed = serde_json::to_value(&events[1]).unwrap();
    assert_eq!(failed["response"]["status"], "failed");
    assert_eq!(failed["response"]["error"]["code"], "upstream_error");
}

#[test]
fn completed_response_lists_message_and_calls() {
    let output = TurnOutput {
        text: String::new(),
        tool_calls: vec![OutputToolCall {
            id: "c".into(),
            name: "f".into(),
            arguments: "{\"a\":1}".into(),
        }],
        summary: TurnSummary {
            usage: TurnUsage::default(),
            finish: FinishReason::ToolCalls,
        },
    };
    let value = serde_json::to_value(completed_response(&base(), output)).unwrap();
    assert_eq!(value["object"], "response");
    assert_eq!(value["output"].as_array().unwrap().len(), 1);
    assert_eq!(value["output"][0]["type"], "function_call");
}
