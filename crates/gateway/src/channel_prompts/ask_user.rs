//! Gateway side of the `ask_user` tool.
//!
//! The question shows in the web chat of the session, and also goes to the
//! chat channel the session is bound to; the first answer wins and the other
//! side is closed.

use std::{sync::Arc, time::Duration};

use {
    antre_tools::ask_user::{UserAnswer, UserAsker, UserQuestion},
    async_trait::async_trait,
    tokio::sync::oneshot,
    tracing::warn,
};

use crate::{
    state::GatewayState,
    web_questions::{self, QuestionOutcome},
};

use super::{PromptHandler, build::question_prompt};

pub(crate) struct GatewayUserAsker {
    state: Arc<GatewayState>,
    timeout: Duration,
}

impl GatewayUserAsker {
    #[cfg(test)]
    pub(crate) fn new(state: Arc<GatewayState>) -> Self {
        let timeout = antre_config::schema::AskUserConfig::default().timeout_secs;
        Self::with_timeout(state, Duration::from_secs(timeout))
    }

    /// `timeout` is how long a question waits before the agent goes on
    /// without it (`tools.ask_user.timeout_secs`).
    pub(crate) fn with_timeout(state: Arc<GatewayState>, timeout: Duration) -> Self {
        Self { state, timeout }
    }
}

enum AnsweredIn {
    Web,
    Channel,
}

async fn channel_answer(rx: Option<oneshot::Receiver<UserAnswer>>) -> UserAnswer {
    match rx {
        Some(rx) => rx.await.unwrap_or(UserAnswer::Cancelled),
        None => std::future::pending().await,
    }
}

fn outcome_of(answer: &UserAnswer) -> QuestionOutcome {
    match answer {
        UserAnswer::Cancelled => QuestionOutcome::Cancelled,
        UserAnswer::TimedOut => QuestionOutcome::TimedOut,
        UserAnswer::Chose { .. } | UserAnswer::Answered { .. } => QuestionOutcome::Answered,
    }
}

#[async_trait]
impl UserAsker for GatewayUserAsker {
    async fn ask(
        &self,
        session_key: &str,
        question: &UserQuestion,
    ) -> antre_tools::Result<UserAnswer> {
        if web_questions::is_unattended(session_key) {
            return Err(antre_tools::Error::message(
                "nobody watches this session; decide without asking",
            ));
        }
        let (web, web_rx) =
            web_questions::open_ask(&self.state, session_key, question, self.timeout).await;

        let prompt = question_prompt(question, self.timeout);
        let prompt_id = prompt.id.clone();
        let (tx, rx) = oneshot::channel();
        let handler = PromptHandler::Question {
            options: question.options.clone(),
            tx,
        };
        let in_channel = match self
            .state
            .channel_prompts
            .ask(&self.state, Some(session_key), prompt, handler)
            .await
        {
            Ok(asked) => asked,
            Err(error) => {
                warn!(%error, "failed to send question to channel; waiting in the web chat");
                false
            },
        };

        let answered = tokio::time::timeout(self.timeout, async {
            tokio::select! {
                answer = web_rx => (AnsweredIn::Web, answer.unwrap_or(UserAnswer::Cancelled)),
                answer = channel_answer(in_channel.then_some(rx)) => (AnsweredIn::Channel, answer),
            }
        })
        .await;

        let (answer, channel_notice) = match answered {
            Ok((AnsweredIn::Web, answer)) => {
                let notice = match answer {
                    UserAnswer::Cancelled => "The question was closed from the web UI.",
                    _ => "Answered in the web UI.",
                };
                web.close(outcome_of(&answer)).await;
                (answer, Some(notice))
            },
            Ok((AnsweredIn::Channel, answer)) => {
                web.close(outcome_of(&answer)).await;
                (answer, None)
            },
            Err(_) => {
                web.close(QuestionOutcome::TimedOut).await;
                (
                    UserAnswer::TimedOut,
                    Some("No answer in time; the agent goes on without it."),
                )
            },
        };
        if in_channel && let Some(notice) = channel_notice {
            self.state
                .channel_prompts
                .close_prompt(&self.state, &prompt_id, notice)
                .await;
        }
        Ok(answer)
    }
}
