# OpenAI-Compatible API

Antre serves an OpenAI-compatible HTTP API under `/v1`, so IDEs, scripts,
other agents and the official OpenAI SDKs can use Antre as if it were an
OpenAI endpoint.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/models` | Models and agents the key may use |
| `GET` | `/v1/models/{model}` | One of them |
| `POST` | `/v1/chat/completions` | Chat Completions, streaming (SSE) or not |
| `POST` | `/v1/responses` | Responses API, streaming or not (stateless subset) |

`/v1/embeddings` answers `404`: Antre's embedding providers serve memory only.

## Two modes, chosen by `model`

| `model` | What runs |
|---------|-----------|
| `provider::model`, e.g. `anthropic::claude-sonnet-4-5` | **Passthrough**: one call to that provider model, behind Antre's [failover chain](providers.md) (`[failover]`) and model catalog. A `@reasoning-high` style suffix works as in the chat. |
| `agent:<id>`, e.g. `agent:main` | **Agent**: the request runs as a turn of an Antre session with that agent's tools, sandbox and memory. Only the answer comes back. |

`GET /v1/models` lists the exact ids the key can use.

**Client tools.** In passthrough mode, `tools` and `tool_choice` from the
request go to the model, and its tool calls come back as OpenAI
`tool_calls` (or `function_call` items in the Responses API) for the client to
run. Agent mode refuses client tools: the agent uses its own tools and the
results stay inside Antre.

**Agent conversations.** Each agent request starts a new Antre session named
`openai:<key id>:<random>`. To keep talking in one session, send the header
`X-Antre-Session-Id: <your id>` (1-64 letters, digits, `-`, `_`); the session
is then `openai:<key id>:<your id>` and Antre keeps the history, so send only
the new user message. Without the header, earlier messages of the request are
folded into the prompt as a transcript. Streaming sends the text the agent
writes between tool calls too; a non-streaming request returns only the final
answer.

**Where these sessions show.** Antre keeps every agent session as an audit
trail; none is deleted automatically. In the web UI's session list they sit
apart from your own sessions, in one collapsed section per API key, named after
the key (or `API key #<id>` once the key is deleted), with a count. Open a
section to read them; search, the command palette, pinning, groups and archiving
work on them like on any other session. A session you pin or move to a group
leaves the key's section. The session list returns the creating key as
`apiKeyId` and its name as `apiKeyName`.

**Ignored fields.** Sampling fields (`temperature`, `max_tokens`, `top_p`,
...) are accepted and ignored: providers use their Antre settings.

## Enable it and create a key

1. **Settings › OpenAI-compatible API**: tick *Accept the requests sent to /v1* and save. Or in
   `antre.toml`:

   ```toml
   [openai_api]
   enabled = true
   ```

2. Under *API keys*, name a key and pick what it may use:
   - *Models of the providers*: passthrough calls (scope `openai.passthrough`);
   - *All agents* (`openai.agents`) or given agents (`openai.agent:<id>`).

   The key is shown once. Antre stores only a salted HMAC-SHA256 hash.

Keys made here only work on `/v1`. They are refused by the rest of Antre
(`/api/*`, the WebSocket, GraphQL), and operator API keys from
*Settings › Authentication* are refused by `/v1`. Every `/v1` request needs a key,
including from localhost and when Antre's own authentication is off.

## Examples

### curl

```bash
curl http://localhost:13131/v1/chat/completions \
  -H "Authorization: Bearer $ANTRE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "agent:main", "messages": [{"role": "user", "content": "What is on my calendar today?"}]}'
```

Streaming:

```bash
curl -N http://localhost:13131/v1/chat/completions \
  -H "Authorization: Bearer $ANTRE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "openai::gpt-5", "stream": true, "messages": [{"role": "user", "content": "Hello"}]}'
```

### Python (official `openai` SDK)

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:13131/v1", api_key="mk_...")

reply = client.chat.completions.create(
    model="agent:main",
    messages=[{"role": "user", "content": "Summarize my unread mail"}],
)
print(reply.choices[0].message.content)

for chunk in client.chat.completions.create(
    model="anthropic::claude-sonnet-4-5",
    messages=[{"role": "user", "content": "Write a haiku"}],
    stream=True,
):
    print(chunk.choices[0].delta.content or "", end="")

response = client.responses.create(model="agent:main", input="Hello")
print(response.output_text)
```

### TypeScript (official `openai` SDK)

```ts
import OpenAI from "openai";

const client = new OpenAI({ baseURL: "http://localhost:13131/v1", apiKey: process.env.ANTRE_API_KEY });
const reply = await client.chat.completions.create({
  model: "agent:main",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(reply.choices[0].message.content);
```

Use your gateway's URL and port; *Settings › OpenAI-compatible API* shows the base URL.

## Configuration

```toml
[openai_api]
enabled = false            # serve /v1/* (keys are still required)
requests_per_minute = 60   # per key; 0 = no limit
agent_timeout_secs = 600   # agent requests are aborted after this long
agent_tools = "trusted"    # "trusted", "public" or "none"
allowed_origins = []       # browser origins allowed cross-origin
```

- `agent_tools`: `trusted` gives agent requests the agent's full tool set, as
  in the web UI; `public` keeps only tools marked safe for untrusted callers
  (the webhook policy); `none` removes every tool.
- `allowed_origins`: CORS is off by default, so a web page on another origin
  cannot call `/v1` from a browser. List exact origins
  (`https://app.example.com`) to allow them; `*` is refused.

All settings apply to the next request, without a restart.

## Limits, usage and errors

- Each key may make `requests_per_minute` requests per minute; beyond that the
  API answers `429` with a `Retry-After` header.
- Requests, errors and tokens are counted per key, model and day. *Settings ›
  OpenAI-compatible API* shows the last 30 days for each key. Requests refused before a
  model ran (unknown model, malformed body) count as `(rejected)`.
- Errors use the OpenAI shape, `{"error": {"message", "type", "param",
  "code"}}`: `401 invalid_api_key`, `404 model_not_found` (also for a model the
  key may not use), `429 rate_limit_exceeded` or `insufficient_quota` when every
  provider in the failover chain is limited, `400 context_length_exceeded`,
  `502 upstream_error`, `504 timeout` for agent requests.

## Security notes

- Images are accepted only inline as `data:` URIs. Antre never fetches a URL
  from a request. A request body is limited to 2 MiB, images included.
- An agent request runs with the tools `agent_tools` allows, in that agent's
  sandbox and with its memory: give agent scopes only to clients you trust
  with that agent.
- Tool calls that need approval wait for it in the web UI; until someone
  answers, the request waits up to `agent_timeout_secs`.

## Responses API scope

Supported: `input` as text or items (`message`, `function_call`,
`function_call_output`), `instructions`, function `tools`, `tool_choice`,
`stream`. Not supported: `previous_response_id` and stored responses
(requests are stateless, send the full input), built-in tools such as web or
file search.
