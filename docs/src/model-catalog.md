# Model Catalog

Antre keeps one catalog of model metadata that every feature reads: model
pickers, compaction, the context meter, image generation and voice defaults.
It replaces the hand-maintained model lists that went stale every few weeks.

## What the catalog knows

For each provider model:

| Field | Meaning |
|---|---|
| `display_name` | Human name shown in pickers (the wire id stays visible as a secondary label) |
| `kind` | `chat`, `embedding`, `rerank`, `image`, `video`, `tts`, `stt` or `realtime`; only chat models appear in chat pickers |
| `context_window`, `max_output` | Token limits |
| `input_modalities`, `output_modalities` | `text`, `image`, `pdf`, `audio`, `video` |
| `tools`, `structured_output`, `caching`, `reasoning` | Capabilities (`reasoning` is a flag or the list of supported efforts) |
| `web_search` | Searches the web with the provider's own tool; picks the model behind [model-run web search](web-search.md). models.dev has no such field, so Antre's supplement sets it per provider |
| `cost` | USD per million tokens: `input`, `output`, `cache_read`, `cache_write` |
| `status`, `retires_at`, `replacement` | Lifecycle: `active`, `alpha`, `beta`, `deprecated`, `retired`. The chat model picker leaves out `deprecated` and `retired` models, unless they are starred or `providers.show_legacy_models` is on; a model with no known status is always shown |
| `rate_limit_tz` | Timezone of quota reset times the provider prints without an offset (Z.AI: `+08:00`) |

## Where the data comes from

Sources are merged field by field; the first one that knows a field wins:

1. **Overrides**: `[models.<id>]` and `[providers.<name>.model_overrides.<id>]`
   in `antre.toml`.
2. **Runtime probes**: results of `models.detect_supported`.
3. **Live provider metadata**: what each provider's `/models` returns
   (Anthropic limits and lifecycle, OpenAI shutdown dates, Copilot and Codex
   context windows, display names). The last successful result per provider
   is kept under `data_dir()/model-catalog/live/`, so a failed discovery keeps
   the real model list. A provider out of reach at startup (the network
   was not up yet) is asked again after 5 and 20 seconds, then 1, 3 and 10
   minutes, with its next account when it has several. One that answered with
   an error, such as a refused key, is not: fix it, then refresh its models.
4. **Refreshed models.dev**: downloaded in the background (see below) and
   cached under `data_dir()/model-catalog/`.
