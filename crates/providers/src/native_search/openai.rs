//! Responses API with the built-in `web_search` tool. Output text carries
//! `url_citation` annotations; `web_search_call` items carry the queries
//! and, with the `include` below, every source consulted.

use std::time::Duration;

use serde::Deserialize;

use super::{INSTRUCTIONS, RawAnswer, post_json, source};

#[derive(Debug, Deserialize)]
struct Response {
    #[serde(default)]
    output: Vec<Item>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Item {
    Message {
        #[serde(default)]
        content: Vec<Content>,
    },
    WebSearchCall {
        #[serde(default)]
        action: Option<Action>,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Content {
    OutputText {
        #[serde(default)]
        text: String,
        #[serde(default)]
        annotations: Vec<Annotation>,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Annotation {
    UrlCitation {
        url: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        start_index: Option<usize>,
        #[serde(default)]
        end_index: Option<usize>,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Default, Deserialize)]
struct Action {
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    sources: Vec<ActionSource>,
}

#[derive(Debug, Deserialize)]
struct ActionSource {
    #[serde(default)]
    url: Option<String>,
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
        "instructions": INSTRUCTIONS,
        "input": query,
        "tools": [{"type": "web_search"}],
        "include": ["web_search_call.action.sources"],
        "store": false,
    });
    let request = client
        .post(format!("{base_url}/responses"))
        .timeout(timeout)
        .bearer_auth(api_key);
    let response: Response = post_json(request, &body, "OpenAI").await?;
    Ok(parse(response))
}

fn parse(response: Response) -> RawAnswer {
    let mut answer = RawAnswer::default();
    for item in response.output {
        match item {
            Item::Message { content } => {
                for part in content {
                    let Content::OutputText { text, annotations } = part else {
                        continue;
                    };
                    answer
                        .sources
                        .extend(annotations.into_iter().filter_map(|annotation| {
                            let Annotation::UrlCitation {
                                url,
                                title,
                                start_index,
                                end_index,
                            } = annotation
                            else {
                                return None;
                            };
                            let cited = start_index
                                .zip(end_index)
                                .and_then(|(start, end)| char_slice(&text, start, end));
                            Some(source(title.as_deref(), &url, cited, true))
                        }));
                    answer.text.push_str(&text);
                }
            },
            Item::WebSearchCall { action } => {
                let action = action.unwrap_or_default();
                answer.searches.extend(action.query);
                answer.sources.extend(
                    action
                        .sources
                        .into_iter()
                        .filter_map(|found| found.url)
                        .map(|url| source(None, &url, None, false)),
                );
            },
            Item::Other => {},
        }
    }
    answer
}

/// Annotation indices count characters, not bytes.
fn char_slice(text: &str, start: usize, end: usize) -> Option<&str> {
    let byte = |index: usize| {
        text.char_indices()
            .map(|(offset, _)| offset)
            .chain(std::iter::once(text.len()))
            .nth(index)
    };
    let (start, end) = (byte(start)?, byte(end)?);
    (start < end).then(|| &text[start..end])
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn annotations_and_search_calls_are_collected() {
        let response: Response = serde_json::from_value(serde_json::json!({
            "output": [
                {"type": "reasoning", "id": "r1", "summary": []},
                {"type": "web_search_call", "id": "ws1", "status": "completed",
                 "action": {"type": "search", "query": "café prices 2026",
                            "sources": [{"type": "url", "url": "https://example.org/found"}]}},
                {"type": "message", "role": "assistant", "content": [
                    {"type": "output_text", "text": "Café prices rose 4%.", "annotations": [
                        {"type": "url_citation", "start_index": 0, "end_index": 19,
                         "url": "https://news.example/cafe", "title": "Café report"},
                        {"type": "file_citation", "file_id": "f"}
                    ]}
                ]}
            ]
        }))
        .unwrap();
        let answer = parse(response);
        assert_eq!(answer.text, "Café prices rose 4%.");
        assert_eq!(answer.searches, ["café prices 2026"]);
        assert_eq!(answer.sources.len(), 2);
        assert!(!answer.sources[0].cited);
        let cited = &answer.sources[1];
        assert!(cited.cited);
        assert_eq!(cited.title, "Café report");
        assert_eq!(cited.description, "Café prices rose 4%");
    }

    #[test]
    fn out_of_range_indices_drop_only_the_passage() {
        assert_eq!(char_slice("abc", 1, 3), Some("bc"));
        assert_eq!(char_slice("abc", 2, 9), None);
        assert_eq!(char_slice("abc", 2, 2), None);
    }
}
