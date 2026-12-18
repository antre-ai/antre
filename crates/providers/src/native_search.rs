//! Web search run by an LLM provider's own search tool: Anthropic's
//! server-side web search, the OpenAI Responses `web_search` tool and Gemini
//! grounding with Google Search. Backs `tools.web.search.provider =
//! "anthropic" | "openai" | "gemini"`.

use std::{collections::HashMap, time::Duration};

use {
    antre_config::schema::{NativeSearchConfig, ProvidersConfig, SearchProvider},
    secrecy::SecretString,
    serde::Serialize,
};

use crate::{
    config_helpers::{env_value, resolve_api_key},
    registry::lead_config,
};

mod anthropic;
mod gemini;
mod openai;

const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const MAX_ERROR_SNIPPET_CHARS: usize = 500;
const MAX_DESCRIPTION_CHARS: usize = 300;

/// Shared by the three APIs so answers look alike whichever runs the search.
const INSTRUCTIONS: &str = "Search the web for the request below and answer it \
     concisely with the facts you found. Prefer recent, authoritative sources. \
     Say so when the sources disagree or when nothing relevant was found.";

/// Which provider API runs the search.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeSearchApi {
    Anthropic,
    OpenAi,
    Gemini,
}

impl NativeSearchApi {
    /// Provider id in `[providers.<id>]` and in the model catalog.
    #[must_use]
    pub const fn provider(self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::OpenAi => "openai",
            Self::Gemini => "gemini",
        }
    }

    /// Environment variables holding an API key, in lookup order.
    #[must_use]
    pub const fn env_keys(self) -> &'static [&'static str] {
        match self {
            Self::Anthropic => &["ANTHROPIC_API_KEY"],
            Self::OpenAi => &["OPENAI_API_KEY"],
            Self::Gemini => &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        }
    }

    const fn env_base_url_key(self) -> &'static str {
        match self {
            Self::Anthropic => "ANTHROPIC_BASE_URL",
            Self::OpenAi => "OPENAI_BASE_URL",
            Self::Gemini => "GEMINI_BASE_URL",
        }
    }

    const fn default_base_url(self) -> &'static str {
        match self {
            Self::Anthropic => "https://api.anthropic.com",
            Self::OpenAi => "https://api.openai.com/v1",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta",
        }
    }
}

impl TryFrom<&SearchProvider> for NativeSearchApi {
    type Error = ();

    fn try_from(provider: &SearchProvider) -> Result<Self, Self::Error> {
        match provider {
            SearchProvider::Anthropic => Ok(Self::Anthropic),
            SearchProvider::Openai => Ok(Self::OpenAi),
            SearchProvider::Gemini => Ok(Self::Gemini),
            SearchProvider::Brave
            | SearchProvider::Perplexity
            | SearchProvider::Firecrawl
            | SearchProvider::Keenable
            | SearchProvider::Ollama => Err(()),
        }
    }
}

/// One page the answer is based on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SearchSource {
    pub title: String,
    pub url: String,
    /// Passage the answer cites, or the result snippet.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// Page age or publication date when the provider reports one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// Whether the answer cites this page (as opposed to only finding it).
    pub cited: bool,
}

/// The `web_search` tool result for a provider-run search. `results` keeps
/// the shape of the other backends so the chat renders the source list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NativeSearchResult {
    pub provider: &'static str,
    pub model: String,
    pub query: String,
    pub answer: String,
    pub results: Vec<SearchSource>,
    /// Queries the model actually sent to the search engine.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub searches: Vec<String>,
}

/// A configured provider-run search backend.
#[derive(Debug, Clone)]
pub struct NativeSearch {
    api: NativeSearchApi,
    base_url: String,
    model: Option<String>,
}

impl NativeSearch {
    /// Base URL from `tools.web.search.native.base_url`, then
    /// `[providers.<id>].base_url`, then the provider's `*_BASE_URL` variable.
    #[must_use]
    pub fn from_config(
        api: NativeSearchApi,
        providers: &ProvidersConfig,
        native: &NativeSearchConfig,
        env_overrides: &HashMap<String, String>,
    ) -> Self {
        let providers = &lead_config(providers);
        let configured = native
            .base_url
            .clone()
            .or_else(|| {
                providers
                    .get(api.provider())
                    .and_then(|entry| entry.base_url.clone())
            })
            .or_else(|| env_value(env_overrides, api.env_base_url_key()))
            .filter(|url| !url.trim().is_empty());
        let base_url = match configured {
            Some(url) => normalize_base_url(api, &url),
            None => api.default_base_url().to_string(),
        };
        Self {
            api,
            base_url,
            model: native
                .model
                .clone()
                .filter(|model| !model.trim().is_empty()),
        }
    }

    #[must_use]
    pub fn api(&self) -> NativeSearchApi {
        self.api
    }

    #[must_use]
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// API key of the account Automatic starts with, or from
    /// `[providers.<id>]` or the provider's environment variables without
    /// resolved accounts, for when `tools.web.search.api_key` is unset.
    #[must_use]
    pub fn provider_api_key(
        &self,
        providers: &ProvidersConfig,
        env_overrides: &HashMap<String, String>,
    ) -> Option<SecretString> {
        let [first, rest @ ..] = self.api.env_keys() else {
            return None;
        };
        if providers.accounts_resolved {
            return resolve_api_key(
                &lead_config(providers),
                self.api.provider(),
                first,
                env_overrides,
            );
        }
        resolve_api_key(providers, self.api.provider(), first, env_overrides).or_else(|| {
            rest.iter()
                .find_map(|key| env_value(env_overrides, key))
                .map(SecretString::from)
        })
    }