5. **Bundled snapshot**: the whole [models.dev](https://models.dev) catalog,
   compressed into the binary (about 700 KB), plus Antre's
   `crates/model-catalog/data/supplement.toml` for models models.dev does not
   list yet (mostly image and voice models).
6. **Id heuristics**: patterns on the model id, as a last resort.

A custom provider whose `base_url` matches the API URL a models.dev provider
publishes (GreenPT, CompactifAI and others that only return ids on `/models`)
inherits that provider's metadata. Models served by any provider under a
well-known id (`kimi-k3`, `openai/gpt-oss-120b`) fall back to the lab's own
metadata.

When no source knows a model's context window, the provider's default is used
for budgeting and the context meter says the size is unknown instead of
guessing.

## Which models a provider lists

Every built-in provider builds its model list through the same chain
(`crates/providers/src/registry/model_list.rs`); the first step with models
wins:

1. **Config**: `models = [...]` in `[providers.<name>]` always come first.
   With `fetch_models = false` (or `catalog = "static"`) they are the whole
   list.
2. **Live `/models`**, with the credentials and headers chat requests use
   (those of the provider's [Automatic account](provider-accounts.md#automatic)).
   When an account is refused the list, the next usable one is asked at once. The
   answer is cached under `data_dir()/model-catalog/live/`, so an offline start, a
   timeout, a 401/403 or an empty answer reuses the last good list. A live
   list is authoritative: ids models.dev does not know yet are kept, and
   models.dev models the account does not get are not added (the difference
   is logged at debug level).
3. **The catalog**: the provider's models.dev listing entry, refreshed, then
   bundled, plus the supplement; active chat models only, curated picks
   first, at most 40.
4. **The provider's hard-coded list**, last resort, only if the bundled
   snapshot failed to load.

Local servers (Ollama, LM Studio, local GGUF) list only what they report, and
Azure lists only the deployments you name: a published list would offer models
that are not installed or deployed.

A provider maps to one or more models.dev **listing** entries (what it
serves; one per regional endpoint) and **metadata** entries (consulted only to
describe ids it lists). Kimi Code lists from `kimi-code-plan-global` or
`kimi-code-plan-cn`, whichever publishes the configured `base_url`, and reads
Moonshot's entry only for metadata: Moonshot ids such as `kimi-k3` are not
plan ids, and the plan answers an unknown id with an older model without
thinking. A session or config saved with an id the provider no longer lists
moves to the catalog's `replacement` for it (`kimi-code::kimi-k3` becomes
`kimi-code::k3`), with a warning in the logs.

| Provider | Live `/models` | models.dev listing (metadata) | Hard-coded fallback |
|---|---|---|---|
| `anthropic` | yes | `anthropic` | `ANTHROPIC_MODELS` |
| `openai` | yes | `openai` | `openai::default_model_catalog` |
| `openai-codex` | yes, OAuth | none (`openai`): Codex serves a subset | `openai_codex::default_model_catalog` |
| `github-copilot` | yes, OAuth | `github-copilot` | `github_copilot::default_model_catalog` |
| `kimi-code` | yes, API key or OAuth (`X-Msh-*` device headers) | `kimi-code-plan-global`, `kimi-code-plan-cn` (`moonshotai`) | `KIMI_CODE_MODELS` |
| `opencode-zen` | yes | `opencode` | `OPENCODE_ZEN_MODELS` |
| `moonshot` | yes | `moonshotai`, `moonshotai-cn` | `MOONSHOT_MODELS` |
| `zai-code` | yes | `zai-coding-plan` (`zai`) | `ZAI_CODE_MODELS` |
| `stepfun` | yes | `stepfun-ai`, `stepfun` | none |
| `minimax` | no (opt in with `fetch_models = true`) | `minimax` | `MINIMAX_MODELS` |
| `cloudflare` | no | `cloudflare-workers-ai` | none |
| `mistral`, `cerebras`, `groq`, `xai`, `zai`, `deepseek`, `deepinfra`, `fireworks`, `gemini`, `alibaba-coding` | yes | same-named entry (`google` for Gemini, `fireworks-ai`, `alibaba-coding-plan`) | `<NAME>_MODELS` |
| `openrouter`, `venice`, `nearai`, `together`, `sambanova`, `huggingface`, `nvidia`, `novita`, `chutes`, `nebius`, `vercel`, `requesty`, `baseten`, `byteplus`, `tencent`, `xiaomi`, `longcat`, `alibaba`, `cohere`, `bedrock` | yes (Venice only with configured models) | same-named entry (`togetherai`, `novita-ai`, `tencent-tokenhub`, `amazon-bedrock`) | none |
| `ollama`, `lmstudio`, `local-llm` | yes (Ollama `/api/tags`), none for GGUF | none (`lmstudio`) | none: local |
| `azure` | no | none (`azure`) | none: deployments |

Custom providers (`custom-*`) keep their `catalog` mode; one whose `base_url`
is a published models.dev endpoint (a Kimi Code plan URL, for instance)
lists and describes that provider's models.

### Adding a provider

Map it in `antre_model_catalog::providers::mapping` (a listing entry, or a
reason in `UNLISTED_PROVIDERS`), add an entry in
`registry/model_list.rs::builtin_model_list`, and register its models from
`BuiltinModelList::resolve`, never from a list of its own. Tests in
`registry/model_list_tests.rs` fail when a known provider has no entry, when a
hosted provider has no listing entry and no reason, when a listing entry is
missing from the snapshot, when a hard-coded id is not served by the
provider's listing entries (or is deprecated), and when registering with an
API key and no network lists anything but the catalog's models. The daily
snapshot refresh runs these tests and reports failures in its pull request.

## Refresh

```toml
[catalog]
refresh = true
refresh_urls = [
  "https://models.dev/api.json",
  "https://raw.githubusercontent.com/clement-songis/antre/main/crates/model-catalog/data/models-dev.json.gz",
]
refresh_interval_hours = 12
```

- URLs are tried in order. The second one is the snapshot committed to this
  repository, so an outage or a format change at models.dev falls back to the
  last known-good copy. Point both at your own mirror to avoid third-party
  requests, or set `refresh = false` for offline installs.
- A download replaces the cache only after it parses, stays under 64 MB and
  holds at least 500 models. Conditional requests (`ETag`) keep refreshes
  cheap.
- A refreshed catalog only describes providers that are configured, and it can
  never set base URLs, headers or credentials: those come only from your
  config.

The committed snapshot is refreshed daily by the `Refresh model catalog`
GitHub Actions workflow, which opens a pull request with a summary of added,
removed and newly deprecated models. To refresh it by hand:

```bash
./scripts/update-model-catalog.sh
```

## Roles instead of model ids

Features ask for a role, such as "OpenAI's image model", instead of naming an
id. `crates/model-catalog/data/recommended.toml` ranks the picks per provider
and kind; if none is available the newest active model of that kind is used.
A test fails CI when a recommended id, or an id in a provider's hard-coded
fallback list, is missing from the catalog or deprecated.

## Usage and cost

Each assistant message records the tokens the provider reported. The
`usage.*` RPC methods add them up and price them with the catalog's `cost`
(USD per million tokens):

| Method | Parameters | Returns |
|--------|------------|---------|
| `usage.status` | — | Totals across every session, plus `sessions` and `requests` |
| `usage.cost` | optional `sessionKey` | Totals for one session (all sessions without it), plus `cost` and `limits` (plan and rate limits providers reported, with `resetsAtMs`) |

Both return `totalCost` and `currency` (`USD`), `tokens` (`input`, `output`,
`cacheRead`, `cacheWrite`), `turns`, `unpricedTurns` and a `models` list with
the same figures per provider and model. A model without a catalog price
counts in `unpricedTurns` and its `cost` is `null`; it never adds a guess to
the total. Cache tokens use the cache prices when the catalog has them and the
input price otherwise.

From the command line, `antre sessions usage [key]` prints the same figures.

