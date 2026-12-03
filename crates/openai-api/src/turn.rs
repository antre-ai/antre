//! Request-format-neutral model of one completion: the prompt sent to Antre
//! and the events coming back, shared by the Chat Completions and Responses
//! endpoints.

use std::pin::Pin;

use {
    antre_agents::model::{ChatMessage, ToolChoice},
    futures::{Stream, StreamExt},
};

use crate::error::ApiError;

/// What the client asked for, converted to Antre types.
#[derive(Debug, Default)]
pub struct Prompt {
    pub messages: Vec<ChatMessage>,
    /// Client tools in Antre's schema shape: `{name, description, parameters}`.
    pub tools: Vec<serde_json::Value>,
    pub tool_choice: Option<ToolChoice>,
}

/// One event of a running turn.
#[derive(Debug, Clone, PartialEq)]
pub enum TurnEvent {
    Text(String),
    ToolCallStart {
        index: usize,
        id: String,
        name: String,
    },
    ToolCallArguments {
        index: usize,
        delta: String,
    },
    Finished(TurnSummary),
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TurnUsage {
    /// Prompt tokens, cache reads and writes included (OpenAI semantics).
    pub input_tokens: u64,
    pub cached_tokens: u64,
    pub output_tokens: u64,
}

impl TurnUsage {
    #[must_use]
    pub fn total(&self) -> u64 {
        self.input_tokens.saturating_add(self.output_tokens)
    }
}

impl From<&antre_agents::model::Usage> for TurnUsage {
    fn from(usage: &antre_agents::model::Usage) -> Self {
        let cached =
            u64::from(usage.cache_read_tokens).saturating_add(u64::from(usage.cache_write_tokens));
        Self {
            input_tokens: u64::from(usage.input_tokens).saturating_add(cached),
            cached_tokens: u64::from(usage.cache_read_tokens),
            output_tokens: u64::from(usage.output_tokens),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinishReason {
    Stop,
    ToolCalls,
}

impl FinishReason {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stop => "stop",
            Self::ToolCalls => "tool_calls",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TurnSummary {
    pub usage: TurnUsage,
    pub finish: FinishReason,
}

pub type TurnStream = Pin<Box<dyn Stream<Item = Result<TurnEvent, ApiError>> + Send>>;

/// A tool call the model asked the client to run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OutputToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

/// A finished turn, for non-streaming responses.
#[derive(Debug, Clone, PartialEq)]
pub struct TurnOutput {
    pub text: String,
    pub tool_calls: Vec<OutputToolCall>,
    pub summary: TurnSummary,
}

/// Accumulates turn events, for non-streaming responses and usage records.
#[derive(Debug, Default)]
pub struct TurnAccumulator {
    text: String,
    tool_calls: Vec<OutputToolCall>,
    summary: Option<TurnSummary>,
}

impl TurnAccumulator {
    pub fn push(&mut self, event: &TurnEvent) {
        match event {
            TurnEvent::Text(delta) => self.text.push_str(delta),
            TurnEvent::ToolCallStart { index, id, name } => {
                let call = self.call_mut(*index);
                call.id.clone_from(id);
                call.name.clone_from(name);
            },
            TurnEvent::ToolCallArguments { index, delta } => {
                self.call_mut(*index).arguments.push_str(delta);
            },
            TurnEvent::Finished(summary) => self.summary = Some(*summary),
        }
    }

    fn call_mut(&mut self, index: usize) -> &mut OutputToolCall {
        if self.tool_calls.len() <= index {
            self.tool_calls
                .resize_with(index + 1, OutputToolCall::default);
        }
        &mut self.tool_calls[index]
    }

    #[must_use]
    pub fn usage(&self) -> TurnUsage {
        self.summary.map(|s| s.usage).unwrap_or_default()
    }

    /// The finished turn, or an error when the stream ended without a
    /// terminal event.
    pub fn finish(self) -> Result<TurnOutput, ApiError> {
        let summary = self
            .summary
            .ok_or_else(|| ApiError::upstream("the model stream ended without finishing"))?;
        Ok(TurnOutput {
            text: self.text,
            tool_calls: self
                .tool_calls
                .into_iter()
                .filter(|call| !call.name.is_empty())
                .collect(),
            summary,
        })
    }
}

/// Drain a turn stream into its final output.
pub async fn collect(mut stream: TurnStream) -> Result<TurnOutput, ApiError> {
    let mut acc = TurnAccumulator::default();
    while let Some(event) = stream.next().await {
        acc.push(&event?);
    }
    acc.finish()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn finished(finish: FinishReason) -> TurnEvent {
        TurnEvent::Finished(TurnSummary {
            usage: TurnUsage {
                input_tokens: 3,
                cached_tokens: 0,
                output_tokens: 2,
            },
            finish,
        })
    }

    #[tokio::test]
    async fn collects_text_and_tool_calls() {
        let events = vec![
            Ok(TurnEvent::Text("Hel".into())),
            Ok(TurnEvent::Text("lo".into())),
            Ok(TurnEvent::ToolCallStart {
                index: 0,
                id: "call_1".into(),
                name: "lookup".into(),
            }),
            Ok(TurnEvent::ToolCallArguments {
                index: 0,
                delta: "{\"q\":".into(),
            }),
            Ok(TurnEvent::ToolCallArguments {
                index: 0,
                delta: "1}".into(),
            }),
            Ok(finished(FinishReason::ToolCalls)),
        ];
        let output = collect(Box::pin(futures::stream::iter(events)))
            .await
            .unwrap();
        assert_eq!(output.text, "Hello");
        assert_eq!(output.tool_calls, vec![OutputToolCall {
            id: "call_1".into(),
            name: "lookup".into(),
            arguments: "{\"q\":1}".into(),
        }]);
        assert_eq!(output.summary.usage.total(), 5);
    }

    #[tokio::test]
    async fn missing_finish_is_an_error() {
        let events = vec![Ok(TurnEvent::Text("partial".into()))];
        assert!(
            collect(Box::pin(futures::stream::iter(events)))
                .await
                .is_err()
        );
    }

    #[test]
    fn usage_counts_cache_as_input() {
        let usage = antre_agents::model::Usage {
            input_tokens: 10,
            output_tokens: 4,
            cache_read_tokens: 5,
            cache_write_tokens: 1,
        };
        let turn = TurnUsage::from(&usage);
        assert_eq!(turn.input_tokens, 16);
        assert_eq!(turn.cached_tokens, 5);
        assert_eq!(turn.total(), 20);
    }
}
