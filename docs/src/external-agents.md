# External Agents

Antre can bind a chat session to an external CLI coding agent. When a session is bound, `chat.send` persists the user turn in Antre, sends the prompt and recent session context to the external process, streams the CLI output back to the web UI, and persists the assistant response.

ACP, the Agent Client Protocol, is a JSON-RPC protocol for connecting editor or coding agents to a host application. Antre can run ACP-compatible command-line agents as external agents, route their permission prompts through Antre approvals, and show them alongside provider-backed models in the chat composer selector as `ACP: <agent>`. The canonical ACP agent catalog is https://agentclientprotocol.com/get-started/agents.

Supported agent kinds:

| Kind | Default command | Notes |
|------|-----------------|-------|
| `claude-code` | `claude -p --output-format json` | Print mode with `session_id` capture; later turns add `--resume <id>`. |
| `codex` | `codex app-server` | Persistent app-server process; Antre reuses the Codex `threadId` across turns. |
| `acp` | `acp` | Persistent ACP JSON-RPC stdio session configured by `[external_agents.agents.acp]`. |
| `acp-copilot` | `copilot --acp` | Named ACP session shown as `ACP: Copilot` in the chat model selector. |
| `acp-codex` | `codex-acp` | Codex via Zed's ACP adapter, shown as `ACP: Codex`. |
| `acp-claude` | `claude-agent-acp` | Claude Agent SDK via https://github.com/agentclientprotocol/claude-agent-acp, shown as `ACP: Claude`. |
| `acp-pi` | `pi-acp` | Pi via the `pi-acp` adapter, shown as `ACP: Pi`. |
| `acp-opencode` | `opencode acp` | Named ACP session shown as `ACP: opencode` in the chat model selector. |
| `acp-gemini` | `gemini --experimental-acp` | Named ACP session shown as `ACP: Gemini` in the chat model selector. |
| `acp-augment` | `auggie --acp` | Augment/Auggie ACP mode. |
| `acp-kiro` | `kiro-cli acp` | Kiro CLI ACP mode. |
| `acp-openclaw` | `openclaw acp` | OpenClaw ACP bridge. |
| `acp-openhands` | `openhands acp` | OpenHands CLI ACP mode. |
| `acp-kimi` | `kimi acp` | Kimi CLI ACP mode. |
| `acp-minimax-code` | `mcode acp` | MiniMax Code ACP mode. |
| `acp-stakpak` | `stakpak acp` | Stakpak ACP mode. |
| `acp-fast-agent` | `fast-agent-acp` | fast-agent ACP server. |

## Default ACP detection

External agent discovery is enabled by default. On startup, Antre checks for the built-in ACP agent commands on `$PATH`:

| Selector label | Config key | Command checked |
|----------------|------------|-----------------|
| `ACP: Copilot` | `acp-copilot` | `copilot --acp` |
| `ACP: Codex` | `acp-codex` | `codex-acp` |
| `ACP: Claude` | `acp-claude` | `claude-agent-acp` |
| `ACP: Pi` | `acp-pi` | `pi-acp` |
| `ACP: opencode` | `acp-opencode` | `opencode acp` |
| `ACP: Gemini` | `acp-gemini` | `gemini --experimental-acp` |
| `ACP: Augment` | `acp-augment` | `auggie --acp` |
| `ACP: Kiro` | `acp-kiro` | `kiro-cli acp` |
| `ACP: OpenClaw` | `acp-openclaw` | `openclaw acp` |
| `ACP: OpenHands` | `acp-openhands` | `openhands acp` |
| `ACP: Kimi` | `acp-kimi` | `kimi acp` |
| `ACP: MiniMax Code` | `acp-minimax-code` | `mcode acp` |
| `ACP: Stakpak` | `acp-stakpak` | `stakpak acp` |
| `ACP: fast-agent` | `acp-fast-agent` | `fast-agent-acp` |

Installed ACP agents appear automatically alongside normal models in each chat session's composer selector. Missing commands are hidden, so a fresh install with no ACP agents available continues to show only provider-backed models.

