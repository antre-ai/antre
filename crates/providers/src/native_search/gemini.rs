//! `generateContent` grounded with the `google_search` tool. Sources come
//! from `groundingMetadata.groundingChunks`; `groundingSupports` tie answer
//! passages to them.

use std::time::Duration;

use serde::Deserialize;

use super::{INSTRUCTIONS, RawAnswer, post_json, source};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    #[serde(default)]
    candidates: Vec<Candidate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    #[serde(default)]
    content: Option<Content>,
    #[serde(default)]
    grounding_metadata: Option<GroundingMetadata>,
}

#[derive(Debug, Deserialize)]
struct Content {
    #[serde(default)]
    parts: Vec<Part>,
}

#[derive(Debug, Deserialize)]
struct Part {
    #[serde(default)]
    text: Option<String>,
    /// Thought summaries are not part of the answer.
    #[serde(default)]
    thought: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GroundingMetadata {
    #[serde(default)]
    web_search_queries: Vec<String>,
    #[serde(default)]
    grounding_chunks: Vec<Chunk>,
    #[serde(default)]
    grounding_supports: Vec<Support>,
}

#[derive(Debug, Deserialize)]
struct Chunk {
    #[serde(default)]
    web: Option<WebChunk>,
}

#[derive(Debug, Deserialize)]
struct WebChunk {
    #[serde(default)]
    uri: Option<String>,
    #[serde(default)]
    title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Support {
    #[serde(default)]
    segment: Option<Segment>,
    #[serde(default)]
    grounding_chunk_indices: Vec<usize>,
}

#[derive(Debug, Deserialize)]
struct Segment {
    #[serde(default)]
    text: Option<String>,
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
        "systemInstruction": {"parts": [{"text": INSTRUCTIONS}]},
        "contents": [{"role": "user", "parts": [{"text": query}]}],
        "tools": [{"google_search": {}}],
    });
    let model = model.strip_prefix("models/").unwrap_or(model);
    let request = client
        .post(format!("{base_url}/models/{model}:generateContent"))
        .timeout(timeout)
        .header("x-goog-api-key", api_key);
    let response: Response = post_json(request, &body, "Gemini").await?;
    Ok(parse(response))
}

fn parse(response: Response) -> RawAnswer {
    let mut answer = RawAnswer::default();
    let Some(candidate) = response.candidates.into_iter().next() else {
        return answer;
    };
    answer.text = candidate
        .content
        .map(|content| {
            content
                .parts
                .into_iter()
                .filter(|part| !part.thought)
                .filter_map(|part| part.text)
                .collect()
        })
        .unwrap_or_default();
    let metadata = candidate.grounding_metadata.unwrap_or_default();
    answer.searches = metadata.web_search_queries;
    // First passage citing each chunk, by chunk index.
    let mut passages: Vec<Option<String>> = vec![None; metadata.grounding_chunks.len()];
    for support in metadata.grounding_supports {
        let Some(text) = support.segment.and_then(|segment| segment.text) else {
            continue;
        };
        for index in support.grounding_chunk_indices {
            if let Some(slot @ None) = passages.get_mut(index) {
                *slot = Some(text.clone());
            }
        }
    }
    answer.sources = metadata
        .grounding_chunks
        .into_iter()
        .zip(passages)
        .filter_map(|(chunk, passage)| {
            let web = chunk.web?;
            let url = web.uri?;
            let cited = passage.is_some();
            Some(source(
                web.title.as_deref(),
                &url,
                passage.as_deref(),
                cited,
            ))
        })
        .collect();
    answer
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn grounding_chunks_become_sources() {
        let response: Response = serde_json::from_value(serde_json::json!({
            "candidates": [{
                "content": {"role": "model", "parts": [
                    {"text": "Planning the search.", "thought": true},
                    {"text": "Spain won Euro 2024."}
                ]},
                "groundingMetadata": {
                    "webSearchQueries": ["euro 2024 winner"],
                    "groundingChunks": [
                        {"web": {"uri": "https://vertexaisearch.cloud.google.com/a", "title": "uefa.com"}},
                        {"web": {"uri": "https://vertexaisearch.cloud.google.com/b", "title": "bbc.co.uk"}},
                        {"retrievedContext": {"uri": "gs://bucket/doc"}}
                    ],
                    "groundingSupports": [
                        {"segment": {"startIndex": 0, "endIndex": 20, "text": "Spain won Euro 2024."},
                         "groundingChunkIndices": [0, 7]}
                    ]
                }
            }]
        }))
        .unwrap();
        let answer = parse(response);
        assert_eq!(answer.text, "Spain won Euro 2024.");
        assert_eq!(answer.searches, ["euro 2024 winner"]);
        assert_eq!(answer.sources.len(), 2);
        assert!(answer.sources[0].cited);
        assert_eq!(answer.sources[0].title, "uefa.com");
        assert_eq!(answer.sources[0].description, "Spain won Euro 2024.");
        assert!(!answer.sources[1].cited);
    }

    #[test]
    fn a_blocked_reply_has_no_text_and_no_sources() {
        let response: Response =
            serde_json::from_value(serde_json::json!({"candidates": []})).unwrap();
        let answer = parse(response);
        assert!(answer.text.is_empty());
        assert!(answer.sources.is_empty());
    }
}
