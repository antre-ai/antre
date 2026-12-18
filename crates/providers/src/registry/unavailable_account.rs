//! The provider of a chosen account that cannot be called, or of Automatic
//! when no account can: each call fails and says why, so the failover and the error card work as for any
//! refusal, and no other account is used behind the user's back.

use std::{pin::Pin, sync::Arc};

use {
    antre_agents::{
        model::{
            AccountRef, AgentToolControls, ChatMessage, CompletionResponse, ContextLimits,
            LlmProvider, ReasoningEffort, StreamEvent, UNKNOWN_CONTEXT_WINDOW,
        },
        provider_error::{ProviderError, ProviderFailure},
    },
    antre_config::schema::AccountUnavailable,
    tokio_stream::Stream,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum WhyUnavailable {
    Account(AccountUnavailable),
    ModelNotOffered,
    /// Every account of the provider, by label.
    NoneUsable(Vec<(String, AccountUnavailable)>),
}

fn reason_of(unavailable: AccountUnavailable) -> &'static str {
    match unavailable {
        AccountUnavailable::Disabled => "is disabled",
        AccountUnavailable::Missing => {
            "has no credential: its variable is not set, or its key or login is missing"
        },
        AccountUnavailable::Locked => "cannot be read: the vault is locked, unlock it first",
        AccountUnavailable::Ignored => {
            "is ignored: Claude subscription tokens are not allowed in the configuration"
        },
    }
}

#[derive(Clone)]
pub(super) struct UnavailableAccount {
    provider: String,
    model_id: String,
    /// `None` for Automatic.
    account: Option<AccountRef>,
    why: WhyUnavailable,
    /// Automatic's provider, to describe the model.
    like: Option<Arc<dyn LlmProvider>>,
}

impl UnavailableAccount {
    pub(super) fn new(
        provider: String,
        model_id: String,
        account: Option<AccountRef>,
        why: WhyUnavailable,
        like: Option<Arc<dyn LlmProvider>>,
    ) -> Self {
        Self {
            provider,
            model_id,
            account,
            why,
            like,
        }
    }

    fn failure(&self) -> ProviderFailure {
        let provider = &self.provider;
        let label = self
            .account
            .as_ref()
            .map_or("Automatic", |account| account.label.as_str());
        let (error, message) = match &self.why {
            WhyUnavailable::Account(unavailable) => (
                ProviderError::Auth,
                format!("{provider} account \"{label}\" {}", reason_of(*unavailable)),
            ),
            WhyUnavailable::ModelNotOffered => (
                ProviderError::Other,
                format!(
                    "{provider} account \"{label}\" does not offer {}",
                    self.model_id
                ),
            ),
            WhyUnavailable::NoneUsable(accounts) => {
                let reasons: Vec<String> = accounts
                    .iter()
                    .map(|(label, unavailable)| format!("\"{label}\" {}", reason_of(*unavailable)))
                    .collect();
                (
                    ProviderError::Auth,
                    format!(
                        "no account of {provider} can be called: {}",
                        reasons.join("; ")
                    ),
                )
            },
        };
        ProviderFailure::new(error, self.name(), message).or_account(self.account.clone())
    }
}

#[async_trait::async_trait]
impl LlmProvider for UnavailableAccount {
    fn name(&self) -> &str {
        self.like
            .as_ref()
            .map_or(self.provider.as_str(), |like| like.name())
    }

    fn id(&self) -> &str {
        &self.model_id
    }

    fn account(&self) -> Option<AccountRef> {
        self.account.clone()
    }

    fn supports_tools(&self) -> bool {
        self.like.as_ref().is_none_or(|like| like.supports_tools())
    }

    fn supports_vision(&self) -> bool {
        self.like
            .as_ref()
            .is_some_and(|like| like.supports_vision())
    }

    fn tool_mode(&self) -> Option<antre_config::ToolMode> {
        self.like.as_ref().and_then(|like| like.tool_mode())
    }

    fn context_window(&self) -> u32 {
        self.like
            .as_ref()
            .map_or(UNKNOWN_CONTEXT_WINDOW, |like| like.context_window())
    }

    fn context_limits(&self) -> ContextLimits {
        self.like
            .as_ref()
            .map(|like| like.context_limits())
            .unwrap_or_default()
    }

    fn with_reasoning_effort(
        self: Arc<Self>,
        _effort: ReasoningEffort,
    ) -> Option<Arc<dyn LlmProvider>> {
        Some(self)
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[serde_json::Value],
    ) -> anyhow::Result<CompletionResponse> {
        Err(anyhow::Error::new(self.failure()))
    }

    async fn complete_with_options(
        &self,
        messages: &[ChatMessage],
        tools: &[serde_json::Value],
        _options: &AgentToolControls,
    ) -> anyhow::Result<CompletionResponse> {
        self.complete(messages, tools).await
    }

    async fn probe(&self) -> anyhow::Result<()> {
        Err(anyhow::Error::new(self.failure()))
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        Box::pin(tokio_stream::once(StreamEvent::Failure(self.failure())))
    }

    fn stream_with_tools_and_options(
        &self,
        messages: Vec<ChatMessage>,
        _tools: Vec<serde_json::Value>,
        _options: AgentToolControls,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        self.stream(messages)
    }
}
