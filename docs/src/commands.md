# Slash Commands

Slash commands are available in the **web UI chat input**, on all **messaging
channels** (Telegram, Discord, Slack, Matrix, etc.), and where noted, via the
**CLI**.

Type `/` in the chat input to see the autocomplete popup.

## Session Management

| Command | Description |
|---------|-------------|
| `/new` | Start a new session |
| `/clear` | Clear session history |
| `/autocompact [auto\|<size>]` | Set from which size conversations on this model compact (`/autocompact 300k`), or go back to the general setting (`auto`). See [Compaction](compaction.md#a-size-per-model) |
| `/compact [model] [instructions]` | Summarize the conversation, optionally with a given model and what to keep (`/compact haiku keep the API decisions`). See [Compaction](compaction.md#choosing-the-compaction-model-and-instructions) |
| `/title` | Generate a title from session history |
| `/context` | Show what fills the context window, plus session context and project info — **operator DMs only on channels** |
| `/sessions` | List and switch sessions (channels only) — **operator DMs only** |
| `/attach` | Attach an existing session to this channel (channels only) — **operator DMs only** |
| `/fork [label]` | Fork the current session into a new branch |

### /fork

Creates an independent copy of the current conversation. The new session
inherits the parent's model, project, mode, and agent. Messages up to the
current point are copied.

```
/fork experiment-a
```

Available in web UI, all channels, and via the `sessions.fork` RPC. See
[Session Branching](session-branching.md) for details.

## Control

| Command | Description |
|---------|-------------|
| `/agent [N]` | Switch session agent — **operator DMs only on channels** |
| `/mode [N\|name\|none]` | Switch session mode |
| `/output-style [N\|name\|none]` | Same as `/mode`, under Claude Code's name (web chat) |
| `/model [N\|name] [account]` | Switch provider/model by number, id or name (`/model opus`), and optionally its account; without an argument, list models (channels) or open the model picker (web UI) |
| `/effort [level]` | Show or set the reasoning effort (web UI) |
| `/sandbox [on\|off\|image N]` | Toggle sandbox and choose image — **operator DMs only on channels** |
| `/sh [on\|off]` | Enter command mode (passthrough to shell) — **operator DMs only on channels** |
| `/stop` | Abort the current running agent |
| `/peek` | Show current thinking/tool status — **operator DMs only on channels** |
| `/update [version]` | Update antre — **operator DMs only on channels** |

```admonish warning title="Some commands are restricted on channels"
Commands scoped to the current conversation — `/help`, `/new`, `/clear`,
`/compact`, `/title`, `/fork`, `/stop`, `/model`, `/mode`, `/fast` — are open to
any sender who clears the channel's access gate.

Commands that reach the host, act on the owner's behalf, or read state outside
the current chat require the sender to be an **operator in a proven direct
chat**. An empty `operators` list means nobody, so these are disabled until you
configure it. Non-operators can still chat normally.

Shared-room, unknown-topology, and guest turns receive no tools or owner-private
context. `/sh` and other privileged commands are also denied there. See
[Channels → Operators](channels.md#operators-privileged-senders).
```

## Quick Actions

| Command | Description |
|---------|-------------|
| `/btw <question>` | Quick side question (no tools, not persisted) — **operator DMs only on channels** |
| `/fast [on\|off\|status]` | Toggle fast/priority mode |
| `/cost`, `/usage` | Show this session's tokens and cost, and provider plan limits (web UI) |
| `/insights [days]` | Show usage analytics (tokens, providers) — **operator DMs only on channels** |
| `/steer <text>` | Inject guidance into the current agent run — **operator DMs only on channels** |
| `/queue <message>` | Queue a message for the next agent turn — **operator DMs only on channels** |
| `/goal [objective\|status\|pause\|resume\|stop\|clear]` | Keep working toward a goal across turns — **operator DMs only on channels** |
| `/loop [interval] <prompt>\|stop` | Run a prompt again on an interval, or at delays the agent picks — **operator DMs only on channels** |
| `/rollback [N\|diff N]` | List or restore file checkpoints — **operator DMs only on channels** |

### /btw

Ask a quick side question without tools and without persisting the exchange to
session history. Uses the session's current model and recent context (last 20
messages) as read-only background.

```
/btw what's the default port for PostgreSQL?
```

In the web chat the answer shows in the **Side questions** pane, where a field
lets you ask the next one. On a channel it appears inline. Either way it is
discarded after display.

### /fast

Toggle fast mode for the current session. When enabled, requests ask for the
provider's priority processing where it has one: today the OpenAI platform
(`api.openai.com`), with `service_tier: "priority"`, billed at its priority
rates. Other providers run as usual. In a fallback chain, each model that has a
priority tier uses it.

The web UI shows a **Fast** button in the composer when the selected model has
a priority tier; it reads and sets the same state as `/fast` (RPC
`chat.fast_mode`).

```
/fast          # toggle
/fast on       # enable
/fast off      # disable
/fast status   # check current state
```

Session-scoped — does not persist across gateway restarts.

### /context

In the web UI, `/context` starts with a 10×10 grid where each cell is 1% of
the model's context window, coloured by what the next request sends: system
prompt, built-in tools, MCP tools, memory files (memory, workspace and project
instruction files) and messages, with the rest as free space. The legend gives
each category in tokens and as a share of the window.

Categories are estimated from text size (about four characters per token).
Once the provider has reported a request's input tokens, messages take the
rest of that real count, so the total matches what the provider counted. With
text-mode tool calling, tool descriptions are part of the system prompt.

### /cost and /usage

Both show the current session's tokens and cost, overall and by model, priced
with the model catalog (models.dev prices). Replies from models without a
catalog price are counted but not priced. Below that, the card lists the plan
quotas and rate limits providers reported (for example a 5-hour subscription
window) and when each resets, on its own line for each
[account](provider-accounts.md). Limits are learnt from provider errors and
kept until they reset; those of an account survive a restart. A refused key or
a billing problem is not a limit: it shows on the account in **Settings ›
Models and providers**.

### /model

`/model <name>` switches the session's model. An exact id wins
(`anthropic::claude-sonnet-4-5`, or the bare `claude-sonnet-4-5`), then a
display name. Otherwise every model whose id, name or provider contains all
the words of `<name>` matches, and the preferred, then recommended, then
newest one is picked: `/model opus`, `/model sonnet`, `/model gpt 5`. `fast`
stands for the small models (Haiku, Flash, mini, nano, lite). The other
matches are listed. The web UI and channels resolve names the same way
(RPC `models.resolve`).

After the model, name one of its provider's
[accounts](provider-accounts.md) to use only that one:
`/model openai::gpt-5.6-sol work`. The web UI suggests the accounts after an
exact id, when the provider has several. `/model auto-account` goes back to Automatic.
In channels, `/model accounts` lists the accounts of the current provider and
`/model account:work` changes only the account; Telegram shows them as buttons
after you pick a model.

`/model` chooses among the models the picker shows. It skips the models
the catalog marks deprecated or retired, unless they are starred or
`providers.show_legacy_models` is on.

Without an argument, `/model` opens the model picker in the web UI and lists
providers and models on channels, where `/model N` picks by number.

The picker lists starred models first, across providers, then one section
per provider with its model count and how many are unavailable. Sections
with more than eight models start collapsed unless they hold the current
model; click a section's header to open or close it. The search field
matches every word against model names, ids and provider names, and opens
every section it finds models in.

### /effort (web UI)

`/effort` shows the reasoning effort; `/effort high` sets it, `/effort off`
clears it. The levels are `minimal`, `low`, `medium`, `high`, `xhigh` and
`max`, when the model supports reasoning.

### /insights

Show usage analytics from the metrics store. Displays LLM completions, token
counts (input/output), errors, tool executions, and per-provider breakdowns.

```
/insights       # last 30 days (default)
/insights 7     # last 7 days
/insights 90    # last 90 days
```

In the web UI, `/insights` renders a formatted markdown table inline. The same
data is available as a dashboard in **Settings › Monitoring › Statistics**, and via the
REST API at `GET /api/metrics/insights?days=N`.

### /steer

Inject guidance into an active agent run without interrupting it. The text is
seen by the LLM on its next iteration (after the current tool call completes).

```
/steer use the staging API, not production
/steer focus on security issues only
```

Only works while an agent run is active. If no run is active, returns an error.

### /queue

Queue a message for the next agent turn without interrupting the current one.
When the active run finishes, the queued message is automatically submitted.

```
/queue now write tests for what you just built
```

If no run is active, the message is sent immediately.

### /goal

Set a goal the agent keeps working toward, turn after turn, until a check
finds it met or blocked, you stop it, or the turn budget runs out.

```
/goal make the e2e suite green done when: every spec passes --turns 10
/goal --check "cargo test -p antre-sessions" fix the goal store tests
/goal pause
/goal resume
```

See [Goals](goals.md).

### /loop

Run a prompt again on an interval, or let the agent pick each delay with
`schedule_wakeup` when no interval is given.

```
/loop 10m check the deploy
/loop watch the CI run and fix what fails
/loop stop
```

See [Loops](loops.md).

### /rollback

List and restore file checkpoints created by the automatic checkpointing
system. Before every `Write`, `Edit`, or `MultiEdit` tool call, the original
file is snapshotted.

```
/rollback           # list recent turns with file changes
/rollback 1         # restore all files from turn 1
/rollback diff 1    # preview which files were changed in turn 1
```

Checkpoints are grouped by **turn** (one user message = one turn). Restoring a
turn reverts all files that were modified during that turn to their pre-turn
state.

See [Checkpoints](checkpoints.md) for details on the automatic checkpointing
system.

## Approval Management

| Command | Description |
|---------|-------------|
| `/approvals` | List pending exec approvals — **operator DMs only on channels** |
| `/approve [N]` | Approve a pending exec request — **operator DMs only on channels** |
| `/deny [N]` | Deny a pending exec request — **operator DMs only on channels** |

## Custom Commands

A Markdown file in a commands directory becomes a slash command named after
the file: `review.md` is `/review`, and `git/commit.md` in a subfolder is
`/git:commit`. The files use the same format as Claude Code's
`.claude/commands/`, so existing commands work as they are.

Antre looks in these directories, and the first one that defines a name wins:

| Directory | Shown as |
|-----------|----------|
| `.antre/commands/` in the session's project (or its worktree) | `project` |
| `.claude/commands/` in the session's project | `project` |
| `commands/` in Antre's config directory (`~/.config/antre/commands/`) | `antre` |
| `~/.claude/commands/` | `claude` |
| `commands/` of an enabled [Claude Code plugin mod](mods.md#claude-code-plugins), as `/<plugin>:<command>` | `plugin` |

Built-in commands keep their names: a `compact.md` does not replace
`/compact`. The slash menu lists custom commands after the built-in ones and
reads the directories again each time you type `/`, so new files show up
without a restart.

```markdown
---
description: Review a pull request
argument-hint: [pr-number] [priority]
model: claude-sonnet-5-5
allowed-tools: Bash(gh pr view:*), Read, Grep
---
Review pull request #$1 with priority $2. Summarize the risks first.
```

- `$ARGUMENTS` is everything typed after the command, `$1` to `$9` the
  separate words (quotes group words: `/review-pr 42 "very high"`). Without
  either, the arguments are added after the prompt so they are not lost.
- `description` is shown in the menu; without it, the first line of the
  prompt is.
- `argument-hint` is shown next to the command; a command with one is
  inserted for you to complete instead of being sent on Enter.
- `model` runs that turn with another model; the session's model does not
  change.
- `allowed-tools` limits the turn to those tools. Claude Code names are
  mapped to Antre's (`Bash` is `exec`, `WebFetch` is `web_fetch`,
  `WebSearch` is `web_search`, `Task` is `spawn_agent`); other names are
  Antre tool names and may end with `*`. A pattern such as
  `Bash(git add:*)` allows the whole tool: Antre cannot limit a command to
  some shell commands, so approvals still apply to each command. In Claude
  Code the field pre-approves tools; in Antre it restricts the turn to them.

The transcript shows the command as you typed it; the session history keeps
the expanded prompt, which is what the model received. An `@path` in a command
file is resolved like a [mention](web-chat.md#mentions); Claude Code's `!`
lines (run a shell command first) are sent as plain text.

Files over 64 KB, names with characters other than letters, digits, `-`,
`_` and `.`, and folders more than two levels deep are skipped. The web UI
uses the `commands.list` and `commands.expand` RPC methods.

## Help

| Command | Description |
|---------|-------------|
| `/help` | Show available commands, marking which need an operator |

## Command Line

The `antre` binary reads the running gateway for these commands. They use
`http://127.0.0.1:<server.port>` by default; pass `--host` for another
gateway and `--api-key` (or `ANTRE_API_KEY`) when authentication is on.

| Command | Description |
|---------|-------------|
| `antre sessions list [--all]` | List sessions, newest first (`--all` includes archived ones) |
| `antre sessions history <key> [--limit N]` | Show the last messages of a session |
| `antre sessions clear <key>` | Clear a session's history |
| `antre sessions usage [key]` | Tokens and estimated cost, for one session or all of them |
| `antre models` | List the models the gateway can use |

`list`, `history`, `usage` and `models` take `--json` to print the raw RPC payload.
