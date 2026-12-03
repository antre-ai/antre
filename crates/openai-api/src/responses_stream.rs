//! Responses API objects and streaming events built from turn events.

use serde::Serialize;

use crate::{
    error::ApiError,
    turn::{TurnEvent, TurnOutput, TurnUsage},
    wire::responses::{
        InputTokensDetails, ItemStatus, OutputContent, OutputItem, OutputTokensDetails,
        ResponseErrorBody, ResponseObject, ResponseStatus, ResponseUsage,
    },
};

/// Identity shared by every snapshot of one response.
#[derive(Debug, Clone)]
pub struct ResponseBase {
    pub id: String,
    pub created_at: i64,
    pub model: String,
}

impl ResponseBase {
    #[must_use]
    pub fn new(model: String) -> Self {
        Self {
            id: format!("resp_{}", uuid::Uuid::new_v4().simple()),
            created_at: crate::routes::now_unix(),
            model,
        }
    }

    fn object(
        &self,
        status: ResponseStatus,
        output: Vec<OutputItem>,
        usage: Option<TurnUsage>,
    ) -> ResponseObject {
        ResponseObject {
            id: self.id.clone(),
            object: "response",
            created_at: self.created_at,
            status,
            model: self.model.clone(),
            output,
            usage: usage.map(response_usage),
            parallel_tool_calls: true,
            error: None,
        }
    }
}

fn response_usage(usage: TurnUsage) -> ResponseUsage {
    ResponseUsage {
        input_tokens: usage.input_tokens,
        input_tokens_details: InputTokensDetails {
            cached_tokens: usage.cached_tokens,
        },
        output_tokens: usage.output_tokens,
        output_tokens_details: OutputTokensDetails::default(),
        total_tokens: usage.total(),
    }
}

fn item_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::new_v4().simple())
}

fn message_item(id: String, text: String, status: ItemStatus) -> OutputItem {
    let content = if status == ItemStatus::Completed {
        vec![OutputContent::OutputText {
            text,
            annotations: Vec::new(),
        }]
    } else {
        Vec::new()
    };
    OutputItem::Message {
        id,
        role: "assistant",
        status,
        content,
    }
}

/// The completed response of a non-streaming request.
#[must_use]
pub fn completed_response(base: &ResponseBase, output: TurnOutput) -> ResponseObject {
    let mut items = Vec::new();
    if !output.text.is_empty() || output.tool_calls.is_empty() {
        items.push(message_item(
            item_id("msg"),
            output.text,
            ItemStatus::Completed,
        ));
    }
    items.extend(
        output
            .tool_calls
            .into_iter()
            .map(|call| OutputItem::FunctionCall {
                id: item_id("fc"),
                call_id: call.id,
                name: call.name,
                arguments: call.arguments,
                status: ItemStatus::Completed,
            }),
    );
    base.object(ResponseStatus::Completed, items, Some(output.summary.usage))
}

/// One server-sent event of a streamed response.
#[derive(Debug, Serialize)]
#[serde(tag = "type")]
pub enum StreamEvent {
    #[serde(rename = "response.created")]
    Created {
        sequence_number: u64,
        response: ResponseObject,
    },
    #[serde(rename = "response.in_progress")]
    InProgress {
        sequence_number: u64,
        response: ResponseObject,
    },
    #[serde(rename = "response.output_item.added")]
    ItemAdded {
        sequence_number: u64,
        output_index: usize,
        item: OutputItem,
    },
    #[serde(rename = "response.output_item.done")]
    ItemDone {
        sequence_number: u64,
        output_index: usize,
        item: OutputItem,
    },
    #[serde(rename = "response.content_part.added")]
    PartAdded {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        content_index: usize,
        part: OutputContent,
    },
    #[serde(rename = "response.content_part.done")]
    PartDone {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        content_index: usize,
        part: OutputContent,
    },
    #[serde(rename = "response.output_text.delta")]
    TextDelta {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        content_index: usize,
        delta: String,
        logprobs: Vec<()>,
    },
    #[serde(rename = "response.output_text.done")]
    TextDone {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        content_index: usize,
        text: String,
        logprobs: Vec<()>,
    },
    #[serde(rename = "response.function_call_arguments.delta")]
    ArgumentsDelta {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        delta: String,
    },
    #[serde(rename = "response.function_call_arguments.done")]
    ArgumentsDone {
        sequence_number: u64,
        item_id: String,
        output_index: usize,
        name: String,
        arguments: String,
    },
    #[serde(rename = "response.completed")]
    Completed {
        sequence_number: u64,
        response: ResponseObject,
    },
    #[serde(rename = "response.failed")]
    Failed {
        sequence_number: u64,
        response: ResponseObject,
    },
    #[serde(rename = "error")]
    Error {
        sequence_number: u64,
        code: Option<String>,
        message: String,
        param: Option<String>,
    },
}

