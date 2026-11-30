//! Gateway side of the `ask_user` tool.

use std::{sync::Arc, time::Duration};

use {
    antre_tools::ask_user::{UserAnswer, UserAsker, UserQuestion},
    async_trait::async_trait,
    tokio::sync::oneshot,
};

use crate::state::GatewayState;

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

#[async_trait]
impl UserAsker for GatewayUserAsker {
    async fn ask(
        &self,
        session_key: &str,
        question: &UserQuestion,
    ) -> antre_tools::Result<UserAnswer> {
        let prompt = question_prompt(question, self.timeout);
        let prompt_id = prompt.id.clone();
        let (tx, rx) = oneshot::channel();
        let handler = PromptHandler::Question {
            options: question.options.clone(),
            tx,
        };
        let asked = self
            .state
            .channel_prompts
            .ask(&self.state, Some(session_key), prompt, handler)
            .await
            .map_err(|error| antre_tools::Error::message(format!("send question: {error}")))?;
        if !asked {
            return Err(antre_tools::Error::message(
                "this session is not bound to a chat channel; ask the question in your reply instead",
            ));
        }
        match tokio::time::timeout(self.timeout, rx).await {
            Ok(Ok(answer)) => Ok(answer),
            Ok(Err(_)) => Ok(UserAnswer::Cancelled),
            Err(_) => {
                self.state
                    .channel_prompts
                    .close_prompt(
                        &self.state,
                        &prompt_id,
                        "No answer in time; the agent goes on without it.",
                    )
                    .await;
                Ok(UserAnswer::TimedOut)
            },
        }
    }
}
