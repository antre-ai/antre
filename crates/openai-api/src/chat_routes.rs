//! `POST /v1/chat/completions`.

use std::convert::Infallible;

use {
    axum::{
        Json,
        body::Bytes,
        extract::State,
        http::HeaderMap,
        response::{
            IntoResponse, Response,
            sse::{Event, KeepAlive, Sse},
        },
    },
    futures::{Stream, StreamExt},
};

use crate::{
    access::authenticate,
    convert::chat_prompt,
    dispatch::{record_rejected, start_turn},
    error::ApiError,
    routes::{ensure_enabled, now_unix, parse_body},
    state::ApiState,
    turn::{TurnEvent, TurnOutput, TurnStream, TurnUsage, collect},
    wire::chat::{
        ChatCompletion, ChatCompletionChunk, ChatCompletionRequest, Choice, ChunkChoice,
        ChunkDelta, ChunkFunction, ChunkToolCall, CompletionUsage, FunctionCall, ResponseMessage,
        ResponseToolCall,
    },
};

#[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
pub async fn chat_completions(
    State(state): State<ApiState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    ensure_enabled(&state)?;
    let grant = authenticate(&state, &headers).await?;
    let started = async {
        let request: ChatCompletionRequest = parse_body(&body)?;
        let prompt = chat_prompt(&request)?;
        let turn = start_turn(
            &state,
            &grant,
            &request.model,
            prompt,
            request.stream,
            &headers,
        )
        .await?;
        Ok::<_, ApiError>((request, turn))
    }
    .await;
    let (request, turn) = started.inspect_err(|_| record_rejected(&state, grant.key_id))?;

    let meta = CompletionMeta {
        id: format!("chatcmpl-{}", uuid::Uuid::new_v4().simple()),
        created: now_unix(),
        model: request.model,
    };
    if !request.stream {
        let output = collect(turn).await?;
        return Ok(Json(completion(&meta, output)).into_response());
    }
    let include_usage = request
        .stream_options
        .is_some_and(|options| options.include_usage);
    let events = chunk_events(meta, turn, include_usage).await?;
    Ok(Sse::new(events)
        .keep_alive(KeepAlive::default())
        .into_response())
}

struct CompletionMeta {
    id: String,
    created: i64,
    model: String,
}

impl CompletionMeta {
    fn chunk(&self, delta: ChunkDelta, finish_reason: Option<&'static str>) -> ChatCompletionChunk {
        ChatCompletionChunk {
            id: self.id.clone(),
            object: "chat.completion.chunk",
            created: self.created,
            model: self.model.clone(),
            choices: vec![ChunkChoice {
                index: 0,
                delta,
                finish_reason,
                logprobs: None,
            }],
            usage: None,
        }
    }
}

fn usage(turn: TurnUsage) -> CompletionUsage {
    CompletionUsage {
        prompt_tokens: turn.input_tokens,
        completion_tokens: turn.output_tokens,
        total_tokens: turn.total(),
    }
}

fn completion(meta: &CompletionMeta, output: TurnOutput) -> ChatCompletion {
    let tool_calls: Vec<_> = output
        .tool_calls
        .into_iter()
        .map(|call| ResponseToolCall {
            id: call.id,
            kind: "function",
            function: FunctionCall {
                name: call.name,
                arguments: call.arguments,
            },
        })
        .collect();
    let content = (!output.text.is_empty() || tool_calls.is_empty()).then_some(output.text);
    ChatCompletion {
        id: meta.id.clone(),
        object: "chat.completion",
        created: meta.created,
        model: meta.model.clone(),
        choices: vec![Choice {
            index: 0,
            message: ResponseMessage {
                role: "assistant",
                content,
                tool_calls,
            },
            finish_reason: output.summary.finish.as_str(),
            logprobs: None,
        }],
        usage: usage(output.summary.usage),
    }
}

fn data_event<T: serde::Serialize>(value: &T) -> Event {
    Event::default().data(serde_json::to_string(value).unwrap_or_default())
}

