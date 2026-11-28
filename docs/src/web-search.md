# Model-run web search

The `web_search` tool can hand a query to a model that searches the web with
its provider's own search tool, instead of calling a search API such as Brave:

| `provider` | What runs the search |
|---|---|
| `anthropic` | Claude with Anthropic's [web search tool](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/web-search-tool) |
| `openai` | An OpenAI model with the Responses API [`web_search` tool](https://platform.openai.com/docs/guides/tools-web-search) |
| `gemini` | A Gemini model with [Grounding with Google Search](https://ai.google.dev/gemini-api/docs/google-search) |

The search model reads the pages and returns a short answer with its sources.
Your chat model gets that answer as the tool result, whichever provider the
chat model itself uses: a session on a local model can still search through
Gemini.

```toml
[tools.web.search]
provider = "gemini"

[tools.web.search.native]
# model = "gemini-3.8-flash"     # Optional, see below
# base_url = "..."               # Optional, see below
```

## Key and endpoint

No separate key is needed. The search uses, in order:

1. `tools.web.search.api_key`;
2. the key saved for the provider (`[providers.<name>]`, or the web UI's
   provider settings);
3. the provider's environment variable: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
   or `GEMINI_API_KEY` / `GOOGLE_API_KEY`.

Without a key, the tool is not offered to the model, unless
`duckduckgo_fallback = true`.

The base URL follows the same order: `tools.web.search.native.base_url`, then
`[providers.<name>].base_url`, then `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` /
`GEMINI_BASE_URL`, then the public API. A Gemini base URL pointing at the
OpenAI compatibility layer (`…/v1beta/openai`) is turned back into the native
API that grounding needs.

## Which model searches

Leave `model` unset to let Antre choose. It picks the first model that the
model catalog marks with the `web_search` capability, in this order:

1. the provider's cheap utility model (the one used for background tasks);
2. the provider's recommended chat models;
3. the newest active chat model of the provider.

The pick is made at each search, so a catalog refresh applies without a
restart. Set `model` to pin one; it must support the provider's search tool.

The catalog flags every Anthropic, OpenAI and Gemini chat model except a few
known exceptions (Gemma). To change a model's flag, set `web_search = true` or
`false` on it in the provider's `models` entry or models file (see
[Model Catalog](model-catalog.md)).

## What the chat shows

The tool card shows the query, the answer with the model that wrote it, and
the sources. Sources the answer cites come first; pages the search found but
did not cite follow, greyed out, up to `max_results`. The model receives the
same list, so it can cite the links in its reply.

Perplexity answers through OpenRouter show their citations the same way.

## Cost and limits

Each search is a full model request plus the provider's search fee. Anthropic
is limited to 3 searches per query. Results are cached for
`cache_ttl_minutes`, like other backends.

## Metrics

- `antre_tool_native_search_requests_total{provider, status}`, where `status`
  is `ok` or `error`
- `antre_tool_native_search_duration_seconds{provider}`
