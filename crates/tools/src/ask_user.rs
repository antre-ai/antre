//! `ask_user` tool: the agent asks the user a question mid-run and waits for
//! the answer, with optional choices.
//!
//! The gateway delivers the question where the session lives (a card in the
//! web chat, and the chat channel it is bound to, rendered natively when the
//! channel can) and returns the answer, a cancellation or a timeout.

use std::sync::Arc;

use {
    async_trait::async_trait,
    serde::{Deserialize, Serialize},
    serde_json::{Value, json},
};

use crate::{Result, error::Error};

/// Most choices one question may offer.
pub const MAX_OPTIONS: usize = 10;
/// Longest choice label, in characters.
pub const MAX_OPTION_CHARS: usize = 100;
/// Longest question, in characters.
pub const MAX_QUESTION_CHARS: usize = 2_000;

/// A question for the user.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct UserQuestion {
    pub question: String,
    #[serde(default)]
    pub options: Vec<String>,
    /// Whether an answer outside `options` is accepted. Defaults to true
    /// when there are no options.
    #[serde(default)]
    pub allow_free_text: Option<bool>,
}

impl UserQuestion {
    #[must_use]
    pub fn accepts_free_text(&self) -> bool {
        self.allow_free_text.unwrap_or(self.options.is_empty())
    }

    fn validate(&self) -> Result<()> {
        let question = self.question.trim();
        if question.is_empty() {
            return Err(Error::message("question must not be empty"));
        }
        if question.chars().count() > MAX_QUESTION_CHARS {
            return Err(Error::message(format!(
                "question is longer than {MAX_QUESTION_CHARS} characters"
            )));
        }
        if self.options.len() > MAX_OPTIONS {
            return Err(Error::message(format!(
                "at most {MAX_OPTIONS} options are allowed"
            )));
        }
        if let Some(option) = self
            .options
            .iter()
            .find(|option| option.trim().is_empty() || option.chars().count() > MAX_OPTION_CHARS)
        {
            return Err(Error::message(format!(
                "option '{option}' must be 1 to {MAX_OPTION_CHARS} characters"
            )));
        }
        if self.options.is_empty() && !self.accepts_free_text() {
            return Err(Error::message(
                "a question without options must allow a free-text answer",
            ));
        }
        Ok(())
    }
}

/// How the user responded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum UserAnswer {
    /// Picked one of the options (zero-based index).
    Chose { option_index: usize, answer: String },
    /// Typed an answer.
    Answered { answer: String },
    /// Dismissed the question.
    Cancelled,
    /// Did not answer in time.
    TimedOut,
}

/// Delivers a question to the user of a session; implemented by the gateway.
#[async_trait]
pub trait UserAsker: Send + Sync {
    /// Ask and wait. Errors when the session has nowhere to ask.
    async fn ask(&self, session_key: &str, question: &UserQuestion) -> Result<UserAnswer>;
}

pub struct AskUserTool {
    asker: Arc<dyn UserAsker>,
}

impl AskUserTool {
    #[must_use]
    pub fn new(asker: Arc<dyn UserAsker>) -> Self {
        Self { asker }
    }
}

#[async_trait]
impl antre_agents::tool_registry::AgentTool for AskUserTool {
    fn name(&self) -> &str {
        "ask_user"
    }