fn turn_chunk(meta: &CompletionMeta, event: TurnEvent, include_usage: bool) -> Vec<Event> {
    match event {
        TurnEvent::Text(text) => vec![data_event(&meta.chunk(
            ChunkDelta {
                content: Some(text),
                ..ChunkDelta::default()
            },
            None,
        ))],
        TurnEvent::ToolCallStart { index, id, name } => vec![data_event(&meta.chunk(
            ChunkDelta {
                tool_calls: vec![ChunkToolCall {
                    index,
                    id: Some(id),
                    kind: Some("function"),
                    function: ChunkFunction {
                        name: Some(name),
                        arguments: Some(String::new()),
                    },
                }],
                ..ChunkDelta::default()
            },
            None,
        ))],
        TurnEvent::ToolCallArguments { index, delta } => vec![data_event(&meta.chunk(
            ChunkDelta {
                tool_calls: vec![ChunkToolCall {
                    index,
                    id: None,
                    kind: None,
                    function: ChunkFunction {
                        name: None,
                        arguments: Some(delta),
                    },
                }],
                ..ChunkDelta::default()
            },
            None,
        ))],
        TurnEvent::Finished(summary) => {
            let mut events = vec![data_event(
                &meta.chunk(ChunkDelta::default(), Some(summary.finish.as_str())),
            )];
            if include_usage {
                let mut chunk = meta.chunk(ChunkDelta::default(), None);
                chunk.choices.clear();
                chunk.usage = Some(usage(summary.usage));
                events.push(data_event(&chunk));
            }
            events.push(Event::default().data("[DONE]"));
            events
        },
    }
}

/// SSE events of a streaming completion. The first turn event is awaited
/// before the response starts, so errors that happen before any output
/// (unknown upstream model, quota) keep their HTTP status.
async fn chunk_events(
    meta: CompletionMeta,
    mut turn: TurnStream,
    include_usage: bool,
) -> Result<impl Stream<Item = Result<Event, Infallible>>, ApiError> {
    let first = turn.next().await.transpose()?;
    Ok(async_stream::stream! {
        let role = meta.chunk(
            ChunkDelta {
                role: Some("assistant"),
                content: Some(String::new()),
                ..ChunkDelta::default()
            },
            None,
        );
        yield Ok(data_event(&role));
        let mut pending = first;
        loop {
            let event = match pending.take() {
                Some(event) => event,
                None => match turn.next().await {
                    Some(Ok(event)) => event,
                    Some(Err(error)) => {
                        yield Ok(data_event(&error.body()));
                        break;
                    },
                    None => break,
                },
            };
            let done = matches!(event, TurnEvent::Finished(_));
            for sse in turn_chunk(&meta, event, include_usage) {
                yield Ok(sse);
            }
            if done {
                break;
            }
        }
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        crate::turn::{FinishReason, OutputToolCall, TurnSummary},
    };

    fn meta() -> CompletionMeta {
        CompletionMeta {
            id: "chatcmpl-1".into(),
            created: 1,
            model: "m".into(),
        }
    }

    fn summary(finish: FinishReason) -> TurnSummary {
        TurnSummary {
            usage: TurnUsage {
                input_tokens: 2,
                cached_tokens: 0,
                output_tokens: 3,
            },
            finish,
        }
    }

    #[test]
    fn completion_with_tool_calls_has_null_content() {
        let output = TurnOutput {
            text: String::new(),
            tool_calls: vec![OutputToolCall {
                id: "c".into(),
                name: "f".into(),
                arguments: "{}".into(),
            }],
            summary: summary(FinishReason::ToolCalls),
        };
        let value = serde_json::to_value(completion(&meta(), output)).unwrap();
        assert_eq!(value["object"], "chat.completion");
        assert!(value["choices"][0]["message"]["content"].is_null());
        assert_eq!(
            value["choices"][0]["message"]["tool_calls"][0]["type"],
            "function"
        );
        assert_eq!(value["choices"][0]["finish_reason"], "tool_calls");
        assert_eq!(value["usage"]["total_tokens"], 5);
    }

    #[test]
    fn plain_completion_keeps_empty_text() {
        let output = TurnOutput {
            text: String::new(),
            tool_calls: Vec::new(),
            summary: summary(FinishReason::Stop),
        };
        let value = serde_json::to_value(completion(&meta(), output)).unwrap();
        assert_eq!(value["choices"][0]["message"]["content"], "");
        assert!(value["choices"][0]["message"].get("tool_calls").is_none());
    }

    #[test]
    fn finished_chunk_ends_with_done_and_optional_usage() {
        let events = turn_chunk(
            &meta(),
            TurnEvent::Finished(summary(FinishReason::Stop)),
            true,
        );
        assert_eq!(events.len(), 3);
        let events = turn_chunk(
            &meta(),
            TurnEvent::Finished(summary(FinishReason::Stop)),
            false,
        );
        assert_eq!(events.len(), 2);
    }
}
