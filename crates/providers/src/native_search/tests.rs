#![allow(clippy::unwrap_used, clippy::expect_used)]

use {super::*, antre_config::schema::ProviderEntry, mockito::Matcher, secrecy::ExposeSecret as _};

fn native(model: Option<&str>, base_url: &str) -> NativeSearchConfig {
    NativeSearchConfig {
        model: model.map(str::to_string),
        base_url: Some(base_url.to_string()),
    }
}

fn backend(api: NativeSearchApi, model: Option<&str>, base_url: &str) -> NativeSearch {
    NativeSearch::from_config(
        api,
        &ProvidersConfig::default(),
        &native(model, base_url),
        &HashMap::new(),
    )
}

async fn run(search: &NativeSearch, key: &str, count: u8) -> anyhow::Result<NativeSearchResult> {
    search
        .search(
            &reqwest::Client::new(),
            key,
            "who won?",
            count,
            Duration::from_secs(5),
        )
        .await
}

#[tokio::test]
async fn anthropic_sends_the_web_search_tool_and_returns_citations() {
    let mut server = mockito::Server::new_async().await;
    let mock = server
        .mock("POST", "/v1/messages")
        .match_header("x-api-key", "sk-ant-test")
        .match_header("anthropic-version", "2023-06-01")
        .match_body(Matcher::PartialJson(serde_json::json!({
            "model": "claude-test",
            "messages": [{"role": "user", "content": "who won?"}],
            "tools": [{"type": "web_search_20250305", "name": "web_search", "max_uses": 3}],
        })))
        .with_body(
            serde_json::json!({"content": [
                {"type": "server_tool_use", "id": "s", "name": "web_search", "input": {"query": "winner"}},
                {"type": "web_search_tool_result", "tool_use_id": "s", "content": [
                    {"type": "web_search_result", "url": "https://a.example", "title": "A"},
                    {"type": "web_search_result", "url": "https://b.example", "title": "B"}
                ]},
                {"type": "text", "text": "Team B won.", "citations": [
                    {"type": "web_search_result_location", "url": "https://b.example",
                     "title": "B", "cited_text": "B won"}
                ]}
            ]})
            .to_string(),
        )
        .create_async()
        .await;
    // A trailing `/v1` in the configured URL is not doubled.
    let search = backend(
        NativeSearchApi::Anthropic,
        Some("claude-test"),
        &format!("{}/v1/", server.url()),
    );
    let result = run(&search, "sk-ant-test", 5).await.unwrap();
    mock.assert_async().await;
    assert_eq!(result.provider, "anthropic");
    assert_eq!(result.model, "claude-test");
    assert_eq!(result.answer, "Team B won.");
    assert_eq!(result.searches, ["winner"]);
    let urls: Vec<&str> = result.results.iter().map(|s| s.url.as_str()).collect();
    assert_eq!(urls, ["https://b.example", "https://a.example"]);
    assert!(result.results[0].cited);
    assert_eq!(result.results[0].description, "B won");
}

#[tokio::test]
async fn openai_uses_the_responses_api() {
    let mut server = mockito::Server::new_async().await;
    let mock = server
        .mock("POST", "/responses")
        .match_header("authorization", "Bearer sk-test")
        .match_body(Matcher::PartialJson(serde_json::json!({
            "model": "gpt-test",
            "input": "who won?",
            "tools": [{"type": "web_search"}],
            "include": ["web_search_call.action.sources"],
            "store": false,
        })))
        .with_body(
            serde_json::json!({"output": [
                {"type": "web_search_call", "status": "completed",
                 "action": {"type": "search", "query": "winner"}},
                {"type": "message", "content": [{"type": "output_text", "text": "B won.",
                    "annotations": [{"type": "url_citation", "url": "https://b.example",
                                     "title": "B", "start_index": 0, "end_index": 5}]}]}
            ]})
            .to_string(),
        )
        .create_async()
        .await;
    let search = backend(NativeSearchApi::OpenAi, Some("gpt-test"), &server.url());
    let result = run(&search, "sk-test", 5).await.unwrap();
    mock.assert_async().await;
    assert_eq!(result.answer, "B won.");
    assert_eq!(result.results.len(), 1);
    assert_eq!(result.results[0].description, "B won");
}

