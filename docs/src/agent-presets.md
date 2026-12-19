# Agent Presets

Agent presets configure named agents for both **direct chat** (web UI / channels
bound to that agent) and **`spawn_agent` sub-runs**. Use them to control model
cost, tool access, session visibility, and behavior.

They are different from [modes](modes.md): modes are temporary overlays for the
current chat session, while agent presets are the durable persona/policy for an
agent id across chat and delegation.

## Built-In Presets

Antre ships with these presets on every install:

| Preset | Role |
|--------|------|
| `research` | Evidence gathering and synthesis. This is the default when `spawn_agent.preset` is omitted. |
| `coder` | Scoped implementation, debugging, cleanup, and focused verification. |
| `reviewer` | Code review for correctness, regressions, security, and missing tests. |
| `qa` | End-to-end behavior validation, repro steps, and pass/fail reporting. |
| `ux` | UX, accessibility, interaction, and visual quality review. |
| `docs` | User-facing documentation, examples, and config reference updates. |
| `coordinator` | Delegation-first planning and result integration. |

User TOML presets and markdown agent definitions with the same name override
the built-in preset. The built-ins do not set a model or tool allow/deny
policy, so they inherit the session's provider and normal tool access. The
`coordinator` preset sets `delegate_only = true`, restricting it to delegation,
session, and task-list tools.

The **Sub-agents** tab of the Agents page lists your own and overridden presets
first, then the built-in ones, each group by name.

## Quick Start

```toml
[agents.presets.researcher]
identity.name = "scout"
identity.emoji = "🔍"
identity.theme = "thorough and methodical"
model = "anthropic/claude-haiku-3-5-20241022"
tools.allow = ["Read", "Glob", "Grep", "web_search", "web_fetch"]
tools.deny = ["exec", "Write"]
system_prompt_suffix = "Gather facts and report clearly."

[agents.presets.coordinator]
identity.name = "orchestrator"
delegate_only = true
tools.allow = ["spawn_agent", "sessions_list", "sessions_history", "sessions_search", "sessions_send", "task_list"]
sessions.can_send = true
```

Then call `spawn_agent` with a preset:

```json
{
  "task": "Find all auth-related code paths",
  "preset": "researcher"
}
```

## Config Fields

Top-level:

- `[agents] default_preset` (optional preset name)
- `[agents] presets` (map of named presets)

Per preset (`[agents.presets.<name>]`):

- `identity.name`, `identity.emoji`, `identity.theme`
- `description` — when to delegate to this preset; `spawn_agent` lists the
  presets that have one, and the Sub-Agents tab shows it
- `model`
- `account` — the [account](provider-accounts.md) of that model's provider;
  Automatic when unset
