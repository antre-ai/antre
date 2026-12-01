# Mods

Mods extend Antre with tools and hooks that run as sandboxed WebAssembly
components. A mod asks for capabilities in its manifest; nothing runs until a
person approves exactly that set of capabilities, and an update that asks for
more waits for a new approval while the old version keeps running.

This page covers the server side (phase 1 of the mod SDK). UI contributions
(panes, status bar, renderers) come later; the design is in
`plans/2026-11-28-plan-mods-sdk.md`. The web UI's own
[side panes](side-panes.md) already go through the `pane` registry mods
will use.

## What a mod can do today

| Contribution | Declared in | Runs as |
|---|---|---|
| Tool offered to the agent | `[[contributes.tools]]` | `antre:mods/tools.call` |
| Hook handler (observe or intercept) | `[[contributes.hooks]]` | `antre:mods/hooks.handle` |

Mod tools are available to trusted (owner) turns only, never to channel or
webhook turns. A mod tool cannot replace a built-in tool or another mod's tool
with the same name: the first registration wins.

## Package layout

```text
word-stats/
  antre-mod.toml           # manifest (required)
  server/word_stats.wasm    # component for the antre:mods/plugin world
```

The WIT contract is `wit/mod/antre-mod.wit` (package `antre:mods@0.1.0`).
Build a Rust mod with `wit-bindgen` for the `plugin` world and the
`wasm32-wasip2` target. The demo in `examples/mods/word-stats` is a complete
example; `just mod-demo` builds it into `target/mods/word-stats`.

## Manifest

```toml
schema      = 1
id          = "acme.word-stats"    # <publisher>.<name>, lowercase
version     = "0.1.0"
name        = "Word stats"
description = "Counts words."
license     = "MIT"
sdk         = "0.1"                # must match the host SDK version

[server]
component = "server/word_stats.wasm"

[capabilities]
net     = ["api.github.com"]       # HTTP hosts; "*.example.org" for subdomains
storage = "4KiB"                   # per-mod key/value storage quota

[[contributes.tools]]
name        = "word_stats"
description = "Count words, lines and characters in a text."
parameters  = { type = "object", properties = { text = { type = "string" } }, required = ["text"] }

[[contributes.hooks]]
id       = "count-sessions"
events   = ["SessionStart"]        # Claude Code event names (older Antre names still parse)
mode     = "observe"               # or "intercept" (block / modify)
priority = 0
```