#[tokio::test]
async fn gemini_grounds_with_google_search() {
    let mut server = mockito::Server::new_async().await;
    let mock = server
        .mock("POST", "/models/gemini-test:generateContent")
        .match_header("x-goog-api-key", "g-test")
        .match_body(Matcher::PartialJson(serde_json::json!({
            "contents": [{"role": "user", "parts": [{"text": "who won?"}]}],
            "tools": [{"google_search": {}}],
        })))
        .with_body(
            serde_json::json!({"candidates": [{
                "content": {"parts": [{"text": "B won."}]},
                "groundingMetadata": {
                    "webSearchQueries": ["winner"],
                    "groundingChunks": [{"web": {"uri": "https://b.example", "title": "b.example"}}],
                    "groundingSupports": [{"segment": {"text": "B won."}, "groundingChunkIndices": [0]}]
                }
            }]})
            .to_string(),
        )
        .create_async()
        .await;
    // `[providers.gemini].base_url` points at the OpenAI layer.
    let search = backend(
        NativeSearchApi::Gemini,
        Some("models/gemini-test"),
        &format!("{}/openai", server.url()),
    );
    let result = run(&search, "g-test", 5).await.unwrap();
    mock.assert_async().await;
    assert_eq!(result.answer, "B won.");
    assert_eq!(result.searches, ["winner"]);
    assert_eq!(result.results[0].url, "https://b.example");
}