- `compaction_model`, `compaction_account`, `compaction_instructions` — who summarizes this agent's
  conversations and what to keep; see
  [Compaction](compaction.md#choosing-the-compaction-model-and-instructions)
- `tools.allow`, `tools.deny`
- `mcp` — MCP server access: `allow_servers` or `deny_servers`
- `sandbox.*` — per-agent sandbox overrides
- `skills.allow`, `skills.deny`
- `system_prompt_suffix` — appended for spawned sub-agents and for private
  direct-chat / channel turns (shared channels omit private workspace text and
  this suffix)
- `max_iterations`, `timeout_secs` (override `[tools]` runtime limits for matching direct sessions and spawned sub-agents)
- `sessions.*` access policy
- `memory.scope`, `memory.max_lines`
- `delegate_only` — same restricted toolset in direct chat and spawned runs

## Tool Policy Behavior

- If `tools.allow` is empty, all tools start as allowed.
- If `tools.allow` is non-empty, only those tools are allowed.
- `tools.deny` is applied after allow-list filtering.
- For normal sub-agents, `spawn_agent` is always removed to avoid recursive runaway spawning.
- For `delegate_only = true`, the registry is restricted to delegation/session tools
  in both spawn and direct chat:
  `spawn_agent`, `sessions_list`, `sessions_history`, `sessions_search`, `sessions_send`,
  `task_list`.

## Session Access Policy

`sessions` policy controls what a preset can see/send across sessions:

- `key_prefix`: optional session-key prefix filter
- `allowed_keys`: explicit allow-list
- `can_send`: allow/disallow `sessions_send`
- `cross_agent`: permit cross-agent session access

See [Session Tools](session-tools.md) for full details.

## Per-Agent Memory

Each preset can have persistent memory loaded from a `MEMORY.md` file at spawn
time. The memory content is injected into the sub-agent system prompt.

- `memory.scope` determines where the file is stored:
  - `user` (default): `~/.antre/agent-memory/<preset>/MEMORY.md`
  - `project`: `.antre/agent-memory/<preset>/MEMORY.md`
  - `local`: `.antre/agent-memory-local/<preset>/MEMORY.md`
- `memory.max_lines` limits how much is injected (default: 200).

The directory is created automatically so agents can write to it.

```toml
[agents.presets.researcher.memory]
scope = "project"
max_lines = 100
```

## MCP Server Access Control

Each preset can restrict which MCP servers are visible. Use `allow_servers` for
a positive allow-list, or `deny_servers` for a deny-list. The two are mutually
exclusive — set one or the other, not both.

```toml
# Only allow specific MCP servers:
[agents.presets.restricted.mcp]
allow_servers = ["github", "memory"]

# Block specific MCP servers:
[agents.presets.open.mcp]
deny_servers = ["home-assistant"]
```

When `allow_servers` is set, every configured MCP server not in the list is
denied. An empty `allow_servers = []` blocks all MCP tools.

## Per-Agent Sandbox Mode

Override the global sandbox mode per agent.

```toml
[agents.presets.kids.sandbox]
mode = "all"                 # Always sandbox this agent
```

Available values: `"off"`, `"all"`, `"non-main"`. The override is applied
as a per-session setting on the sandbox router.

## Per-Agent Skill Policy

Filter which skills are visible to an agent by name or category.

```toml
# Only allow specific skills:
[agents.presets.focused.skills]
allow = ["web_search", "research"]

# Block specific categories:
[agents.presets.safe.skills]
deny = ["gaming", "social-media"]
```

When `allow` is non-empty, only matching skills (by name or category) are
visible. `deny` is then applied on top.

## Model Selection Order

When `spawn_agent` runs, model choice is:

1. Explicit `model` parameter in tool call
2. Preset `model`
3. Parent/default provider model

The [account](provider-accounts.md) follows the same order: the `account`
parameter, the preset's, then the parent's when the model stays on the same
provider.

For direct chat / channel turns, model choice is:

1. Explicit model on the request
2. Session-stored model
3. Preset `model` for the session's prompt agent (`main` when unset / unknown)
4. First registered / history fallback provider

## Markdown Agent Definitions

Presets can also be defined as markdown files with TOML frontmatter between
`+++` lines, discovered from:

- `~/.antre/agents/*.md` (user-global)
- `.antre/agents/*.md` (project-local)

Project-local files override user-global files with the same `name`.
TOML presets always take precedence over markdown definitions.

The web UI uses the user-global markdown location for sub-agent preset edits:

- Open **Settings → Agents → Sub-Agents**.
- Choose **New Sub-Agent** to create `~/.antre/agents/<id>.md`.
- Choose **Override** in the menu of a built-in preset to create a user-global markdown override.
- Choose **Delete** in the menu of a custom/overridden preset to remove that markdown file.

This keeps `antre.toml` small while still leaving every web-created sub-agent
editable on disk. If a preset with the same name exists in `antre.toml`, the
TOML preset wins over the markdown file.

Example `~/.antre/agents/reviewer.md`:

```markdown
+++
name = "reviewer"
tools = "Read, Grep, Glob"
model = "sonnet"
emoji = "🔍"
theme = "focused and efficient"
max_iterations = 20
timeout_secs = 60
+++
You are a code reviewer. Focus on correctness and security.
```

Frontmatter fields: `name` (required), `description`, `tools`, `deny_tools`, `model`, `account`,
`compaction_model`, `compaction_account`, `emoji`, `theme`, `delegate_only`, `max_iterations`, `timeout_secs`, `display_name`,
`reasoning_effort`, `mcp_allow_servers`, `mcp_deny_servers`, `sandbox_mode`,
`skills_allow`, and `skills_deny`.
The markdown body becomes `system_prompt_suffix`.

YAML frontmatter between `---` lines still loads but is deprecated:
user-global files are converted to TOML once, project-local files only log a
warning. See [Config Files and Formats](config-files.md#moving-from-older-formats).

## Claude Code Subagents

Subagents written for Claude Code load as presets too, unchanged:

- `~/.claude/agents/` (user-global)
- `.claude/agents/` in the working directory and every directory above it

Both are scanned recursively, and the file name does not matter: the
`name` field is the preset name. Lowest priority first, the sources are
`~/.claude/agents/`, `~/.antre/agents/`, the `.claude/agents/` directories
from the filesystem root down to the working directory (the nearest wins),
then `.antre/agents/`. TOML presets still win over all of them.

```markdown
---
name: code-reviewer
description: Reviews code for quality and best practices
tools: Read, Glob, Grep
model: sonnet
---
You are a senior code reviewer. Report findings by severity.
```

| Claude Code field | Preset field |
|---|---|
| `name` (required) | preset name and display name |
| `description` (required) | `description` |
| `tools` (comma-separated or YAML list) | `tools.allow`; omitted means every tool |
| `disallowedTools` | `tools.deny` |
| `model` | `model`: `inherit` keeps the parent's model; `opus`, `sonnet`, `haiku` and `fable` name the current Claude model of that family; anything else is a model ID |
| `account`, `compactionAccount` | `account`, `compaction_account`: Antre's own fields, ignored by Claude Code |
| `effort` | `reasoning_effort` |
| `maxTurns` | `max_iterations` |
| `skills` | `skills.allow` |
| body | `system_prompt_suffix` |

Tool names follow Claude Code: the file tools (`Read`, `Write`, `Edit`,
`MultiEdit`, `Glob`, `Grep`) keep their names, `Bash` becomes `exec`,
`WebFetch` and `WebSearch` become `web_fetch` and `web_search`, `Task` and
`Agent` become `spawn_agent`, `TodoWrite` becomes `update_plan`, and
permission patterns such as `Bash(git *)` keep only the tool. Other fields
(`permissionMode`, `hooks`, `mcpServers`, `color`, …) are ignored.

A file without `name` is documentation and is skipped. A file with an invalid
name (more than 256 characters, a `:`, or a leading `-`), no `description`,
or YAML that does not parse is skipped with a warning in the logs.