Default detection only checks whether the named command exists on Antre' `$PATH`; it does not verify the binary publisher or installation source. Only install ACP agents from trusted sources, keep untrusted directories out of the service `$PATH`, and use explicit `binary = "/absolute/path/to/agent"` overrides when you want to pin the executable Antre may launch after a user selects that agent for a session.

If you want to disable all external agent discovery, set:

```toml
[external_agents]
enabled = false
```

After changing `antre.toml`, restart Antre so the gateway reloads the external agent registry.

## Add ACP agents

Use the named ACP keys when you need to override the auto-detected defaults. Each entry can override the executable path, startup args, environment variables, working directory, timeout, and tmux behavior.

```toml
[external_agents]
enabled = true

[external_agents.agents.acp-copilot]
binary = "copilot"                  # or an absolute path
args = ["--acp"]

[external_agents.agents.acp-codex]
binary = "codex-acp"
args = []

[external_agents.agents.acp-claude]
binary = "claude-agent-acp"          # npm package: @agentclientprotocol/claude-agent-acp
args = []

[external_agents.agents.acp-pi]
binary = "pi-acp"
args = []

[external_agents.agents.acp-opencode]
binary = "opencode"
args = ["acp"]

[external_agents.agents.acp-gemini]
binary = "gemini"
args = ["--experimental-acp"]

[external_agents.agents.acp-augment]
binary = "auggie"
args = ["--acp"]

[external_agents.agents.acp-kiro]
binary = "kiro-cli"
args = ["acp"]

[external_agents.agents.acp-openclaw]
binary = "openclaw"
args = ["acp"]

[external_agents.agents.acp-openhands]
binary = "openhands"
args = ["acp"]

[external_agents.agents.acp-kimi]
binary = "kimi"
args = ["acp"]

[external_agents.agents.acp-minimax-code]
binary = "mcode"
args = ["acp"]

[external_agents.agents.acp-stakpak]
binary = "stakpak"
args = ["acp"]

[external_agents.agents.acp-fast-agent]
binary = "fast-agent-acp"
args = []
```

Claude ACP support is not provided by plain `claude`; Antre detects the separate `claude-agent-acp` adapter binary. Install it from the upstream package/repository and ensure that binary is on the Antre service `$PATH`, or set `binary = "/absolute/path/to/claude-agent-acp"`.

MiniMax Code is available as the `@minimax-ai/code` npm package. Once its `mcode` binary is on the Antre service `$PATH`, Antre detects it automatically and launches `mcode acp` when selected.

Cursor CLI supports ACP with `agent acp`, but Antre does not auto-detect it because `agent` is a generic executable name that can collide with unrelated tools. Configure Cursor manually with the generic `acp` entry and an absolute `binary` path if you want to use it.

For advanced/manual ACP servers that are not one of the named options, use the generic `acp` kind:

```toml
[external_agents]
enabled = true

[external_agents.agents.acp]
binary = "/path/to/acp-agent"
args = ["--stdio"]
```

You can pass additional environment variables to an ACP agent without putting them in the global process environment:

```toml
[external_agents.agents.acp-copilot]
binary = "/opt/acp/copilot-agent"
working_dir = "/srv/my-project"
timeout_secs = 300

[external_agents.agents.acp-copilot.env]
COPILOT_AGENT_MODE = "workspace"
```

## Add any ACP agent from the web UI

**Settings › Agents › Coding agents** lists every built-in agent with its install state and any ACP agent you added. **Add a coding agent** takes a name, the launch command (an absolute path or a name on `$PATH`) and its arguments, one per line. Antre saves the entry in `antre.toml`:

```toml
[external_agents.custom.my-agent]
name = "My agent"
command = "/usr/local/bin/my-agent"
args = ["--acp"]
working_dir = "/srv/my-project"   # optional

[external_agents.custom.my-agent.env]
MY_AGENT_TOKEN = "..."            # optional
```

The key (`my-agent`) is derived from the name and identifies the agent in sessions. Removing an agent leaves its sessions in place; they cannot run until an agent with the same key is added again. Adding and removing agents needs the `operator.admin` scope, because the command runs on the gateway host.

## Add native CLI agents

Antre also supports native, non-ACP external agent integrations:

```toml
[external_agents]
enabled = true

[external_agents.agents.claude-code]
binary = "claude"
timeout_secs = 300

[external_agents.agents.codex]
binary = "codex"
```