impl StreamEvent {
    /// The SSE `event:` name, equal to the JSON `type`.
    #[must_use]
    pub fn name(&self) -> &'static str {
        match self {
            Self::Created { .. } => "response.created",
            Self::InProgress { .. } => "response.in_progress",
            Self::ItemAdded { .. } => "response.output_item.added",
            Self::ItemDone { .. } => "response.output_item.done",
            Self::PartAdded { .. } => "response.content_part.added",
            Self::PartDone { .. } => "response.content_part.done",
            Self::TextDelta { .. } => "response.output_text.delta",
            Self::TextDone { .. } => "response.output_text.done",
            Self::ArgumentsDelta { .. } => "response.function_call_arguments.delta",
            Self::ArgumentsDone { .. } => "response.function_call_arguments.done",
            Self::Completed { .. } => "response.completed",
            Self::Failed { .. } => "response.failed",
            Self::Error { .. } => "error",
        }
    }
}

#[derive(Debug)]
enum OpenItem {
    Message {
        id: String,
        index: usize,
        text: String,
    },
    Call {
        id: String,
        index: usize,
        turn_index: usize,
        call_id: String,
        name: String,
        arguments: String,
    },
}

/// Turns the events of one turn into Responses API stream events.
#[derive(Debug)]
pub struct ResponsesStreamer {
    base: ResponseBase,
    seq: u64,
    done_items: Vec<OutputItem>,
    open: Option<OpenItem>,
}

impl ResponsesStreamer {
    #[must_use]
    pub fn new(base: ResponseBase) -> Self {
        Self {
            base,
            seq: 0,
            done_items: Vec::new(),
            open: None,
        }
    }

    fn next_seq(&mut self) -> u64 {
        let seq = self.seq;
        self.seq += 1;
        seq
    }

    pub fn start(&mut self) -> Vec<StreamEvent> {
        let response = self
            .base
            .object(ResponseStatus::InProgress, Vec::new(), None);
        vec![
            StreamEvent::Created {
                sequence_number: self.next_seq(),
                response: response.clone(),
            },
            StreamEvent::InProgress {
                sequence_number: self.next_seq(),
                response,
            },
        ]
    }

    pub fn push(&mut self, event: TurnEvent) -> Vec<StreamEvent> {
        match event {
            TurnEvent::Text(delta) => self.text(delta),
            TurnEvent::ToolCallStart { index, id, name } => {
                let mut events = self.close_open();
                let fc_id = item_id("fc");
                let output_index = self.done_items.len();
                let call_id = if id.is_empty() {
                    item_id("call")
                } else {
                    id
                };
                events.push(StreamEvent::ItemAdded {
                    sequence_number: self.next_seq(),
                    output_index,
                    item: OutputItem::FunctionCall {
                        id: fc_id.clone(),
                        call_id: call_id.clone(),
                        name: name.clone(),
                        arguments: String::new(),
                        status: ItemStatus::InProgress,
                    },
                });
                self.open = Some(OpenItem::Call {
                    id: fc_id,
                    index: output_index,
                    turn_index: index,
                    call_id,
                    name,
                    arguments: String::new(),
                });
                events
            },
            TurnEvent::ToolCallArguments { index, delta } => {
                let Some(OpenItem::Call {
                    id,
                    index: output_index,
                    turn_index,
                    arguments,
                    ..
                }) = self.open.as_mut()
                else {
                    return Vec::new();
                };
                if *turn_index != index {
                    return Vec::new();
                }
                arguments.push_str(&delta);
                let (item_id, output_index) = (id.clone(), *output_index);
                vec![StreamEvent::ArgumentsDelta {
                    sequence_number: self.next_seq(),
                    item_id,
                    output_index,
                    delta,
                }]
            },
            TurnEvent::Finished(summary) => {
                let mut events = self.close_open();
                if self.done_items.is_empty() {
                    events.extend(self.text(String::new()));
                    events.extend(self.close_open());
                }
                let response = self.base.object(
                    ResponseStatus::Completed,
                    self.done_items.clone(),
                    Some(summary.usage),
                );
                events.push(StreamEvent::Completed {
                    sequence_number: self.next_seq(),
                    response,
                });
                events
            },
        }
    }