    fn description(&self) -> &str {
        "Ask the user a question and wait for the answer before continuing. Use it when \
         you are blocked on a decision only the user can make; otherwise ask in your reply. \
         Offer up to 10 short options when the answer is a choice. The question shows in \
         the web chat and in the chat channel the session is bound to (Telegram, Discord, \
         Slack, ...); scheduled (cron) sessions return an error, so decide there without \
         asking. The result is one of: chose (option_index, answer), answered (free text), \
         cancelled, timed_out."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "question": {
                    "type": "string",
                    "description": "The question, self-contained and short."
                },
                "options": {
                    "type": "array",
                    "items": { "type": "string" },
                    "maxItems": MAX_OPTIONS,
                    "description": "Choices to offer, shown as buttons where the channel supports them."
                },
                "allow_free_text": {
                    "type": "boolean",
                    "description": "Accept an answer outside the options. Defaults to true without options, false with options."
                }
            },
            "required": ["question"]
        })
    }

    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let session_key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::message("ask_user needs a session"))?
            .to_string();
        let question: UserQuestion = serde_json::from_value(params)?;
        question.validate()?;
        let answer = self.asker.ask(&session_key, &question).await?;
        Ok(serde_json::to_value(answer)?)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {antre_agents::tool_registry::AgentTool, tokio::sync::Mutex};

    use super::*;

    struct ScriptedAsker {
        answer: UserAnswer,
        seen: Mutex<Vec<(String, UserQuestion)>>,
    }

    #[async_trait]
    impl UserAsker for ScriptedAsker {
        async fn ask(&self, session_key: &str, question: &UserQuestion) -> Result<UserAnswer> {
            if session_key.starts_with("cron:") {
                return Err(Error::message("nobody watches this session"));
            }
            self.seen
                .lock()
                .await
                .push((session_key.to_string(), question.clone()));
            Ok(self.answer.clone())
        }
    }

    fn tool(answer: UserAnswer) -> (AskUserTool, Arc<ScriptedAsker>) {
        let asker = Arc::new(ScriptedAsker {
            answer,
            seen: Mutex::new(Vec::new()),
        });
        (AskUserTool::new(asker.clone()), asker)
    }

    #[tokio::test]
    async fn returns_the_chosen_option() {
        let (tool, asker) = tool(UserAnswer::Chose {
            option_index: 1,
            answer: "dev".into(),
        });
        let result = tool
            .execute(json!({
                "_session_key": "telegram:bot:42",
                "question": "Which branch?",
                "options": ["main", "dev"]
            }))
            .await
            .unwrap();
        assert_eq!(
            result,
            json!({"status": "chose", "option_index": 1, "answer": "dev"})
        );
        let seen = asker.seen.lock().await;
        assert_eq!(seen[0].0, "telegram:bot:42");
        assert!(!seen[0].1.accepts_free_text());
    }

    #[tokio::test]
    async fn serializes_other_outcomes() {
        for (answer, expected) in [
            (
                UserAnswer::Answered { answer: "x".into() },
                json!({"status": "answered", "answer": "x"}),
            ),
            (UserAnswer::Cancelled, json!({"status": "cancelled"})),
            (UserAnswer::TimedOut, json!({"status": "timed_out"})),
        ] {
            let (tool, _) = tool(answer);
            let result = tool
                .execute(json!({"_session_key": "slack:a:b", "question": "Name?"}))
                .await
                .unwrap();
            assert_eq!(result, expected);
        }
    }

    #[tokio::test]
    async fn rejects_invalid_questions_and_missing_sessions() {
        let (tool, asker) = tool(UserAnswer::Cancelled);
        let too_many: Vec<String> = (0..=MAX_OPTIONS).map(|n| n.to_string()).collect();
        for params in [
            json!({"question": "no session"}),
            json!({"_session_key": "s", "question": "  "}),
            json!({"_session_key": "s", "question": "q", "options": too_many}),
            json!({"_session_key": "s", "question": "q", "options": [""]}),
            json!({"_session_key": "s", "question": "q", "allow_free_text": false}),
        ] {
            assert!(tool.execute(params.clone()).await.is_err(), "{params}");
        }
        assert!(asker.seen.lock().await.is_empty());
        let error = tool
            .execute(json!({"_session_key": "cron:nightly", "question": "q"}))
            .await
            .unwrap_err();
        assert!(error.to_string().contains("nobody watches"));
    }

    #[test]
    fn free_text_defaults_follow_the_options() {
        let open: UserQuestion = serde_json::from_value(json!({"question": "q"})).unwrap();
        assert!(open.accepts_free_text());
        let closed: UserQuestion =
            serde_json::from_value(json!({"question": "q", "options": ["a"]})).unwrap();
        assert!(!closed.accepts_free_text());
        let mixed: UserQuestion = serde_json::from_value(
            json!({"question": "q", "options": ["a"], "allow_free_text": true}),
        )
        .unwrap();
        assert!(mixed.accepts_free_text());
    }
}