## Start, resume and filter agent sessions

From **Settings › Agents › Coding agents**:

- **New session** opens a chat bound to that agent.
- **Resume…**, in the menu of the row, asks the agent for its earlier sessions (ACP `session/list`). Picking one opens a new chat bound to it: Antre loads it with `session/load`, copies the turns the agent replays into the chat (only when the chat is empty), and the agent continues from there. Agents that do not advertise `loadSession` or a session list show an explanation instead.

The session list shows the agent's name on every session bound to an external agent. Once one exists, chips above the list filter by agent: **All**, **Antre** (sessions on Antre's own agent), or one agent. The choice is remembered in the browser.

A bound session keeps its agent session id. After a gateway restart, or when the idle process was stopped, the next turn reloads that session (`session/load`) when the agent supports it, so the agent keeps its own context.

## Same chat for every agent

ACP agents stream into the chat as they work:

- Tool calls become the same cards as Antre's tools. Edits (`kind: edit`) show their diff with an Edit, Write or MultiEdit card; commands (`kind: execute`) show an exec card with their output and exit code; reads, searches and fetches use the Read, Grep and web fetch cards. Other tools show the agent's title and raw input.
- Plans (`session/update` with `plan`) appear as the task checklist; each update replaces the previous state.
- Agent stderr goes to the gateway debug log (`antre_external_agents::acp_stderr`), not into the chat.

Tool calls and plans are stored as `tool_result` entries, so a reloaded session shows the same cards.

## Select an ACP agent for a session

The model selector below the chat text field includes installed ACP agents, labeled with the protocol and agent name, such as `ACP: Copilot`. Selecting an ACP entry binds that chat session to the external agent. Select any normal model in the same menu to unbind the ACP agent and return the session to the provider-backed Antre agent.

Binding is per session. You can bind one chat session to `ACP: Copilot`, another to `ACP: Claude`, and leave other sessions on the normal Antre agent.

Antre keeps live external sessions in memory while the gateway process is running. Binding, unbinding, clearing, resetting, deleting, or clearing all sessions shuts down the matching live external process. Persisted external session IDs are stored in session metadata for UI/status visibility and for runtimes that can resume from their own IDs.

## ACP permissions and capabilities

ACP agents can ask Antre for permission before running tools. Each request goes through the same approval queue as Antre's own tools: when the session uses the [auto permission mode](isolation-and-approvals.md#auto-permission-mode), the reviewer may allow it directly; otherwise the approval card shows the agent's tool title and target (for example `Edit notes.md: /repo/notes.md`), and a bound channel gets the usual approval prompt. **Allow once** and **Always allow** both select the agent's allow option for that call (Antre does not keep a standing rule for agent actions); **Deny** or a timeout selects its reject option.

Antre advertises ACP file-system and terminal capabilities to agents. File reads and writes are handled through the ACP client bridge. Terminal requests are supported by the ACP bridge but run inside the Antre gateway environment, so configure `working_dir` and environment variables deliberately.

Antre speaks ACP protocol version 1. A permission prompt, file access or terminal command is answered in a task of its own, so an approval waiting on you does not hold up the agent's streamed updates. At most 256 such requests run at once; JSON-RPC frames over 16 MiB, or more than 16 MiB of messages the agent does not read, end the session.

## Troubleshooting ACP agents

- If an ACP agent does not appear in the selector, confirm `[external_agents] enabled = true`, restart Antre, and verify the configured `binary` exists on `$PATH` or is an absolute path.
- If an ACP entry appears as unavailable, run the configured command manually from the same shell or service environment that starts Antre.
- If the wrong ACP agent is bound, use the selector below the chat text field and choose the desired `ACP: <agent>` entry; choose a normal model to unbind.
- If the agent needs project-local context, set `working_dir` in that agent's config entry.

Current limitations:

- Claude Code persistence uses print-mode `--resume`; it does not yet keep an interactive PTY alive.
- Live external processes are not kept across a gateway restart; the next turn starts the agent again and reloads its session when the agent supports `session/load`.
- Resuming imports the text of the replayed turns; tool calls replayed by the agent are not imported.