Unknown keys are errors. The publishers `core`, `local`, `antre` and
`antre` are reserved. WASM packages cannot ask for `exec` (native
processes); only [Claude Code plugins](#claude-code-plugins) can, because
their hooks and MCP servers are programs.

## Capabilities and consent

The capability set is what the manifest declares plus what its contributions
imply:

| Capability | Risk | Implied by |
|---|---|---|
| `tool` | medium | any tool |
| `hook:<Event>:observe` | medium | an observe hook, or any hook on a read-only event |
| `hook:<Event>:intercept` | high | an intercept hook on an event that can be blocked |
| `net:<host>` | medium | `capabilities.net` |
| `storage:<bytes>` | low | `capabilities.storage` |
| `instructions` | medium | a Claude Code plugin's agents, skills, commands or output styles |
| `exec` | critical | a Claude Code plugin's hooks or stdio MCP servers |

The **consent hash** is a SHA-256 over the sorted canonical capability list.
Rules:

1. Installing never grants anything. A new mod is installed **disabled**.
2. Granting requires the exact consent hash of the capability set being
   approved, so a client cannot approve something it did not show.
3. Only a person in an interactive session can grant: a browser or app
   session signed in with a password, a passkey or a paired device, or a
   local (loopback) connection, holding `operator.admin`. API keys are
   refused even with `operator.admin` (`FORBIDDEN`, HTTP 403), and so are the
   agent, channels and schedules. A script can install a mod, but a person
   approves what it may do.
4. An update whose capabilities fit within the grant applies at once. An
   update that adds any capability is staged as `pendingUpdate`; the current
   version keeps running until its consent hash is approved. A mod holding
   `exec` never updates silently: the capability list does not describe the
   programs it runs, so any new content waits as `pendingUpdate`, even with
   the same capabilities.
5. Revoking disables and unloads the mod immediately.

## Sandbox

Each call into a mod gets a fresh instance with:

- a fuel budget (`[mods] fuel`), a memory limit (`memory_mb`) and a wall-clock
  deadline (`timeout_ms`, enforced with an engine-wide epoch tick);
- a bounded return size (`max_output_kb`);
- WASI with no preopened directories, no environment variables and no
  sockets.

At install, the host reads the component's imports and rejects it if it
imports anything outside `antre:mods/*` and WASI, imports `wasi:sockets` or
`wasi:http`, or imports `antre:mods/http` without declaring `net` hosts.
At run time every host call checks the grant again: storage calls fail with
`capability denied: storage` without a storage grant, HTTP calls fail with
`denied` for hosts not granted (exact names only; `*.example.org` for
subdomains), and private, loopback and link-local addresses stay blocked by
the SSRF filter. Redirects are not followed.

## Installing and managing mods

Installs come from a folder on the gateway host. The folder is copied into a
content-addressed store under `<data_dir>/mods/store/`; symlinks, special
files and oversized packages are rejected, and validation runs on the copy.

RPC (`mods.list` and `mods.get` need `operator.read`; the rest need
`operator.admin`):

| Method | Params |
|---|---|
| `mods.list` | — |
| `mods.get` | `id` |
| `mods.install` | `path` (absolute) |
| `mods.grant` | `id`, `consentHash`, `enable` (optional); interactive sessions only |
| `mods.enable` / `mods.disable` | `id` |
| `mods.revoke` | `id` |
| `mods.uninstall` | `id` |

REST, same semantics: `GET /api/mods`, `GET /api/mods/{id}`,
`POST /api/mods/install` (`{"path": …}`), `POST /api/mods/{id}/grant`
(`{"consentHash": …, "enable": true}`), `POST /api/mods/{id}/enable`,
`/disable`, `/revoke`, `DELETE /api/mods/{id}`.

A typical first install:

```bash
just mod-demo
```

Then call `mods.install` with the printed path, read `consent.consent_hash`
and the listed capabilities from the result, and call `mods.grant` with that
hash and `enable: true` from a signed-in session (the web UI's RPC client,
or the CLI on the same machine), not with an API key.

## Claude Code plugins

A folder laid out as a [Claude Code plugin](https://code.claude.com/docs/en/plugins-reference)
installs as a mod with `mods.install`, like any package. It is recognized by
`.claude-plugin/plugin.json`, whose `name` (kebab-case) is required and
becomes the mod id `claude-plugin.<name>`. The rest of the manifest
(`version`, `description`, `author`, `license` and the component paths) is
optional.

```text
deploy-tools/
  .claude-plugin/plugin.json
  agents/reviewer.md
  commands/ship.md
  skills/release/SKILL.md
  output-styles/terse.md
  hooks/hooks.json
  .mcp.json
```

Components are read from the default folders, or from the manifest's
`commands`, `agents`, `skills`, `outputStyles`, `hooks` and `mcpServers`
keys with Claude Code's rules: paths start with `./` and stay inside the
plugin; `commands`, `agents` and `outputStyles` replace the default folder,
`skills` adds to it, and hooks and MCP servers merge with the default files.
A hooks file must wrap its event map in a top-level `"hooks"` key.

| Component | Capability | Status |
|---|---|---|
| `agents/*.md` | `instructions` | active: sub-agent presets named `<plugin>:<agent>` |
| `hooks/hooks.json` (`type: "command"`) | `exec`, `hook:<Event>:…` | active |
| `.mcp.json` stdio servers | `exec` | active: MCP server `plugin_<plugin>_<server>` |
| `.mcp.json` `https://` servers | `net:<host>` | active: MCP server `plugin_<plugin>_<server>` |
| `skills/*/SKILL.md` | `instructions` | active: skills with the `plugin` source |
| `commands/*.md` | `instructions` | active: slash commands `/<plugin>:<command>` |
| `output-styles/*.md` | `instructions` | active: modes `<plugin>:<style>` |

`mods.get` returns the parsed plugin under `claudePlugin`, including a
`skipped` list of the parts Antre does not support: hook events it does not
have (such as `Notification`), hooks of another type than `command`, MCP
servers on `http://` or local hosts, and remote MCP bundles.

Plugin hooks run like shell hooks, with the Claude Code protocol (exit 2
blocks, JSON decisions on stdout). `matcher` is a regular expression over
the whole tool name (`Write|Edit`); without one the hook runs for every tool.
`CLAUDE_PLUGIN_ROOT` is the plugin's installed copy (read-only: it changes on
each update) and `CLAUDE_PLUGIN_DATA` is `<data_dir>/mods/plugin-data/<mod
id>/`, kept across updates. They appear on the Hooks page with the source
`plugin` and can be disabled one by one.

Every active part follows the plugin's grant: it appears when a granted
plugin is enabled and goes away when the plugin is disabled, revoked or
uninstalled, without a restart. An update that waits for approval keeps the
previous version's parts until it is approved.

Plugin MCP servers run like the servers in `mcp-servers.toml`, with the
default trust tier (`read-only`), but are not written to that file:
`mcp.list` shows them with `"managed": true`, and a server name already
configured there is never replaced. Stdio
servers get `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PLUGIN_DATA` in their
environment, and `${VAR}` in their command, arguments and environment
expands from the process environment as in Claude Code. HTTPS servers
(`type: "http"`, or `"sse"` for the older transport) only expand
`${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` in their URL and
headers: other `${VAR}` stay literal, so a plugin that may only reach its
own host cannot send the gateway's secrets there. Their tools are named
`mcp__plugin_<plugin>_<server>__<tool>`.

Plugin skills join the skill list after project and personal skills, so a
skill of yours with the same name comes first. Plugin output styles become
[modes](modes.md) named `<plugin>:<style>`; they never replace another mode.

Plugin commands join the [custom slash commands](commands.md) as
`/<plugin>:<command>` (`commands/git/commit.md` is `/deploy-tools:git:commit`),
with the same frontmatter and arguments. A project or user command with the
same name wins.

Plugin agents become sub-agent presets the same way as
[Claude Code subagents](agent-presets.md#claude-code-subagents), under the
key `<plugin>:<agent>`.

## Built-in hooks

The built-in hooks (command logger, session memory, auto-checkpoint) are
registered through the same contribution registry as mod hooks, under
`core/hook.*` ids. `mods.list` returns every contribution with its namespaced
id.

## Configuration

```toml
[mods]
enabled = true            # load mods and expose mods.* / /api/mods
fuel = 50000000           # per call
memory_mb = 32            # per call
timeout_ms = 10000        # per call
epoch_interval_ms = 50
max_output_kb = 1024
pin_shell_hooks = true    # see Hooks → Content pinning
```

## Storage

| Path | Content |
|---|---|
| `<data_dir>/mods/state.json` | installed mods, grants, pending updates, shell hook pins |
| `<data_dir>/mods/store/<sha256>/` | installed package copies |
| `<data_dir>/mods/kv/<mod-id>.json` | per-mod key/value storage |
| `<data_dir>/mods/plugin-data/<mod-id>/` | `CLAUDE_PLUGIN_DATA` of Claude Code plugin mods |

The cargo feature is `mods`, on by default in the CLI build.
