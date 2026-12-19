//! `anthropic`, `openai` and `gemini` backends of the `web_search` tool: the
//! search runs inside a model request, through the provider's own search
//! tool (see `antre_providers::native_search`).

use std::{collections::HashMap, time::Duration};

use {
    antre_config::schema::{ProvidersConfig, WebSearchConfig},
    antre_providers::native_search::{NativeSearch, NativeSearchApi},
    secrecy::{ExposeSecret, SecretString},
    tracing::warn,
};

/// The backend and the API key known at startup: `tools.web.search.api_key`,
/// else the provider's configured key. `None` when there is no key and no
/// DuckDuckGo fallback, so the tool is not registered.
pub(super) fn backend(
    api: NativeSearchApi,
    config: &WebSearchConfig,
    providers: &ProvidersConfig,
    env_overrides: &HashMap<String, String>,
) -> Option<(NativeSearch, SecretString)> {
    let backend = NativeSearch::from_config(api, providers, &config.native, env_overrides);
    let api_key = config
        .api_key
        .clone()
        .filter(|key| !key.expose_secret().trim().is_empty())
        .or_else(|| backend.provider_api_key(providers, env_overrides))
        .unwrap_or_else(|| SecretString::from(String::new()));
    if api_key.expose_secret().is_empty() && !config.duckduckgo_fallback {
        warn!(
            provider = api.provider(),
            "web search provider selected but no API key found; web_search is disabled"
        );
        return None;
    }
    Some((backend, api_key))
}

pub(super) async fn search(
    backend: &NativeSearch,
    client: &reqwest::Client,
    api_key: &str,
    query: &str,
    count: u8,
    timeout: Duration,
) -> crate::Result<serde_json::Value> {
    let provider = backend.api().provider();
    if api_key.trim().is_empty() {
        let env = backend.api().env_keys().join(" or ");
        return Ok(serde_json::json!({
            "error": format!("{provider} API key not configured"),
            "hint": format!(
                "Add an account to {provider} in Settings › Models and providers or in antre.toml, set {env}, or set tools.web.search.api_key"
            ),
        }));
    }
    let result = backend
        .search(client, api_key, query, count, timeout)
        .await
        .map_err(|error| crate::Error::message(error.to_string()))?;
    Ok(serde_json::to_value(result)?)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::{super::WebSearchTool, *},
        antre_agents::tool_registry::AgentTool,
        antre_config::schema::{NativeSearchConfig, ProviderEntry, SearchProvider},
    };

    fn gemini_config(base_url: &str) -> WebSearchConfig {
        WebSearchConfig {
            provider: SearchProvider::Gemini,
            native: NativeSearchConfig {
                model: Some("gemini-test".into()),
                base_url: Some(base_url.into()),
            },
            cache_ttl_minutes: 0,
            ..WebSearchConfig::default()
        }
    }

    fn providers_with_key(provider: &str, key: &str) -> ProvidersConfig {
        let mut providers = ProvidersConfig::default();
        providers.providers.insert(provider.into(), ProviderEntry {
            api_key: Some(SecretString::from(key)),
            ..ProviderEntry::default()
        });
        providers
    }

    #[tokio::test]
    async fn the_tool_returns_the_answer_and_its_sources() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("POST", "/models/gemini-test:generateContent")
            .match_header("x-goog-api-key", "g-provider")
            .with_body(
                serde_json::json!({"candidates": [{
                    "content": {"parts": [{"text": "Answer."}]},
                    "groundingMetadata": {
                        "groundingChunks": [{"web": {"uri": "https://src.example", "title": "src"}}],
                        "groundingSupports": [{"segment": {"text": "Answer."}, "groundingChunkIndices": [0]}]
                    }
                }]})
                .to_string(),
            )
            .create_async()
            .await;
        let tool = WebSearchTool::from_config_with_providers(
            &gemini_config(&server.url()),
            &providers_with_key("gemini", "g-provider"),
            &HashMap::new(),
        )
        .unwrap();
        let value = tool
            .execute(serde_json::json!({"query": "q", "count": 3}))
            .await
            .unwrap();
        mock.assert_async().await;
        assert_eq!(value["provider"], "gemini");
        assert_eq!(value["model"], "gemini-test");
        assert_eq!(value["answer"], "Answer.");
        assert_eq!(value["results"][0]["url"], "https://src.example");
        assert_eq!(value["results"][0]["cited"], true);
    }

    #[tokio::test]
    async fn the_search_key_wins_over_the_provider_key() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("POST", "/models/gemini-test:generateContent")
            .match_header("x-goog-api-key", "g-search")
            .with_body(r#"{"candidates":[]}"#)
            .create_async()
            .await;
        let config = WebSearchConfig {
            api_key: Some(SecretString::from("g-search")),
            ..gemini_config(&server.url())
        };
        let tool = WebSearchTool::from_config_with_providers(
            &config,
            &providers_with_key("gemini", "g-provider"),
            &HashMap::new(),
        )
        .unwrap();
        tool.execute(serde_json::json!({"query": "q"}))
            .await
            .unwrap();
        mock.assert_async().await;
    }

    #[test]
    fn no_key_and_no_fallback_leaves_the_tool_unregistered() {
        if std::env::var_os("ANTHROPIC_API_KEY").is_some() {
            return;
        }
        let config = WebSearchConfig {
            provider: SearchProvider::Anthropic,
            ..WebSearchConfig::default()
        };
        let providers = ProvidersConfig::default();
        assert!(
            WebSearchTool::from_config_with_providers(&config, &providers, &HashMap::new())
                .is_none()
        );
        let env = HashMap::from([("ANTHROPIC_API_KEY".to_string(), "sk-ant".to_string())]);
        assert!(WebSearchTool::from_config_with_providers(&config, &providers, &env).is_some());
    }

    #[tokio::test]
    async fn a_missing_key_with_the_fallback_tool_answers_with_a_hint() {
        let backend = NativeSearch::from_config(
            NativeSearchApi::OpenAi,
            &ProvidersConfig::default(),
            &NativeSearchConfig::default(),
            &HashMap::new(),
        );
        let value = search(
            &backend,
            &reqwest::Client::new(),
            " ",
            "q",
            5,
            Duration::from_secs(1),
        )
        .await
        .unwrap();
        assert_eq!(value["error"], "openai API key not configured");
        assert!(value["hint"].as_str().unwrap().contains("OPENAI_API_KEY"));
    }
}
