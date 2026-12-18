# Config Files and Formats

Every file you write by hand is TOML. JSON is kept for state Antre manages
itself (keys, tokens, caches, snapshots) and for formats defined by other
tools.

## Files you edit

| File | Where | Content |
|------|-------|---------|
| `antre.toml` | `./`, then `~/.config/antre/` | Main configuration ([reference](configuration-reference.md)) |
| `mcp-servers.toml` | `~/.antre/` | MCP servers added from the web UI, the CLI or an import ([MCP](mcp.md)) |
| `oauth_providers.toml` | `~/.config/antre/` | Overrides for built-in OAuth provider settings |
| `agents/*.md` | `~/.antre/agents/`, `.antre/agents/` | Sub-agent definitions, TOML frontmatter between `+++` lines ([agent presets](agent-presets.md#markdown-agent-definitions)) |
| `hooks/<name>/HOOK.md` | `~/.antre/hooks/` | Hooks, TOML frontmatter between `+++` lines ([hooks](hooks.md)) |
| `antre-mod.toml` | mod source directory | Mod manifest ([mods](mods.md)) |

Servers in `mcp-servers.toml` sit under `[servers.<name>]`, with the same
fields as `[mcp.servers.<name>]` in `antre.toml`:

```toml
[servers.filesystem]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me/projects"]

[servers.remote]
transport = "streamable-http"
url = "https://mcp.example.com/mcp"
headers = { Authorization = "Bearer ${API_KEY}" }
```

`oauth_providers.toml` has one table per provider:

```toml
[openai-codex]
client_id = "my-client"
auth_url = "https://auth.openai.com/oauth/authorize"
token_url = "https://auth.openai.com/oauth/token"
redirect_uri = "http://localhost:1455/auth/callback"
scopes = ["openid", "offline_access"]
```

## Files that stay JSON or YAML

| File | Why |
|------|-----|
| `provider_keys.json` | Voice and phone keys. LLM keys are in `antre.db`, see [Provider Accounts](provider-accounts.md) |
| `oauth_tokens.json`, `mcp_oauth_registrations.json` | Logins of MCP servers |
| `local-llm.json`, `disabled-models.json`, `disabled_hooks.json`, `cron/jobs.json`, `node.json`, `push.json` | State written from the UI, the CLI or the agent |
| `skills-manifest.json`, `plugins-manifest.json`, `skills-usage.json`, `mods/state.json`, `model-catalog/` | Caches and indexes |
| `SKILL.md` frontmatter (YAML) | The Agent Skills format shared with Claude Code and other agents |
| `IDENTITY.md`, `USER.md` frontmatter (YAML) | Profiles written from **Settings**, OpenClaw-compatible |
| `providers.<name>.models_file` | OpenClaw models file, read as is |
| Claude, Codex, OpenClaw and Hermes files read by `antre import` | Other tools' formats |

## Moving from older formats

Older releases used JSON and YAML for some of these files. Antre still reads
them and converts each one once:

| Old file | New file | When |
|----------|----------|------|
| `antre.yaml`, `antre.yml`, `antre.json` | `antre.toml` | At startup |
| `mcp-servers.json` | `mcp-servers.toml` | When the MCP registry loads |
| `oauth_providers.json` | `oauth_providers.toml` | On the next OAuth sign-in |
| `~/.antre/agents/*.md` with YAML `---` frontmatter | Same file, TOML `+++` frontmatter | When agents load |

The original is kept next to the new file as `<name>.bak` (for example
`mcp-servers.json.bak`), and a warning is logged. `${VAR}` references are
kept as written. When the TOML file already exists, it wins and the old file
is left alone.

LLM keys and logins of `provider_keys.json` and `oauth_tokens.json` move to the
database at startup, with a copy in `<name>.pre-accounts.bak`: see
[Coming from an earlier version](provider-accounts.md#coming-from-an-earlier-version).

Project-local agent definitions (`.antre/agents/`) belong to their
repository, so Antre never rewrites them: it loads the YAML and logs a
deprecation warning.

`antre config check` reports old files that are still waiting to be
converted.

If a conversion fails (for instance a read-only directory), Antre keeps
reading the old file and logs why.
