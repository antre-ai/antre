# Hooks

Hooks let you observe, modify, or block actions at key points in the agent lifecycle. Use them for auditing, policy enforcement, prompt injection filtering, notifications, and custom integrations.

Shell hooks speak the [Claude Code hook protocol](https://docs.claude.com/en/docs/claude-code/hooks):
Claude Code event names, JSON on stdin, exit code 2 to block, and Claude
decision JSON on stdout. A hook written for Claude Code works here unchanged,
as long as it subscribes to an event Antre dispatches. Hooks written for the
older Antre format are converted once on upgrade (see
[Converting older hooks](#converting-older-hooks)).

## How Hooks Work

```
┌──────────────────────────────────────────────────────────────┐
│                        Agent Loop                            │
│                                                              │
│  User Message ─→ PreModelCall ─→ LLM Provider               │
│                       │                 │                    │
│                  modify/block      PostModelCall             │
│                                         │                    │
│                                    modify/block              │
│                                         │                    │
│                                         ▼                    │
│                                  PreToolUse                  │
│                                         │                    │
│                                    modify/block              │
│                                         │                    │
│                                    Tool Execution            │
│                                         │                    │
│                                    PostToolUse               │
│                                         │                    │
│                                         ▼                    │
│                              (loop continues or)             │
│                             Response → MessageSent           │
└──────────────────────────────────────────────────────────────┘
```

## Event Types

### Modifying Events (Sequential)

These events run hooks sequentially. Hooks can modify the payload or block the action.

| Event | Description | Can Modify | Can Block |
|-------|-------------|------------|-----------|
| `UserPromptSubmit` | Before agent loop starts | yes | yes |
| `PreModelCall` | Before prompt is sent to the LLM provider | yes | yes |
| `PostModelCall` | After LLM response, before tool execution | yes | yes |
| `PreToolUse` | Before a tool executes | yes | yes |
| `PreCompact` | Before context compaction; see [Compaction hooks](#compaction-hooks) | no, adds instructions | yes |
| `MessageReceived` | When an inbound channel/UI message arrives | yes | yes |
| `MessageSending` | Before publishing the final assistant response | yes | yes |
| `ToolResultPersist` | When a tool result is persisted | yes | yes |

For `MessageReceived`, blocking aborts the turn — the user message is
not persisted, no run starts, and the reason is delivered back to the sender
via the originating channel (or broadcast as a `chat` rejection event for web
clients). To rewrite it, answer `{"hookSpecificOutput":{"updatedPayload":{"content":"..."}}}`;
the `content` string replaces the inbound text before it reaches the model or
the session store.

### Read-Only Events (Parallel)

These events run hooks in parallel for performance. They cannot modify or block.

| Event | Description |
|-------|-------------|
| `PostToolUse` | After a tool completes |
| `PostCompact` | After context is compacted |
| `Stop` | When agent loop completes |
| `MessageSent` | After logical assistant response publication (not a transport receipt) |
| `SessionStart` | When a new session begins, or goes on after a compaction |
| `SessionEnd` | When a session ends |
| `ServerStart` | When Antre starts |
| `ServerStop` | When Antre shuts down |
| `SlashCommand` | When a slash command is used |

`PreModelCall`, `PostModelCall`, `MessageReceived`, `MessageSending`,
`MessageSent`, `ToolResultPersist`, `ServerStart`, `ServerStop` and
`SlashCommand` are Antre events with no Claude Code equivalent. The older
names (`BeforeToolCall`, `AgentEnd`, `GatewayStart`, …) are still accepted in
`HOOK.md`, `antre.toml` and mod manifests; `antre config check` flags them.

### Compaction Hooks

`PreCompact` runs before a [compaction](compaction.md) starts, and before any
model is called for it.

| Field | Type | Description |
|-------|------|-------------|
| `session_id` | string | Session identifier |
| `message_count` | number | Messages the model sees before the compaction |
| `trigger` | string | `manual` (`/compact`), `auto` (the next request would cross the limit, or the conversation was [idle](compaction.md#idle-conversations)) or `reactive` (a request was too long while the agent worked) |
| `custom_instructions` | string | What was typed after `/compact`, else empty |

- **Refuse** with exit code 2 and the reason on stderr, or with
  `{"decision":"block","reason":"…"}`. `/compact` shows the reason. An automatic
  compaction is skipped, which the chat says once, and the hook is asked again
  at the next turn. The run goes on past `max_context_tokens`; when the request
  does not fit the model's window, the error of the provider shows as it is.
- **Instruct the summary** with plain text on stdout and exit code 0, or with
  `{"hookSpecificOutput":{"additionalContext":"…"}}`. The text is added to the
  instructions of the user, at most 10,000 characters for all the hooks
  together, and the rest is cut with a marker. Modes that call no model
  (`deterministic`, `recency_preserving`) ignore it. A summary prepared in
  advance is used when the hook asks the same as last time; text that changes
  at every call (a date, for instance) throws it away, and a new one is written
  while the session waits.

Any other exit code and a timeout are logged, and the compaction goes on.

`SessionStart` has a `source`: `startup` for a new session, `compact` once a
compaction is written. After a compaction, what the hook prints on stdout (same
forms and same limit) is stored as a message for the agent, which the chat shows
as "Added by a SessionStart hook". In a session a shared channel can read, the
hook runs but its output is dropped. At `startup` the output is ignored. A hook
that must only run for new sessions checks `source`.

Hooks of Claude Code plugins can name the trigger or the source in their
`matcher`; `auto` also selects `reactive`, which Claude Code does not have.

### Outbound Response Lifecycle

For model-backed chat turns (with or without tools), `MessageSending` receives
`session_id` and the final response `content`. A rewrite (`updatedPayload`) must
be an object with a string `content` field. That text is used for the final web event,
session history, channel replies, push notifications, and TTS. An empty rewrite
is allowed and suppresses channel text and voice output. Malformed modifications
and hook errors fail open, preserving the original text.

When any `MessageSending` handler is registered, assistant text and reasoning
previews are withheld, including reconnect drafts and channel text streaming.
The response is published only after the hook approves it. Without subscribers,
normal streaming is unchanged. Tool execution, tool status/results, and their
side effects are not gated by this hook. Blocking reports a response-blocked
error and suppresses the final assistant response, its history entry, and TTS;
it does not undo tools already executed or tool records already persisted.
Only response `content` is mutable here; reasoning and raw provider diagnostics
are not rewritten. This hook is not a general-purpose diagnostic-data redactor.

`MessageSent` runs once in the shared successful model-turn send path, after
channel delivery attempts, the history persistence attempt (except ephemeral
turns), and the final web broadcast. Its `content` is the approved final text.
It denotes logical publication, **not** successful delivery to every transport:
channel failures/timeouts and persistence failures are best-effort and may
already have been logged, WebSocket broadcasts do not await client receipts,
and push notifications may still be pending. It also runs for successful silent
or ephemeral responses, but not blocked, failed, or aborted turns. Explicit
`/sh` commands and other non-model command responses are outside this lifecycle.

`Stop` runs once on successful agent-loop completion, before `MessageSending`,
with the generated final `text` (before outbound rewriting), `iterations`, and
`tool_calls` totals. Both streaming and non-streaming tool runners dispatch it;
no-tools chat streaming reports `iterations: 1` and `tool_calls: 0`. Failed,
cancelled, or incomplete loops do not emit `Stop`: its payload represents a
completed result, not an error. A later outbound block does not undo `Stop`.

## Prompt Injection Filtering

The `PreModelCall` and `PostModelCall` hooks provide filtering points for prompt injection defense.

### PreModelCall

Fires before each LLM API call. The payload includes the full message array, provider name, model ID, and iteration count. Use it to:

- Scan prompts for injection patterns before they reach the LLM
- Redact PII or sensitive data from the conversation
- Add safety prefixes to system prompts
- Block requests that match known attack patterns

**Payload fields:**

| Field | Type | Description |
|-------|------|-------------|
| `session_id` | string | Session identifier |
| `provider` | string | Provider name (e.g. "openai", "anthropic") |
| `model` | string | Model ID (e.g. "gpt-5.2-codex", "qwen2.5-coder-7b-q4_k_m") |
| `messages` | array | Serialized message array (OpenAI format) |
| `tool_count` | number | Number of tool schemas sent to the LLM |
| `iteration` | number | 1-based loop iteration |

### PostModelCall

Fires after the LLM response is received but before tool calls execute. For streaming responses, this fires after the full response is accumulated (text has already been streamed to the UI) but blocking still prevents tool execution.

**Payload fields:**

| Field | Type | Description |
|-------|------|-------------|
| `session_id` | string | Session identifier |
| `provider` | string | Provider name |
| `model` | string | Model ID |
| `text` | string/null | LLM response text |
| `tool_calls` | array | Tool calls requested by the LLM |
| `input_tokens` | number | Tokens consumed by the prompt |
| `output_tokens` | number | Tokens in the response |
| `iteration` | number | 1-based loop iteration |

## Channel Provenance

`PreToolUse`, `PostToolUse`, `SessionStart`, and `MessageReceived` currently include channel provenance. The fields are optional so hooks keep working for sessions that do not originate from a channel integration.

`MessageReceived` keeps its legacy `channel` string field and adds the richer object as `channel_binding`. `PreToolUse`, `PostToolUse`, and `SessionStart` expose the same richer object as `channel`. `ToolResultPersist` has a schema field reserved for the same shape, but that event is not currently dispatched.

| Field | Type | Description |
|-------|------|-------------|
| `surface` | string/null | Runtime surface, for example `telegram`, `discord`, `web`, `cron`, `heartbeat` |
| `session_kind` | string/null | High-level source kind, usually `channel`, `web`, or `cron` |
| `channel_type` | string/null | Channel plugin type when channel-bound |
| `account_id` | string/null | Channel account identifier |
| `chat_id` | string/null | Channel chat, room, or peer identifier |
| `chat_type` | string/null | Best-effort chat classification, currently most useful for Telegram |
| `sender_id` | string/null | Reserved for future sender provenance, currently omitted |

Example `PreToolUse` stdin excerpt:

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "telegram:bot-main:-100123",
  "tool_name": "exec",
  "tool_input": {
    "command": "pwd"
  },
  "channel": {
    "surface": "telegram",
    "session_kind": "channel",
    "channel_type": "telegram",
    "account_id": "bot-main",
    "chat_id": "-100123",
    "chat_type": "channel_or_supergroup"
  }
}
```

### Example: Block Suspicious Tool Calls

```bash
#!/bin/bash
# filter-injection.sh — subscribe to PostModelCall
payload=$(cat)
event=$(echo "$payload" | jq -r '.hook_event_name')

if [ "$event" = "PostModelCall" ]; then
    # Check if tool calls contain suspicious patterns
    tool_names=$(echo "$payload" | jq -r '.tool_calls[].name')

    for name in $tool_names; do
        # Block unexpected tool calls that might come from injection
        case "$name" in
            exec|bash|shell)
                text=$(echo "$payload" | jq -r '.text // ""')
                if echo "$text" | grep -qi "ignore previous\|disregard\|new instructions"; then
                    echo "Blocked suspicious tool call after potential injection" >&2
                    exit 2
                fi
                ;;
        esac
    done
fi

exit 0
```

### Example: External Proxy Filter

```bash
#!/bin/bash
# proxy-filter.sh — subscribe to PreModelCall
payload=$(cat)

# Send to an external moderation API
result=$(echo "$payload" | curl -s -X POST \
  -H "Content-Type: application/json" \
  -d @- \
  "$MODERATION_API_URL/check")

# Block if the API flags it
if echo "$result" | jq -e '.flagged' > /dev/null 2>&1; then
    reason=$(echo "$result" | jq -r '.reason // "content policy violation"')
    echo "$reason" >&2
    exit 2
fi

exit 0
```

## Creating a Hook

### 1. Create the Hook Directory

```bash
mkdir -p ~/.antre/hooks/my-hook
```

### 2. Create HOOK.md

```markdown
+++
name = "my-hook"
description = "Logs all tool calls to a file"
events = ["PreToolUse", "PostToolUse"]
command = "./handler.sh"
timeout = 5

[requires]
os = ["darwin", "linux"]
bins = ["jq"]
env = ["LOG_FILE"]
+++

# My Hook

This hook logs all tool calls for auditing purposes.
```

### 3. Create the Handler Script

```bash
#!/bin/bash
# handler.sh

# Read event payload from stdin
payload=$(cat)

# Extract event type
event=$(echo "$payload" | jq -r '.hook_event_name')

# Log to file
echo "$(date -Iseconds) $event: $payload" >> "$LOG_FILE"

# Exit 0 to continue (don't block)
exit 0
```

### 4. Make it Executable

```bash
chmod +x ~/.antre/hooks/my-hook/handler.sh
```

## Shell Hook Protocol

Hooks communicate via stdin/stdout and exit codes, as in Claude Code.

### Input

The event is passed as JSON on stdin. Every event carries `hook_event_name`
and `session_id`; tool events carry `tool_name`, `tool_input` and (after the
call) `tool_response`. Antre-specific fields (`provider`, `messages`,
`content`, `channel`, …) keep their own names:

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "abc123",
  "tool_name": "exec",
  "tool_input": {
    "command": "ls -la"
  },
  "channel": {
    "surface": "telegram",
    "session_kind": "channel",
    "channel_type": "telegram",
    "account_id": "bot-main",
    "chat_id": "-100123",
    "chat_type": "channel_or_supergroup"
  }
}
```

Tool names are Antre's (`exec`, `write_file`, …), not Claude Code's (`Bash`,
`Write`, …).

### Output

| Exit Code | Stdout | Result |
|-----------|--------|--------|
| `0` | (empty, plain text or unknown JSON) | Continue normally |
| `0` | plain text, or `{"hookSpecificOutput":{"additionalContext":"…"}}`, on `PreCompact` and `SessionStart` | Text for the model; see [Compaction hooks](#compaction-hooks) |
| `0` | `{"decision":"block","reason":"…"}` | Block |
| `0` | `{"continue":false,"stopReason":"…"}` | Block |
| `0` | `{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"…"}}` | Block |
| `0` | `{"hookSpecificOutput":{"updatedInput":{…}}}` | Replace the tool input (`PreToolUse`) |
| `0` | `{"hookSpecificOutput":{"updatedPayload":{…}}}` | Replace the event's mutable data (Antre extension) |
| `2` | — | Block (stderr = reason) |
| other | — | Error (logged, counts toward the circuit breaker; the action proceeds) |

`updatedPayload` replaces the event-specific mutable part of the payload:
`{"content": "…"}` for `MessageReceived` and `MessageSending`, the new tool
result for `ToolResultPersist`, the message array for `PreModelCall`. Blocks
and rewrites are ignored on read-only events.

### Example: Modify Tool Arguments

```bash
#!/bin/bash
payload=$(cat)
tool=$(echo "$payload" | jq -r '.tool_name')

if [ "$tool" = "exec" ]; then
    # Add safety flag to shell commands executed by the exec tool
    echo "$payload" | jq '{hookSpecificOutput: {updatedInput: (.tool_input | .command = "set -e; " + .command)}}'
fi

exit 0
```

### Example: Block Dangerous Commands

```bash
#!/bin/bash
payload=$(cat)
command=$(echo "$payload" | jq -r '.tool_input.command // ""')

# Block rm -rf /
if echo "$command" | grep -qE 'rm\s+-rf\s+/'; then
    echo "Blocked dangerous rm command" >&2
    exit 2
fi

exit 0
```

## Converting older hooks

Before Antre adopted the Claude Code protocol, shell hooks blocked with exit
code 1, rewrote payloads with `{"action":"modify","data":…}` and received the
payload with Antre field names (`event`, `session_key`, `arguments`,
`result`). On the first start after the upgrade, Antre converts every
`HOOK.md` under `~/.antre/hooks/` and `~/.antre/.antre/hooks/` once:

- event names in `events` are rewritten to the Claude names, and a
  `protocol` line is removed;
- a hook with a `command` gets a comment at the top of its frontmatter
  recording the conversion;
- a hook with a `command` that subscribes to an event able to block or modify
  is **disabled**, because a guard that still exits 1 would no longer block.
  Update its handler to the protocol above, then enable it on the Hooks page;
- `antre.toml` hooks are not rewritten, but those subscribed to such events
  are disabled the same way.

With content pinning on, a converted hook that was approved stays approved:
the conversion is not treated as an outside edit. Each conversion is logged as
a warning. Antre records that the conversion ran
in `~/.antre/hooks/.claude-hook-protocol`; delete that file to run it again.
Handler scripts are never edited.

## Content pinning

Shell hooks run with your permissions. When the mod runtime is enabled
(`[mods] pin_shell_hooks = true`, the default), Antre records a hash of each
hook folder:

- the first time it starts with mods, every existing hook is pinned as
  *migrated* and keeps running;
- a hook whose folder content changes later, or a hook folder that appears
  later, is listed with `needs_approval` (`changed`, `new`) and does not run;
- enabling the hook from the Hooks page (`hooks.enable`) or saving it from
  the editor (`hooks.save`) approves its current content.

See [Mods](mods.md) for WASM hooks, which run sandboxed and need no pinning.

## Hook Discovery

Hooks are discovered from `HOOK.md` files and `antre.toml` config entries:

1. **Project-local**: `<workspace>/.antre/hooks/<name>/HOOK.md`
2. **User-global**: `~/.antre/hooks/<name>/HOOK.md`

Project-local hooks take precedence over global hooks with the same name. If a hook declared in
`antre.toml` has the same name as a filesystem hook, the filesystem hook takes precedence and the
config hook is skipped to avoid running the same hook twice. Config hooks appear with source
`config` in the hooks UI/status output.

## Configuration in antre.toml

You can also define hooks directly in the config file:

```toml
[hooks]
[[hooks.hooks]]
name = "audit-log"
command = "./hooks/audit.sh"
events = ["PreToolUse", "PostToolUse"]
timeout = 5

[[hooks.hooks]]
name = "llm-filter"
command = "./hooks/filter-injection.sh"
events = ["PreModelCall", "PostModelCall"]
timeout = 10

[[hooks.hooks]]
name = "notify-slack"
command = "./hooks/slack-notify.sh"
events = ["SessionEnd"]
env = { SLACK_WEBHOOK_URL = "https://hooks.slack.com/..." }
```

## Eligibility Requirements

Hooks can declare requirements that must be met:

```toml
[requires]
os = ["darwin", "linux"]       # Only run on these OSes
bins = ["jq", "curl"]          # Required binaries in PATH
env = ["SLACK_WEBHOOK_URL"]    # Required environment variables
```

If requirements aren't met, the hook is skipped (not an error).

## Circuit Breaker

Hooks that fail repeatedly are automatically disabled:

- **Threshold**: 3 consecutive failures
- **Cooldown**: 60 seconds
- **Recovery**: Auto-re-enabled after cooldown

This prevents a broken hook from blocking all operations.

### Broken Hooks

A hook whose command runs a script by path (`./handler.sh`,
`bash scripts/guard.py`, `${CLAUDE_PLUGIN_ROOT}/hooks/check.sh`) that does
not exist is not loaded. The Hooks page marks it **Broken** and names the
missing script.

A hook whose command cannot run at all (the shell exits 126 or 127: not
found or not executable) is stopped for good instead of being retried after
the cooldown. The Hooks page shows why. Fix the hook, then reload hooks or
restart Antre to run it again.

## CLI Commands

```bash
# List all discovered hooks
antre hooks list

# List only eligible hooks (requirements met)
antre hooks list --eligible

# Output as JSON
antre hooks list --json

# Show details for a specific hook
antre hooks info my-hook
```

## Bundled Hooks

Antre includes several built-in hooks:

## Workspace Context Files

Antre supports several workspace markdown files in `data_dir`.

### BOOT.md

`BOOT.md` is loaded per session and injected into the system prompt as startup context.

Best use is for short, explicit startup tasks (health checks, reminders,
"send one startup message", etc.). If the file is missing or empty, nothing is injected.

Agent-specific overrides are supported: place `BOOT.md` in `agents/<id>/BOOT.md`.

### TOOLS.md

`TOOLS.md` is loaded as a workspace context file in the system prompt.

Best use is to combine:

- **Local notes**: environment-specific facts (hosts, device names, channel aliases)
- **Policy constraints**: "prefer read-only tools first", "never run X on startup", etc.

If `TOOLS.md` is empty or missing, it is not injected.

### AGENTS.md (workspace)

Antre also supports a workspace-level `AGENTS.md` in `data_dir`.

This is separate from project `AGENTS.md`/`CLAUDE.md` discovery. Use workspace
`AGENTS.md` for global instructions that should apply across projects in this workspace.

### session-memory

Saves session context when you use the `/new` command, preserving important information for future sessions.

### command-logger

Logs all `SlashCommand` events to a JSONL file for auditing.

## Example Hooks

### Recommended: Destructive Command Guard (dcg)

[dcg](https://github.com/Dicklesworthstone/destructive_command_guard) is an
external tool that scans shell commands against 49+ destructive pattern
categories, including heredoc/inline-script scanning, database, cloud, and
infrastructure patterns.

**Install:**

Pin to a released tag and verify the script's SHA-256 before executing it —
never pipe an unpinned `curl | bash` from `main`. Check the project's
[releases page](https://github.com/Dicklesworthstone/destructive_command_guard/releases)
for the latest tag and expected checksum.

```bash
DCG_VERSION="v0.4.0"
DCG_SHA256="2cd1287c30cc7bfca3ec6e45a3a474e9bb8f8586dfe83d78db0d6c3a25f3b55c"
curl -fsSL "https://raw.githubusercontent.com/Dicklesworthstone/destructive_command_guard/${DCG_VERSION}/install.sh" -o /tmp/dcg-install.sh
echo "${DCG_SHA256}  /tmp/dcg-install.sh" | shasum -a 256 -c - && bash /tmp/dcg-install.sh
rm /tmp/dcg-install.sh
```

Alternatively, review the script first and only then execute it:

```bash
curl -fsSL "https://raw.githubusercontent.com/Dicklesworthstone/destructive_command_guard/v0.4.0/install.sh" -o /tmp/dcg-install.sh
less /tmp/dcg-install.sh   # review before running
bash /tmp/dcg-install.sh && rm /tmp/dcg-install.sh
```

**Hook setup:**

Copy the bundled hook example to your hooks directory:

```bash
cp -r examples/hooks/dcg-guard ~/.antre/hooks/dcg-guard
chmod +x ~/.antre/hooks/dcg-guard/handler.sh
```

The hook subscribes to `PreToolUse`, passes exec commands to dcg, and blocks
any command that dcg denies, could not check, or fails on. It runs on the host,
also for commands that execute in the sandbox. See
`examples/hooks/dcg-guard/HOOK.md` for details.

> **Note:** dcg complements but does not replace the built-in dangerous command
> blocklist, sandbox isolation, or the approval system. Use it as an additional
> defense layer with broader pattern coverage.

### Slack Notification on Session End

```bash
#!/bin/bash
# slack-notify.sh
payload=$(cat)
session_key=$(echo "$payload" | jq -r '.session_id')

curl -X POST "$SLACK_WEBHOOK_URL" \
  -H 'Content-Type: application/json' \
  -d "{\"text\":\"Session $session_key ended\"}"

exit 0
```

### Redact Secrets from Tool Arguments

```bash
#!/bin/bash
# redact-secrets.sh
payload=$(cat)

# Redact secrets from exec-tool command arguments before execution
command=$(echo "$payload" | jq -r '.tool_input.command // ""')
redacted=$(printf '%s' "$command" | sed -E '
  s/sk-[a-zA-Z0-9]{32,}/[REDACTED]/g
  s/ghp_[a-zA-Z0-9]{36}/[REDACTED]/g
  s/password=[^&[:space:]]+/password=[REDACTED]/g
')

echo "$payload" | jq --arg command "$redacted" '{hookSpecificOutput: {updatedInput: (.tool_input | .command = $command)}}'
exit 0
```

### Block File Writes Outside Project

```bash
#!/bin/bash
# sandbox-writes.sh
payload=$(cat)
tool=$(echo "$payload" | jq -r '.tool_name')

if [ "$tool" = "write_file" ]; then
    path=$(echo "$payload" | jq -r '.tool_input.path')

    # Only allow writes under current project
    if [[ ! "$path" =~ ^/workspace/ ]]; then
        echo "File writes only allowed in /workspace" >&2
        exit 2
    fi
fi

exit 0
```

## Best Practices

1. **Keep hooks fast** — Set appropriate timeouts (default: 5s)
2. **Handle errors gracefully** — Use `exit 0` unless you want to block (`exit 2`); any other code is reported as a hook error
3. **Log for debugging** — Write to a log file, not stdout
4. **Test locally first** — Pipe sample JSON through your script
5. **Use jq for JSON** — It's reliable and fast for parsing
6. **Layer defenses** — Use `PreModelCall` for input filtering and `PostModelCall` for output filtering
