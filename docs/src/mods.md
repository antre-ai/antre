# Mods

Mods extend Antre with tools, hooks and app surfaces (panels, status items,
palette commands, a settings page). Their code runs as sandboxed WebAssembly
components; what they show is **data** the app draws with its own
components, so no mod HTML, CSS or script ever runs in the page. A mod asks
for capabilities in its manifest; nothing runs until a person approves them,
each one can be refused, and an update that asks for more (or comes from
another signer) waits for a new approval while the old version keeps running.

Mods come from a local folder or from the signed [registry](#registry). The
design is in `plans/2026-11-28-plan-mods-sdk.md` and
`plans/2026-12-03-mods-v2.md`.

## What a mod can do

| Contribution | Declared in | Runs as | SDK |
|---|---|---|---|
| Tool offered to the agent | `[[contributes.tools]]` | `tools.call` | 0.1 |
| Hook handler (observe or intercept) | `[[contributes.hooks]]` | `hooks.handle` | 0.1 (`matcher` 0.2) |
| Panel beside the chat | `[[contributes.panels]]` | `ui.render` / `ui.on-event` | 0.2 |
| Status item in the session header | `[[contributes.status]]` | static text, or `ui.render` | 0.2 |
| Command palette entry | `[[contributes.commands]]` | `commands.run` | 0.2 |
| Settings page (typed fields) | `[[contributes.settings]]` | read with `host.setting-get` | 0.2 |

Mod tools are available to trusted (owner) turns only, never to channel or
webhook turns. A mod tool cannot replace a built-in tool or another mod's tool
with the same name: the first registration wins.

## Package layout

```text
word-stats/
  antre-mod.toml           # manifest (required)
  server/word_stats.wasm    # component for the antre:mods/plugin world
```

Two SDK versions are supported side by side, each a WIT package:

| `sdk` | WIT | Adds |
|---|---|---|
| `"0.1"` | `wit/mod/antre-mod.wit` (`antre:mods@0.1.0`) | tools, hooks, `host` (log, key/value), `http` |
| `"0.2"` | `wit/mod-0.2/antre-mod.wit` (`antre:mods@0.2.0`) | `host.setting-get`, exports `ui` (`render`, `on-event`) and `commands` (`run`), UI contributions, `[dependencies]`, hook `matcher` |

Every export is optional: export only what the manifest uses. At install the
host refuses a component that imports another SDK's interfaces than its
manifest names, or that lacks an export its contributions need. Build a Rust
mod with `wit-bindgen` for the `plugin` world and the `wasm32-wasip2` target.
The demo in `examples/mods/word-stats` is a complete 0.1 example;
`just mod-demo` builds it into `target/mods/word-stats`. The web UI tests
install `crates/web/ui/e2e/fixtures/mods/ui-demo`, a 0.2 mod with a panel,
two status items, a command and settings.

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

SDK 0.2 adds:

```toml
sdk = "0.2"

[capabilities]
notify = true                      # toasts from events and commands

[dependencies]
"acme.base" = "^0.2"               # semver requirement on another mod

[[contributes.hooks]]
id      = "guard-writes"
events  = ["PreToolUse"]
mode    = "intercept"
matcher = "Write|Edit"             # regex on the whole tool name

[[contributes.panels]]
id    = "list"
title = "Pull requests"
icon  = "list"                     # from a fixed set: puzzle, activity, book, box, branch, chat,
                                   # clock, file, folder, globe, graph, layers, list, server,
                                   # shield, spark, star, terminal

[[contributes.status]]
id      = "count"
text    = "PRs"                    # static text…
tooltip = "Refresh pull requests"
command = "refresh"                # …running a declared command on click
[[contributes.status]]
id      = "live"
dynamic = true                     # drawn from ui.render("status.live")

[[contributes.commands]]
id       = "refresh"
title    = "Refresh pull requests"
keywords = ["reload"]

[[contributes.settings]]
key         = "repo"
label       = "Repository"
type        = "string"             # string, number (min/max), boolean, select (options)
placeholder = "owner/name"
```

Unknown keys are errors. The publishers `core`, `local` and `antre` are
reserved. WASM packages cannot ask for `exec` (native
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
| `ui:pane` | low | any panel |
| `ui:status` | low | any status item |
| `ui:palette` | low | any command |
| `ui:settings` | low | any setting |
| `ui:notify` | low | `capabilities.notify` |

The **consent hash** is a SHA-256 over the sorted canonical capability list.
Rules:

1. Installing never grants anything. A new mod is installed **disabled**.
2. Granting requires the exact consent hash of the capability set being
   approved, so a client cannot approve something it did not show.
3. Only a person in an interactive session can grant: a browser or app
   session logged in with a password, a passkey or a paired device, or a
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
6. **Each capability can be refused** (`mods.grant` with `deny`). The
   approval still names the consent hash of the whole set shown; refused
   capabilities stay refused across updates without a new prompt, and the
   parts of the mod that need them are not loaded (listed under `skipped`,
   "panels need `ui:pane`", and as data under `skippedParts`). A toast from a mod without `ui:notify` is
   dropped.
7. An update from **another signer** (or switching between a local folder
   and the registry) waits for consent like a widening, even with the same
   capabilities.

## App-drawn UI

Panels, dynamic status items and command results are **views**: JSON trees
from a closed vocabulary that the app renders with its own components. The
daemon validates every view (`crates/mods/src/view.rs`) before a page sees
it, and the page checks the shape again.

| Group | Nodes |
|---|---|
| Layout | `stack`, `row`, `section` (title, collapsible), `divider` |
| Content | `text` (tone, emphasis), `markdown`, `code`, `badge`, `progress`, `keyValue`, `list`, `table`, `image`, `empty` |
| Input | `button`, `textField`, `toggle`, `select`, `form` (one submit) |
| Navigation | `link` (http(s), opened in a new tab after a confirmation), `commandLink` |

```json
{"type": "stack", "children": [
  {"type": "text", "text": "3 open", "emphasis": "strong"},
  {"type": "button", "label": "Refresh", "action": "refresh"}
]}
```

Rules: unknown fields are errors (there is no `style`, `className` or HTML
field); text is shown literally; `markdown` goes through the chat sanitizer
and its images become links; images are inline PNG/JPEG/GIF/WebP data up to
256 KiB; at most 2,000 nodes, 32 levels and 512 KiB per view. A node type
this version does not know renders as an attributed placeholder.

- **Render**: when a surface mounts, the page calls `mods.render {id,
  surface}` with `surface` = `panel.<id>` or `status.<id>`. The daemon checks
  the surface is declared and granted, then calls `ui.render(surface, "{}")`:
  a surface's context carries nothing beyond the mod's own state.
- **Events**: buttons, toggles and selects with an `action`, and form
  submits, send `mods.uiEvent {id, surface, event: {action, value?, form?}}`;
  the component's `ui.on-event` answers `{"view"?, "effects"?}`.
- **Effects**: `toast` (needs `ui:notify`, shown as "<mod>: <text>"),
  `openPanel` (one of the mod's own panels), `refresh` (one of its surfaces,
  or all). Anything else is refused; effects the grant does not cover are
  dropped.
- **Commands**: palette entries are labelled "<title> (<mod name>)" and call
  `commands.run(id, "{}")`, which answers like an event.
- **Settings**: the Mods page draws a form from `[[contributes.settings]]`
  (`mods.settings.get` / `mods.settings.set`, values checked against the
  declared type); the component reads them with `host.setting-get(key)`
  (strings as is, numbers and booleans as JSON text, defaults applied).

Mod panels appear in the side dock as `<mod-id>/panel.<id>`, titled
"<title> · <mod name>"; status items appear as chips in the session header.
Disabling, revoking or uninstalling a mod removes them at once (the page
follows the `mods.changed` event).

## Dependencies

`[dependencies]` (SDK 0.2) lists other mods with semver requirements. A mod
installs even when a dependency is missing; enabling it is refused until
every dependency is installed, enabled and in range, and a cycle is refused.
Disabling, revoking or uninstalling a dependency disables its dependents,
each with an error naming the cause. Dependencies share no capabilities:
each mod is approved on its own.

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

The **Settings › Mods** page lists installed mods with their status, trust
tier, signature, dependencies and errors, installs from a folder or from the
registry, reviews capabilities with their risk (high and critical ones
stand out; each can be unticked), toggles mods on and off, edits their
settings, revokes and uninstalls.

RPC (reads need `operator.read`, `mods.uiEvent` and `mods.runCommand` need
`operator.write`, the rest need `operator.admin`):

| Method | Params |
|---|---|
| `mods.list` | — |
| `mods.get` | `id` |
| `mods.install` | `path` (absolute) |
| `mods.grant` | `id`, `consentHash`, `deny` (optional list), `enable` (optional); interactive sessions only |
| `mods.enable` / `mods.disable` | `id` |
| `mods.revoke` | `id` |
| `mods.uninstall` | `id` |
| `mods.ui` | — (UI contributions of running mods) |
| `mods.render` | `id`, `surface` |
| `mods.uiEvent` | `id`, `surface`, `event` |
| `mods.runCommand` | `id`, `command` |
| `mods.settings.get` / `mods.settings.set` | `id` / `id`, `values` |
| `mods.registry.list` | — |
| `mods.registry.install` | `id`, `version` (optional, latest by default) |
| `mods.updates.check` | — |
| `mods.update` | `id` |

REST, same semantics: `GET /api/mods`, `GET /api/mods/{id}`,
`POST /api/mods/install` (`{"path": …}`), `POST /api/mods/{id}/grant`
(`{"consentHash": …, "deny": […], "enable": true}`), `POST /api/mods/{id}/enable`,
`/disable`, `/revoke`, `DELETE /api/mods/{id}`, `GET /api/mods/ui`,
`POST /api/mods/{id}/render` (`{"surface"}`), `/event` (`{"surface", "event"}`),
`/command` (`{"command"}`), `GET`/`PUT /api/mods/{id}/settings`,
`GET /api/mods/registry`, `POST /api/mods/registry/install` (`{"id", "version"?}`),
`GET /api/mods/updates`, `POST /api/mods/{id}/update`. Every change
broadcasts the `mods.changed` event.

A typical first install:

```bash
just mod-demo
```

Then call `mods.install` with the printed path, read `consent.consent_hash`
and the listed capabilities from the result, and call `mods.grant` with that
hash and `enable: true` from a logged-in session (the web UI's RPC client,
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
the whole tool name (`Write|Edit`), the `trigger` of `PreCompact` or the
`source` of `SessionStart`; without one the hook always runs.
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
configured there is never replaced. A server turned off in **Settings › MCP**
stays off after a restart and an update of the plugin, until it is turned on
again or the plugin is uninstalled. Stdio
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

## Registry

The registry is the `antre-ai/mods` repository: one TOML entry per mod,
reviewed by maintainers, published as a signed `index.toml` on
<https://antre-ai.github.io/mods/>.

```toml
schema  = 1
serial  = 42                       # increases with every publish
generated = 2026-12-03T04:17:00Z
expires   = 2027-01-02T04:17:00Z   # renewed weekly

[[mods]]
id   = "acme.github-prs"
name = "GitHub PRs"
tier = "verified"                  # or "registry"
[mods.signer.sigstore]             # and/or [mods.signer.minisign] key = "RW…"
repository = "github.com/acme/github-prs"
workflow   = ".github/workflows/release.yml"
refs       = "refs/tags/v*"
[[mods.versions]]
version      = "0.2.0"
sdk          = "0.2"
url          = "https://github.com/acme/github-prs/releases/download/v0.2.0/acme.github-prs-0.2.0.tar.zst"
sha256       = "…"
size         = 12345
commit       = "…"                 # source commit the release was built from
consent_hash = "…"
```

Before anything is written, the gateway checks:

1. **The index**: a Sigstore bundle (`index.toml.sigstore.json`) whose
   certificate is for
   `https://github.com/antre-ai/mods/.github/workflows/publish.yml@refs/heads/main`
   (pinned in the binary), a serial not lower than the last one accepted
   (rollback), and, for installs and updates, an expiry in the future.
2. **The archive**: size and SHA-256 equal to the index's.
3. **The publisher's signature**, from the entry's signer:
   - Sigstore (`<archive>.sigstore.json`, from `cosign sign-blob --bundle`):
     the certificate chains to Fulcio in the embedded Sigstore trust root,
     names exactly the entry's issuer, repository, workflow and a matching
     ref, carries the release's source commit, and has a Rekor entry for this
     artifact proven by a signed entry timestamp or an inclusion proof with a
     signed checkpoint, logged while the certificate was valid;
   - minisign (`<archive>.minisig`): signed by the entry's key, with a
     trusted comment containing `antre-mod=<id>@<version>`, so a signature
     cannot be replayed onto another mod or version.
4. **The contents**: the extracted archive (regular files only, sizes
   capped) passes the same validation as a local folder, and its manifest has
   the id, version and consent hash the index lists.

A failure refuses the install with the reason (`FORBIDDEN`), for example
"the download does not match the index (sha256 …), refusing a tampered
archive" or "signed by `…`, expected a run of `…`". **There is no setting
that skips these checks**: `[mods.registry]` only says where the index is,
and unsigned code only installs from a local folder (trust tier **Local**).
Registry installs grant nothing either: the mod waits for consent.

Updates (`mods.updates.check`, `mods.update`) apply at once when the new
release fits the grant and keeps the signer (adding a second scheme is not a
change); otherwise the update waits as `pendingUpdate`, with
`signerChanged` when the signer moved.

Rekor v1 (`hashedrekord` 0.0.1) entries are supported; bundles from Rekor v2
logs and DSSE envelopes are refused for now. The Sigstore trust root is
embedded at build time.

### Publishing a mod

The registry repository has a release workflow template that builds
`<id>-<version>.tar.zst`, signs it with `cosign sign-blob --bundle` from your
repository's workflow and prints the entry block to submit. Its CI runs
`antre mods verify-release` on each new release, the same code the gateway
runs:

```bash
antre mods inspect ./my-mod                      # id, version, capabilities, consent hash
antre mods verify-release --index index.toml --id acme.board --version 0.2.0 \
  --archive acme.board-0.2.0.tar.zst --sigstore acme.board-0.2.0.tar.zst.sigstore.json
antre mods verify-index --index index.toml --sigstore index.toml.sigstore.json
```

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

[mods.registry]
enabled = true
url = "https://antre-ai.github.io/mods"   # https only; a mirror serves the same signed files
```

## Storage

| Path | Content |
|---|---|
| `<data_dir>/mods/state.json` | installed mods, grants (with refused capabilities), pending updates, signer and signature of registry installs, last accepted registry serial, shell hook pins |
| `<data_dir>/mods/store/<sha256>/` | installed package copies |
| `<data_dir>/mods/kv/<mod-id>.json` | per-mod key/value storage |
| `<data_dir>/mods/settings/<mod-id>.json` | values typed on a mod's settings page |
| `<data_dir>/mods/plugin-data/<mod-id>/` | `CLAUDE_PLUGIN_DATA` of Claude Code plugin mods |

The cargo feature is `mods`, on by default in the CLI build.