    /// The configured model, else the catalog's pick among models flagged
    /// with `web_search`. Resolved per search so catalog refreshes apply.
    #[must_use]
    pub fn model(&self) -> Option<String> {
        self.model.clone().or_else(|| {
            antre_model_catalog::global::pick_web_search_chat(self.api.provider())
                .map(|model| model.id().to_string())
        })
    }

    #[tracing::instrument(skip(self, client, api_key), fields(provider = self.api.provider()))]
    pub async fn search(
        &self,
        client: &reqwest::Client,
        api_key: &str,
        query: &str,
        count: u8,
        timeout: Duration,
    ) -> anyhow::Result<NativeSearchResult> {
        crate::redact::remember_key(api_key);
        let Some(model) = self.model() else {
            anyhow::bail!(
                "no {} model with web search in the model catalog; set tools.web.search.native.model",
                self.api.provider()
            );
        };
        #[cfg(feature = "metrics")]
        let started = std::time::Instant::now();
        let result = match self.api {
            NativeSearchApi::Anthropic => {
                anthropic::search(client, &self.base_url, api_key, &model, query, timeout).await
            },
            NativeSearchApi::OpenAi => {
                openai::search(client, &self.base_url, api_key, &model, query, timeout).await
            },
            NativeSearchApi::Gemini => {
                gemini::search(client, &self.base_url, api_key, &model, query, timeout).await
            },
        };
        #[cfg(feature = "metrics")]
        record_metrics(self.api, result.is_ok(), started);
        let answer = result.map_err(crate::redact::redact_error)?;
        Ok(NativeSearchResult {
            provider: self.api.provider(),
            model,
            query: query.to_string(),
            answer: answer.text.trim().to_string(),
            results: rank_sources(answer.sources, usize::from(count.max(1))),
            searches: answer.searches,
        })
    }
}

#[cfg(feature = "metrics")]
fn record_metrics(api: NativeSearchApi, ok: bool, started: std::time::Instant) {
    use antre_metrics::{counter, histogram, labels, tools};
    counter!(
        tools::NATIVE_SEARCH_REQUESTS_TOTAL,
        labels::PROVIDER => api.provider(),
        labels::STATUS => if ok { "ok" } else { "error" }
    )
    .increment(1);
    histogram!(tools::NATIVE_SEARCH_DURATION_SECONDS, labels::PROVIDER => api.provider())
        .record(started.elapsed().as_secs_f64());
}

/// What one API call produced before ranking.
#[derive(Debug, Default)]
struct RawAnswer {
    text: String,
    sources: Vec<SearchSource>,
    searches: Vec<String>,
}

/// `[providers.gemini].base_url` usually points at the OpenAI compatibility
/// layer (`…/v1beta/openai`); grounding needs the native API next to it.
fn normalize_base_url(api: NativeSearchApi, url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    match api {
        NativeSearchApi::Gemini => trimmed.trim_end_matches("/openai").to_string(),
        NativeSearchApi::Anthropic => trimmed.trim_end_matches("/v1").to_string(),
        NativeSearchApi::OpenAi => trimmed.to_string(),
    }
}

/// One entry per URL, cited pages first, then pages the search only found.
/// Cited pages are always kept; found pages fill up to `limit`.
fn rank_sources(sources: Vec<SearchSource>, limit: usize) -> Vec<SearchSource> {
    let mut merged: Vec<SearchSource> = Vec::with_capacity(sources.len());
    for source in sources {
        if source.url.trim().is_empty() {
            continue;
        }
        match merged.iter_mut().find(|known| known.url == source.url) {
            Some(known) => {
                known.cited |= source.cited;
                if known.description.is_empty() {
                    known.description = source.description;
                }
                if known.date.is_none() {
                    known.date = source.date;
                }
                if known.title == known.url && source.title != source.url {
                    known.title = source.title;
                }
            },
            None => merged.push(source),
        }
    }
    let (mut ranked, found): (Vec<_>, Vec<_>) = merged.into_iter().partition(|s| s.cited);
    let room = limit.saturating_sub(ranked.len());
    ranked.extend(found.into_iter().take(room));
    ranked
}

fn source(title: Option<&str>, url: &str, description: Option<&str>, cited: bool) -> SearchSource {
    let url = url.trim();
    let title = title
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .unwrap_or(url);
    SearchSource {
        title: title.to_string(),
        url: url.to_string(),
        description: compact(description.unwrap_or_default()),
        date: None,
        cited,
    }
}

fn compact(text: &str) -> String {
    let joined = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match joined.char_indices().nth(MAX_DESCRIPTION_CHARS) {
        Some((cut, _)) => format!("{}…", &joined[..cut]),
        None => joined,
    }
}

/// Send a JSON request and parse the JSON reply, with a size cap and the
/// status plus a body snippet on failure.
async fn post_json<T: serde::de::DeserializeOwned>(
    request: reqwest::RequestBuilder,
    body: &serde_json::Value,
    label: &str,
) -> anyhow::Result<T> {
    use futures::TryStreamExt as _;

    let response = request.json(body).send().await?;
    let status = response.status();
    let mut buf = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.try_next().await? {
        if buf.len() + chunk.len() > MAX_RESPONSE_BYTES {
            anyhow::bail!("{label} web search response exceeded size limit");
        }
        buf.extend_from_slice(&chunk);
    }
    if !status.is_success() {
        let snippet: String = crate::redact::redact(&String::from_utf8_lossy(&buf))
            .chars()
            .take(MAX_ERROR_SNIPPET_CHARS)
            .collect();
        anyhow::bail!("{label} web search returned HTTP {status}: {snippet}");
    }
    Ok(serde_json::from_slice(&buf)?)
}

#[cfg(test)]
#[path = "native_search/tests.rs"]
mod tests;
