//! Messages API with the server-side `web_search` tool. Claude runs the
//! searches itself; text blocks carry `web_search_result_location`
//! citations and `web_search_tool_result` blocks list every page found.

use std::time::Duration;

use serde::Deserialize;

use super::{INSTRUCTIONS, RawAnswer, post_json, source};

const API_VERSION: &str = "2023-06-01";
const TOOL_TYPE: &str = "web_search_20250305";
const MAX_TOKENS: u32 = 2048;
/// Searches Claude may run for one request; each one is billed.
const MAX_USES: u8 = 3;

#[derive(Debug, Deserialize)]
struct Response {
    #[serde(default)]
    content: Vec<Block>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Block {
    Text {
        #[serde(default)]
        text: String,
        #[serde(default)]
        citations: Option<Vec<Citation>>,
    },
    ServerToolUse {
        #[serde(default)]
        input: serde_json::Value,
    },
    WebSearchToolResult {
        /// A list of results, or an error object when the search failed.
        #[serde(default)]
        content: serde_json::Value,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
struct Citation {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    cited_text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SearchResult {
    url: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    page_age: Option<String>,
}

pub(super) async fn search(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    model: &str,
    query: &str,
    timeout: Duration,
) -> anyhow::Result<RawAnswer> {
    let body = serde_json::json!({
        "model": model,
        "max_tokens": MAX_TOKENS,
        "system": INSTRUCTIONS,
        "messages": [{"role": "user", "content": query}],
        "tools": [{"type": TOOL_TYPE, "name": "web_search", "max_uses": MAX_USES}],
    });
    let request = client
        .post(format!("{base_url}/v1/messages"))
        .timeout(timeout)
        .header("x-api-key", api_key)
        .header("anthropic-version", API_VERSION);
    let response: Response = post_json(request, &body, "Anthropic").await?;
    Ok(parse(response))
}

fn parse(response: Response) -> RawAnswer {
    let mut answer = RawAnswer::default();
    for block in response.content {
        match block {
            Block::Text { text, citations } => {
                answer.text.push_str(&text);
                answer
                    .sources
                    .extend(
                        citations
                            .unwrap_or_default()
                            .into_iter()
                            .filter_map(|citation| {
                                let url = citation.url?;
                                Some(source(
                                    citation.title.as_deref(),
                                    &url,
                                    citation.cited_text.as_deref(),
                                    true,
                                ))
                            }),
                    );
            },
            Block::ServerToolUse { input } => {
                if let Some(query) = input.get("query").and_then(|q| q.as_str()) {
                    answer.searches.push(query.to_string());
                }
            },
            Block::WebSearchToolResult { content } => {
                let results: Vec<SearchResult> =
                    serde_json::from_value(content).unwrap_or_default();
                answer.sources.extend(results.into_iter().map(|result| {
                    let mut found = source(result.title.as_deref(), &result.url, None, false);
                    found.date = result.page_age;
                    found
                }));
            },
            Block::Other => {},
        }
    }
    answer
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn citations_and_found_pages_are_collected() {
        let response: Response = serde_json::from_value(serde_json::json!({
            "content": [
                {"type": "server_tool_use", "id": "s1", "name": "web_search",
                 "input": {"query": "rust 2026 edition"}},
                {"type": "web_search_tool_result", "tool_use_id": "s1", "content": [
                    {"type": "web_search_result", "url": "https://blog.rust-lang.org/a",
                     "title": "Rust blog", "encrypted_content": "x", "page_age": "2 days ago"},
                    {"type": "web_search_result", "url": "https://example.com", "title": ""}
                ]},
                {"type": "text", "text": "The edition ships "},
                {"type": "text", "text": "in May.", "citations": [
                    {"type": "web_search_result_location", "url": "https://blog.rust-lang.org/a",
                     "title": "Rust blog", "cited_text": "ships  in\nMay", "encrypted_index": "y"}
                ]},
                {"type": "thinking", "thinking": "ignored"}
            ]
        }))
        .unwrap();
        let answer = parse(response);
        assert_eq!(answer.text, "The edition ships in May.");
        assert_eq!(answer.searches, ["rust 2026 edition"]);
        assert_eq!(answer.sources.len(), 3);
        assert_eq!(answer.sources[0].date.as_deref(), Some("2 days ago"));
        assert_eq!(answer.sources[1].title, "https://example.com");
        let cited = &answer.sources[2];
        assert!(cited.cited);
        assert_eq!(cited.description, "ships in May");
    }

    #[test]
    fn a_failed_search_keeps_the_text() {
        let response: Response = serde_json::from_value(serde_json::json!({
            "content": [
                {"type": "web_search_tool_result", "tool_use_id": "s1",
                 "content": {"type": "web_search_tool_result_error", "error_code": "max_uses_exceeded"}},
                {"type": "text", "text": "No results."}
            ]
        }))
        .unwrap();
        let answer = parse(response);
        assert_eq!(answer.text, "No results.");
        assert!(answer.sources.is_empty());
    }
}