    fn text(&mut self, delta: String) -> Vec<StreamEvent> {
        let mut events = Vec::new();
        if !matches!(self.open, Some(OpenItem::Message { .. })) {
            events.extend(self.close_open());
            let id = item_id("msg");
            let index = self.done_items.len();
            events.push(StreamEvent::ItemAdded {
                sequence_number: self.next_seq(),
                output_index: index,
                item: message_item(id.clone(), String::new(), ItemStatus::InProgress),
            });
            events.push(StreamEvent::PartAdded {
                sequence_number: self.next_seq(),
                item_id: id.clone(),
                output_index: index,
                content_index: 0,
                part: OutputContent::OutputText {
                    text: String::new(),
                    annotations: Vec::new(),
                },
            });
            self.open = Some(OpenItem::Message {
                id,
                index,
                text: String::new(),
            });
        }
        if delta.is_empty() {
            return events;
        }
        let Some(OpenItem::Message { id, index, text }) = self.open.as_mut() else {
            return events;
        };
        text.push_str(&delta);
        let (item_id, output_index) = (id.clone(), *index);
        events.push(StreamEvent::TextDelta {
            sequence_number: self.next_seq(),
            item_id,
            output_index,
            content_index: 0,
            delta,
            logprobs: Vec::new(),
        });
        events
    }

    fn close_open(&mut self) -> Vec<StreamEvent> {
        match self.open.take() {
            None => Vec::new(),
            Some(OpenItem::Message { id, index, text }) => {
                let part = OutputContent::OutputText {
                    text: text.clone(),
                    annotations: Vec::new(),
                };
                let item = message_item(id.clone(), text.clone(), ItemStatus::Completed);
                self.done_items.push(item.clone());
                vec![
                    StreamEvent::TextDone {
                        sequence_number: self.next_seq(),
                        item_id: id.clone(),
                        output_index: index,
                        content_index: 0,
                        text,
                        logprobs: Vec::new(),
                    },
                    StreamEvent::PartDone {
                        sequence_number: self.next_seq(),
                        item_id: id,
                        output_index: index,
                        content_index: 0,
                        part,
                    },
                    StreamEvent::ItemDone {
                        sequence_number: self.next_seq(),
                        output_index: index,
                        item,
                    },
                ]
            },
            Some(OpenItem::Call {
                id,
                index,
                call_id,
                name,
                arguments,
                ..
            }) => {
                let item = OutputItem::FunctionCall {
                    id: id.clone(),
                    call_id,
                    name: name.clone(),
                    arguments: arguments.clone(),
                    status: ItemStatus::Completed,
                };
                self.done_items.push(item.clone());
                vec![
                    StreamEvent::ArgumentsDone {
                        sequence_number: self.next_seq(),
                        item_id: id,
                        output_index: index,
                        name,
                        arguments,
                    },
                    StreamEvent::ItemDone {
                        sequence_number: self.next_seq(),
                        output_index: index,
                        item,
                    },
                ]
            },
        }
    }

    /// Events closing a stream that failed mid-way.
    pub fn fail(&mut self, error: &ApiError) -> Vec<StreamEvent> {
        let body = error.body();
        let code = body["error"]["code"]
            .as_str()
            .or_else(|| body["error"]["type"].as_str())
            .unwrap_or("api_error")
            .to_string();
        let mut response = self
            .base
            .object(ResponseStatus::Failed, self.done_items.clone(), None);
        response.error = Some(ResponseErrorBody {
            code: code.clone(),
            message: error.message.clone(),
        });
        vec![
            StreamEvent::Error {
                sequence_number: self.next_seq(),
                code: Some(code),
                message: error.message.clone(),
                param: error.param.map(str::to_string),
            },
            StreamEvent::Failed {
                sequence_number: self.next_seq(),
                response,
            },
        ]
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
#[path = "responses_stream_tests.rs"]
mod tests;
