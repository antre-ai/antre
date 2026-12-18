#[cfg(feature = "firecrawl")]
use antre_config::schema::FirecrawlConfig;
use {
    antre_agents::tool_registry::ToolRegistry,
    antre_config::schema::{ProvidersConfig, WebSearchConfig},
    antre_tools::{
        exec::EnvVarProvider, image_generation::GenerateImageTool, web_search::WebSearchTool,
    },
    std::{collections::HashMap, sync::Arc},
};

use crate::provider_setup::ProviderAccounts;

#[cfg(feature = "telephony")]
pub(super) async fn register_voice_call_tool(
    tool_registry: &mut ToolRegistry,
    state: &crate::state::GatewayState,
) {
    let webhook_base = state
        .config()
        .server
        .effective_external_url()
        .unwrap_or_default();
    if let Some(ref tp) = state.services.telephony_plugin {
        let voice_tool = antre_telephony::VoiceCallTool::new(webhook_base, Arc::clone(tp));
        tool_registry.register(Box::new(voice_tool));
    }
}

/// The tools that call a provider with the key of one of its accounts.
/// They keep that key, so they are made again when the accounts change.
pub(super) struct AccountTools {
    pub accounts: ProviderAccounts,
    pub web_search: WebSearchConfig,
    #[cfg(feature = "firecrawl")]
    pub firecrawl: FirecrawlConfig,
    pub env_overrides: HashMap<String, String>,
    pub env_provider: Arc<dyn EnvVarProvider>,
}

const WEB_SEARCH: &str = "web_search";
const GENERATE_IMAGE: &str = "generate_image";

impl AccountTools {
    /// Register the tools that have an account, and remove those that no
    /// longer do.
    pub(super) fn register(&self, tools: &mut ToolRegistry) {
        let providers = self.accounts.config();
        match WebSearchTool::from_config_with_providers(
            &self.web_search,
            &providers,
            &self.env_overrides,
        ) {
            Some(tool) => {
                #[cfg(feature = "firecrawl")]
                let tool = tool.with_firecrawl_config(&self.firecrawl);
                tools.register_public(Box::new(
                    tool.with_env_provider(Arc::clone(&self.env_provider)),
                ));
            },
            None => {
                tools.unregister(WEB_SEARCH);
            },
        }
        match image_generation_tool(&providers, &self.env_overrides) {
            Some(tool) => tools.register(Box::new(tool)),
            None => {
                tools.unregister(GENERATE_IMAGE);
            },
        }
    }

    /// Keep the tools of `registry` in step with the accounts.
    pub(super) fn follow_accounts(self, registry: Arc<tokio::sync::RwLock<ToolRegistry>>) {
        let mut changes = self.accounts.registry_changes();
        tokio::spawn(async move {
            // The accounts may have changed between the registration and now.
            self.register(&mut *registry.write().await);
            while changes.changed().await.is_ok() {
                self.register(&mut *registry.write().await);
            }
        });
    }
}

/// `generate_image`: Codex OAuth first (covered by the ChatGPT plan), then
/// the first of OpenAI, Gemini and xAI with an API key.
fn image_generation_tool(
    providers: &ProvidersConfig,
    env_overrides: &HashMap<String, String>,
) -> Option<GenerateImageTool> {
    #[cfg(feature = "provider-openai-codex")]
    if antre_providers::openai_codex::has_stored_tokens() {
        return Some(GenerateImageTool::new());
    }
    antre_providers::images_api::ImagesApiProvider::from_config(providers, env_overrides)
        .map(GenerateImageTool::with_api)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "tool_registration_tests.rs"]
mod tests;
