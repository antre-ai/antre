//! Wire shapes of the questions shown in the web chat.

use {
    antre_mcp::ElicitationSchema,
    serde::{Deserialize, Serialize},
    serde_json::{Map, Value},
};

/// A question waiting for an answer in the web chat, as sent to clients.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebQuestion {
    pub id: String,
    /// `None` for an MCP elicitation outside any session: every client shows it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_key: Option<String>,
    /// Unix epoch ms when the asker stops waiting.
    pub expires_at_ms: u64,
    #[serde(flatten)]
    pub body: QuestionBody,
}

/// What the question asks.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum QuestionBody {
    /// The agent's `ask_user` tool.
    Ask {
        question: String,
        options: Vec<String>,
        allow_free_text: bool,
    },
    /// An MCP server's `elicitation/create` form.
    Elicitation {
        server: String,
        message: String,
        schema: ElicitationSchema,
    },
}

/// An answer from the web card.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum QuestionReply {
    /// One of an `ask_user` question's options (zero-based).
    Choice { index: usize },
    /// A typed answer to an `ask_user` question that takes free text.
    Text { text: String },
    /// The filled form of an elicitation.
    Form { content: Map<String, Value> },
    /// Refuse an elicitation.
    Decline,
    /// Dismiss the question.
    Cancel,
}

/// Params of `questions.answer`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerParams {
    pub id: String,
    #[serde(default)]
    pub session_key: Option<String>,
    pub reply: QuestionReply,
}

/// Params of `questions.list`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListParams {
    #[serde(default)]
    pub session_key: Option<String>,
}

/// How a question ended, in `questions.resolved`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum QuestionOutcome {
    Answered,
    Declined,
    Cancelled,
    TimedOut,
}

/// Payload of `questions.resolved`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionResolved {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_key: Option<String>,
    pub outcome: QuestionOutcome,
}