#[tokio::test]
async fn http_errors_surface_the_status_and_body() {
    let mut server = mockito::Server::new_async().await;
    let _mock = server
        .mock("POST", "/responses")
        .with_status(400)
        .with_body(r#"{"error":{"message":"web_search is not supported by this model"}}"#)
        .create_async()
        .await;
    let search = backend(NativeSearchApi::OpenAi, Some("gpt-old"), &server.url());
    let error = run(&search, "sk", 5).await.unwrap_err().to_string();
    assert!(error.contains("HTTP 400"), "{error}");
    assert!(error.contains("not supported"), "{error}");
}

#[tokio::test]
async fn oversized_replies_are_refused() {
    let mut server = mockito::Server::new_async().await;
    let _mock = server
        .mock("POST", "/responses")
        .with_body(vec![b' '; MAX_RESPONSE_BYTES + 1])
        .create_async()
        .await;
    let search = backend(NativeSearchApi::OpenAi, Some("gpt"), &server.url());
    let error = run(&search, "sk", 5).await.unwrap_err().to_string();
    assert!(error.contains("size limit"), "{error}");
}

#[test]
fn the_model_comes_from_the_catalog_flag_when_unset() {
    for api in [
        NativeSearchApi::Anthropic,
        NativeSearchApi::OpenAi,
        NativeSearchApi::Gemini,
    ] {
        let search = backend(api, None, "http://127.0.0.1:9");
        let model = search.model().unwrap();
        let resolved = antre_model_catalog::global::read(|catalog| {
            catalog.resolve(api.provider(), &model, None)
        });
        assert_eq!(
            resolved.spec.web_search,
            Some(true),
            "{api:?} picked {model}"
        );
    }
    let pinned = backend(NativeSearchApi::Anthropic, Some("claude-x"), "http://x");
    assert_eq!(pinned.model().as_deref(), Some("claude-x"));
}

#[test]
fn base_url_comes_from_the_search_config_then_the_provider_then_the_default() {
    let mut providers = ProvidersConfig::default();
    providers.providers.insert("openai".into(), ProviderEntry {
        base_url: Some("https://proxy.example/v1/".into()),
        ..ProviderEntry::default()
    });
    let none = NativeSearchConfig::default();
    let env = HashMap::new();
    let from_provider = NativeSearch::from_config(NativeSearchApi::OpenAi, &providers, &none, &env);
    assert_eq!(from_provider.base_url(), "https://proxy.example/v1");
    let pinned = NativeSearch::from_config(
        NativeSearchApi::OpenAi,
        &providers,
        &native(None, "https://search.example/v1"),
        &env,
    );
    assert_eq!(pinned.base_url(), "https://search.example/v1");
    if std::env::var_os("GEMINI_BASE_URL").is_none() {
        let default = NativeSearch::from_config(NativeSearchApi::Gemini, &providers, &none, &env);
        assert_eq!(
            default.base_url(),
            "https://generativelanguage.googleapis.com/v1beta"
        );
    }
}

#[test]
fn provider_keys_are_reused() {
    let mut providers = ProvidersConfig::default();
    providers
        .providers
        .insert("anthropic".into(), ProviderEntry {
            api_key: Some(SecretString::from("sk-ant")),
            ..ProviderEntry::default()
        });
    let none = NativeSearchConfig::default();
    let env = HashMap::from([("GOOGLE_API_KEY".to_string(), "g".to_string())]);
    let anthropic = NativeSearch::from_config(NativeSearchApi::Anthropic, &providers, &none, &env);
    assert_eq!(
        anthropic
            .provider_api_key(&providers, &env)
            .unwrap()
            .expose_secret(),
        "sk-ant"
    );
    if std::env::var_os("GEMINI_API_KEY").is_none() {
        let gemini = NativeSearch::from_config(NativeSearchApi::Gemini, &providers, &none, &env);
        assert_eq!(
            gemini
                .provider_api_key(&providers, &env)
                .unwrap()
                .expose_secret(),
            "g"
        );
    }
}

#[test]
fn sources_are_deduplicated_cited_first_and_capped() {
    let found = |url: &str| source(Some("t"), url, None, false);
    let cited = |url: &str| source(Some("t"), url, Some("passage"), true);
    let ranked = rank_sources(
        vec![
            found("https://1"),
            found("https://2"),
            cited("https://2"),
            found("https://3"),
            cited("https://4"),
            found(" "),
        ],
        3,
    );
    let urls: Vec<&str> = ranked.iter().map(|s| s.url.as_str()).collect();
    assert_eq!(urls, ["https://2", "https://4", "https://1"]);
    assert_eq!(ranked[0].description, "passage");
    // Cited pages survive a limit smaller than their number.
    assert_eq!(
        rank_sources(vec![cited("https://a"), cited("https://b")], 1).len(),
        2
    );
}

#[test]
fn long_passages_are_shortened() {
    let text = "word ".repeat(200);
    let short = compact(&text);
    assert_eq!(short.chars().count(), MAX_DESCRIPTION_CHARS + 1);
    assert!(short.ends_with('…'));
}

#[test]
fn only_model_providers_map_to_a_native_api() {
    assert_eq!(
        NativeSearchApi::try_from(&SearchProvider::Gemini),
        Ok(NativeSearchApi::Gemini)
    );
    assert!(NativeSearchApi::try_from(&SearchProvider::Brave).is_err());
}

#[tokio::test]
async fn an_echoed_key_is_hidden() {
    let key = "Opaque-search-credential";
    let mut server = mockito::Server::new_async().await;
    let _error = server
        .mock("POST", Matcher::Any)
        .with_status(401)
        .with_body(format!("no access for {key}"))
        .create_async()
        .await;
    for api in [
        NativeSearchApi::Anthropic,
        NativeSearchApi::OpenAi,
        NativeSearchApi::Gemini,
    ] {
        let search = backend(api, Some("model-test"), &server.url());
        let error = run(&search, key, 3).await.unwrap_err();
        assert!(
            error.to_string().contains("no access for [REDACTED]"),
            "{error}"
        );
    }
}
