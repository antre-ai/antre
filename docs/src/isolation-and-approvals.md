# Isolation and Approvals

This page gathers in one place everything that limits what the agent can do:
where each kind of action runs, which checks it goes through, and when you
are asked to approve something. The detailed pages are linked from each
section.

## In short

- **Which tools the agent gets** is decided first. Name-based
  [tool policies](tool-policy.md) can remove tools, and guests in channels and
  webhooks get no tools at all unless you lift that ceiling.
- **Shell commands** run in a sandbox by default (`mode = "all"`). With a
  real sandbox (a container, a VM, WASM, or the macOS/Linux OS sandbox), they
  run **without asking**. If no sandbox is available, Antre falls back to the
  "restricted host" (your machine with a cleaned environment), and every
  command that is not obviously harmless **asks for approval**.
- **A few commands always ask**, even when approvals are off: `rm -rf /`,
  `mkfs`, fork bombs, `LD_PRELOAD=` prefixes, and so on.
- **The sandbox network** goes through a filtering proxy that logs every
  connection. With no domain list configured (the default), everything is
  allowed and recorded.
- **MCP servers** run with your user's rights (stdio) or are reached over
  HTTP. By default they are `trusted`: their tools run without asking. Mark a
  server `ask` or `untrusted` to approve each call.
- **Mods** run as WebAssembly with only the capabilities you approved.
- **Designs, artifacts and MCP Apps** render in sandboxed iframes on a
  separate origin, with no network.
- **Approvals show up** in the web UI as cards. In channels, operators answer
  with `/approve N` / `/deny N`. With no answer after 2 minutes, the action is
  refused.

```mermaid
flowchart TB
    subgraph Gate["Which tools exist for this turn"]
        Aud["Audience ceiling<br/>(guests, groups, webhooks: none)"] --> Pol["Tool policy layers<br/>(deny always wins)"]
    end
    Gate --> Exec["exec: sandbox or host"]
    Gate --> FS["Read / Write / Edit"]
    Gate --> Browser["browser"]
    Gate --> MCP["MCP tools"]
    Gate --> Mods["Mod tools (WASM)"]
    Gate --> Web["web_fetch / web_search"]
    Exec --> ExecAppr{"Runs on the host?"}
    ExecAppr -- yes --> Ask1["Exec approval rules"]
    ExecAppr -- "no (real sandbox)" --> Run1["Runs, network via proxy"]
    MCP --> Tier{"Server trust"}
    Tier -- trusted --> Run2["Runs"]
    Tier -- "ask / untrusted" --> Ask2["Approval per call"]
    FS --> FSAppr{"tools.fs.require_approval"}
    FSAppr -- "false (default)" --> Run3["Runs"]
    FSAppr -- true --> Ask3["Approval per write"]
```

## Where actions run

### Shell commands (`exec`)

`exec` picks a place to run in this order:

1. **A remote node** when the call names one (`node`) or a default node is
   set and connected. The command is sent to `antre node` on that machine.
2. **The session's sandbox** when the session is sandboxed. With the default
   `[tools.exec.sandbox] mode = "all"`, every session is. `"non-main"`
   sandboxes every session except `main`. `"off"` sandboxes none, but a
   session can still turn its sandbox on.
3. **The host** otherwise.

```mermaid
flowchart TD
    Call["exec call"] --> Node{"Node requested or default node set,<br/>and a node is connected?"}
    Node -- yes --> Remote["Remote node<br/>(only programs the node owner allowed,<br/>inside its working directory)"]
    Node -- no --> Sbx{"Session sandboxed?<br/>(mode = all by default)"}
    Sbx -- no --> Host["Host, as your user"]
    Sbx -- yes --> Backend{"Backend"}
    Backend --> C["Container / VM<br/>Apple Container, Podman, Docker,<br/>Firecracker, Vercel, Daytona"]
    Backend --> OS["OS sandbox<br/>Seatbelt (macOS), bubblewrap (Linux),<br/>bubblewrap in WSL 2 or AppContainer (Windows)"]
    Backend --> W["WASM (Wasmtime + WASI)"]
    Backend --> RH["restricted-host / cgroup<br/>(host, cleaned env, rlimits)"]
```

**Backend choice.** `backend = "auto"` (the default) picks the first
available of:

1. Apple Container (macOS);
2. Podman;
3. Docker;
4. Vercel or Daytona, if an API key is set;
5. the OS sandbox;
6. restricted-host.

An explicit backend that cannot start (for example `"os"` on a host without
bubblewrap) falls back to restricted-host.

| Backend | Isolation | Runs on the host's files? | Approval needed? |
|---|---|---|---|
| Apple Container, Podman, Docker | separate filesystem, `--cap-drop ALL`, `no-new-privileges`, read-only root for prebuilt images | no (workspace mounted read-only by default) | no |
| Firecracker, Vercel, Daytona | VM or remote machine | no | no |
| WASM | Wasmtime with WASI, fuel and memory limits | no | no |
| OS sandbox (Seatbelt, bubblewrap, WSL 2, AppContainer) | kernel policy: system read-only, writes only to the sandbox home, temp and writable workspace, user home and Antre secrets hidden | yes (host paths stay valid) | no |
| restricted-host, cgroup | cleaned environment and resource limits only | yes | **yes** |
| no sandbox | none | yes | **yes** |

The rule in the code (`crates/tools/src/exec.rs`): a command needs the exec
approval check unless the session is sandboxed **and** the backend provides
filesystem isolation. Remote node commands always go through the check.

**Sandbox network** (`[tools.exec.sandbox] network`):

| Value | Containers | Seatbelt | bubblewrap | WSL 2 | AppContainer |
|---|---|---|---|---|---|
| `"blocked"` | no network | no network | no network | no network | no network |
| `"trusted"` (default) | only through the egress proxy | only TCP to the proxy on loopback | only the proxy, through a relay into the sandbox's network namespace | no network (fails closed) | no network (fails closed) |
| `"bypass"` | unrestricted, not logged | unrestricted IP | host network | WSL VM network | internet and local network, not the host loopback |

With `"trusted"`, every connection goes through a local proxy that writes the
[network audit log](trusted-network.md#network-audit). `web_fetch` also goes
through it. The proxy's decision:

- `trusted_domains` empty (the default): **allow everything**, log only;
- domain in `trusted_domains`: allow;
- any other domain: wait for an approval for 30 seconds, then refuse.
  **No screen or RPC answers these requests yet**, so in practice an unknown
  domain is refused after 30 seconds.

Only `"blocked"`, `"trusted"` and `"bypass"` are recognised. Any other value,
including `"open"`, means `"trusted"`. An empty value with the legacy
`no_network = true` means `"blocked"`.

**Remote nodes.** A node is paired by approving its key fingerprint (pairing
is closed by default). On the node, nothing runs until its owner allows
programs with `--allow-program`, and commands stay inside its working
directory. See [Nodes](nodes.md).

### File tools (Read, Write, Edit, Glob, Grep)

In a sandboxed session they act inside the sandbox. Otherwise they act on the
host, limited by `[tools.fs] allow_paths` / `deny_paths` (empty means
everywhere). Writes ask for approval only with `require_approval = true`.
That is off by default, and commented out in the generated config.

### Browser

The browser follows the session: in a sandboxed session Chrome runs in a
container (`sandbox_image`), otherwise on the host with your network and
files. `[tools.browser] allowed_domains` limits navigation. Browser actions
have no approval step. See [Browser Automation](browser-automation.md).

### Web fetch and search

`web_fetch` refuses loopback, private, link-local and CGNAT addresses (SSRF
protection) and goes through the egress proxy in `"trusted"` mode.
`web_search` calls the configured search provider. With `calc`, they are the
only built-in tools registered for the public audience, so they are the only
ones a guest or webhook can get without lifting the trusted-audience ceiling.

### MCP servers

| Transport | Where it runs |
|---|---|
| `stdio` (default) | a child process on the host, as your user, **not sandboxed**. It inherits Antre's environment plus the `env` you set. |
| `streamable-http`, `sse` | elsewhere; Antre only sends requests (with OAuth when the server asks for it) |

The [trust tier](mcp.md#trust-tiers) of each server decides what it can do:

| | `trusted` (default) | `ask` | `untrusted` |
|---|---|---|---|
| Tool calls | run directly | you approve each call | you approve each call |
| Tool results | as returned | as returned | wrapped as untrusted data |
| Sampling (server asks your model) | only if `sampling.enabled` (off by default) | if enabled, approved per request | never |
| Elicitation (server asks you a question) | yes | yes | declined |
| Roots (folders it may see) | workspace and all projects | workspace and all projects | none |

There is no per-tool trust setting: the tier applies to all tools of a
server. A tool call that needs approval when no approval flow is available
(a cron job, for example) is refused.

### Mods

Mods run as WebAssembly components inside the daemon. A mod declares
capabilities (hooks it observes or intercepts, `net:<host>`, storage). It is
installed **disabled**, and nothing runs until a person approves that exact
set. The agent, channels and schedules can never grant capabilities. An
update that asks for more stays pending while the old version keeps running.
Every host call is checked again at run time, and fuel, memory and time
limits apply. See [Mods](mods.md).

### Designs, artifacts and MCP Apps

Agent-built HTML is served from a **separate render origin** (its own port),
with a CSP `sandbox allow-scripts` and no `allow-same-origin`. The page gets
an opaque origin, so it cannot read cookies or call the API. It also has no
network: no `fetch`, WebSocket or remote assets. MCP App views can declare
`https://` origins for their own view only. MCP Apps are advertised to
servers only with `mcp.apps_enabled = true` (off by default). A view can
ask the host for three things only: call a tool of its own server (always
through the approval card), open an http(s) link after a confirmation that
shows the full URL, and put text in the composer without sending it. See
[Canvas](canvas.md#mcp-apps-host).

### Channels and webhooks

Who is talking matters before any tool runs:

- **Operators** (the account's `operators` list) in a proven direct chat get
  the tools left by the policy layers.
- **Guests, groups and unknown chat kinds** get **no tools** by default. An
  account can lift this with `untrusted_audience = "trusted"` and
  `untrusted_tools = "policy"` (both are needed for MCP tools).
- **Webhooks** get no tools unless they opt into public tools.
- `/sh`, shell mode, `/approve` and `/update` are reserved for operators.

See [Tool Policy](tool-policy.md#layer-4--per-channel-chat-type).

## Approval and policy layers

| Layer | What it decides | Default | Who answers |
|---|---|---|---|
| Audience ceiling | which tools exist for guests, groups, webhooks | none for them | configuration |
| [Tool policy](tool-policy.md) (global, provider, agent preset, chat type, sender, sandbox) | allow/deny by tool name, deny always wins | everything allowed | configuration |
| [Hooks](hooks.md) `PreToolUse` | can modify or block any tool call | none installed | your hook |
| Exec approvals | whether a host command runs | `on-miss` + `allowlist` | you, per command |
| File write approval | whether Write/Edit runs | off | you, per write |
| MCP trust tier | whether an MCP tool call runs | `trusted` | you, per call (`ask`, `untrusted`) |
| Auto permission mode | whether a call that would ask can run on its own | off, per session | a fast model, then you for risky calls |
| MCP sampling | whether a server may use your model | off | you, per request (`ask`) |
| MCP elicitation | a server asks you a question | allowed, except `untrusted` | you, in a form; cancelled after 300 s |
| Egress proxy | which domains sandboxes reach | allow all, logged | configuration (no prompt yet) |
| Mod capabilities | what a mod may do | nothing | you, once per capability set |
| Node pairing / allowed programs | which machines and programs | closed / none | you, on each side |

The only session-wide permission mode is **Auto** (below); there is no
"plan", "accept edits" or "bypass". `/mode` switches prompt overlays
([Modes](modes.md)) and does not change permissions.

### Auto permission mode

Each session has a permission mode, picked in the composer next to the
reasoning control: **Ask** (the default) or **Auto**. The choice is saved with
the session.

In Auto, every call that would ask you (an exec command, a file write when
file approval is on, an MCP tool call from an `ask` or `untrusted` server, a
permission request from an [ACP coding agent](external-agents.md)) is
first shown to a fast model: the model catalog's utility model for the
session's provider, or the session's own model when the catalog has none.

- It **allows** reads, searches, builds, tests and ordinary edits inside the
  project: the call runs without a card.
- It **asks** for anything that could delete or overwrite data in bulk or
  outside the project, rewrite history or push to a shared remote, touch
  secrets or credentials, send or publish something, spend money, change
  system settings, install software or act on production. The approval card
  then shows its reason under the command.
- Only an explicit "allow" verdict runs a call. No model, an error, a timeout
  (20 s) or an answer it cannot parse all ask you.
- Commands matching a dangerous pattern always go to you; the model is not
  consulted. MCP sampling requests always go to you too.
- The rules above it still apply first: tool policy, security level, safe
  binaries and "always allow" decide as before, and Auto only replaces the
  question that would have reached you.

The reviewer reads the command or the tool arguments, which the agent wrote.
Its prompt treats them as data, but a crafted call could still try to talk it
into allowing; keep Ask for sessions that handle untrusted input.

### Exec approval rules

`[tools.exec]` has three settings: `approval_mode` (`on-miss` by default,
`always`, `off`), `security_level` (`allowlist` by default, `full`, `deny`),
and `allowlist` (empty by default).

```mermaid
flowchart TD
    Cmd["Command (host, restricted-host or node)"] --> Danger{"Dangerous pattern or<br/>env-var prefix<br/>(and not in allowlist)?"}
    Danger -- yes --> Off1{"approval_mode = off?"}
    Off1 -- yes --> Refuse1["Refused"]
    Off1 -- no --> Ask["Ask the user"]
    Danger -- no --> Level{"security_level"}
    Level -- deny --> Refuse2["Refused"]
    Level -- full --> Run["Runs"]
    Level -- allowlist --> Mode{"approval_mode"}
    Mode -- always --> Ask
    Mode -- off --> OffRule{"allowlist empty, matches,<br/>or safe binary?"}
    OffRule -- yes --> Run
    OffRule -- no --> Refuse3["Refused"]
    Mode -- on-miss --> Known{"safe binary or<br/>in allowlist?"}
    Known -- yes --> Run
    Known -- no --> Ask
    Ask --> Answer{"Answer within 120 s"}
    Answer -- approve --> Run
    Answer -- "always allow" --> Save["Added to tools.exec.allowlist<br/>in antre.toml"] --> Run
    Answer -- "deny / no answer" --> Refuse4["Refused, the agent is told"]
```

- **Safe binaries** run without asking: `cat`, `ls`, `grep`, `jq`, `diff`,
  `stat` and similar read-only tools (`SAFE_BINS` in
  `crates/tools/src/approval.rs`).
- **"Always allow"** adds an entry to `tools.exec.allowlist` in your
  `antre.toml`, written in place so the file keeps its comments. The entry
  is the exact command by default. In the web UI you can widen it to a
  pattern made of the command's leading words, such as `npm run *` or
  `npm *` for `npm run build`. Commands that chain, substitute or redirect
  (`;`, `&&`, `|`, `$(…)`, `>`…) are only offered their exact form.
- **Allowlist entries** match four ways: `*` matches everything, an entry
  equal to the whole command matches that command, an entry equal to the
  program name (`git`) matches every call of it, and an entry ending in `*`
  matches any command that starts with the text before the `*`. A prefix
  pattern therefore also matches that command followed by `&&` and more.
- **Settings › Authentication**, under **Always-allowed commands**, lists the allowlist,
  whether you wrote the entries or "Always allow" did, and revokes them.
  Revoking removes the entry from `antre.toml` too.
- **Dangerous commands cannot be always-allowed.** Their card offers allow
  once and deny only; in a chat, "Always allow" approves them once and says
  so. An allowlist entry lets a dangerous command through, so only add one
  by hand when you mean it.
- **Earlier versions** kept "always allow" in
  `data_dir/exec-approved-commands.json`. At the first start of this
  version its entries move to `tools.exec.allowlist` and the file is
  renamed `exec-approved-commands.json.migrated`. Entries that are
  dangerous or end in `*` are left out and will be asked again. With
  `approval_mode = "off"` nothing moves: a non-empty allowlist would make
  off mode refuse every other command.
- **Off mode and the allowlist**: with `approval_mode = "off"`, a non-empty
  allowlist is enforced (other commands are refused, safe binaries aside).
  Entries added with "Always allow" count, so switching an instance that
  has some to off mode restricts it to them.
- **Dangerous patterns** cover `rm -r` on `/` or the home directory, `mkfs`,
  `dd` from `/dev/zero`, fork bombs, and more. A matching command asks for
  approval even with `security_level = "full"`, and is refused when
  approvals are `off`. Only an explicit `allowlist` entry lets one through.

### What you see

- **Web UI**: an approval card in the chat with the command (or the MCP tool
  and its arguments), and the choices allow once, always allow and deny.
  For a command with wider patterns on offer, the card also asks what
  "Always allow" covers.
  MCP elicitations open a form.
- **Channels**: a message listing pending approvals; an operator answers
  `/approve N` or `/deny N`.
- **No answer**: refused after 120 s. Exec, file writes and MCP tool calls
  share one approval queue and its timeout. Elicitations are cancelled after
  300 s.
- **Nothing to answer**: a cron job or a webhook turn that hits an approval
  waits out the timeout, then the action is refused.

## Decision flow: the agent wants to do X

```mermaid
flowchart TD
    Start["Agent wants to call tool X"] --> InSet{"X in this turn's tools?<br/>(audience ceiling, then policy layers)"}
    InSet -- no --> Hidden["The model never sees X"]
    InSet -- yes --> Hook{"PreToolUse hook blocks?"}
    Hook -- yes --> Blocked["Blocked, the agent gets the hook's reason"]
    Hook -- no --> Kind{"Kind of tool"}

    Kind -- exec --> Where{"Where does it run?"}
    Where -- "container / VM / WASM / OS sandbox" --> SbxRun["Runs without asking<br/>network: proxy (logged)"]
    Where -- "host / restricted-host / node" --> ExecRules["Exec approval rules<br/>→ card or /approve N"]

    Kind -- "Write / Edit" --> FsQ{"require_approval?"}
    FsQ -- no --> FsRun["Runs (sandbox or allowed paths)"]
    FsQ -- yes --> FsAsk["Approval card"]

    Kind -- "MCP tool" --> TierQ{"Server trust"}
    TierQ -- trusted --> McpRun["Runs"]
    TierQ -- ask --> McpAsk["Approval card with arguments"]
    TierQ -- untrusted --> McpAskU["Approval card,<br/>result marked as untrusted data"]

    Kind -- "mod tool" --> ModRun["Runs in WASM within its granted capabilities"]
    Kind -- browser --> BrRun["Runs in the sandbox's browser or on the host,<br/>limited by allowed_domains"]
    Kind -- "web_fetch" --> WfRun["Runs, SSRF guard + proxy"]
```

## Current defaults and open choices

| Setting | Default | Effect |
|---|---|---|
| `tools.exec.sandbox.mode` | `"all"` | every session sandboxed |
| `tools.exec.sandbox.backend` | `"auto"` | best available, restricted-host last |
| `tools.exec.sandbox.network` | `"trusted"` | through the proxy |
| `tools.exec.sandbox.trusted_domains` | empty | proxy allows everything, logs it |
| `tools.exec.sandbox.workspace_mount` | `"ro"` | containers see the workspace read-only |
| `tools.exec.approval_mode` | `"on-miss"` | ask for unknown host commands |
| `tools.exec.security_level` | `"allowlist"` | approval rules apply |
| `tools.fs.require_approval` | `false` | writes do not ask |
| `tools.policy` | empty | all tools allowed |
| `mcp.servers.<id>.trust` | `"trusted"` | MCP tools run without asking |
| `mcp.servers.<id>.sampling.enabled` | `false` | servers cannot use your model |
| `mcp.apps_enabled` | `false` | MCP Apps not advertised |
| `tools.registry_mode` | `"full"` | every tool schema sent each turn |

Choices still open (see `plans/questions.md`):

- **Default MCP trust.**
  - **Current default:** `trusted` keeps cron jobs and channels working.
  - **Option:** `ask` would make every call from an unconfigured server need
    a person, and unattended tasks would fail on those servers.
- **MCP "auto" registry mode.** `tools.registry_mode = "auto"` keeps
  built-in tools in full and moves MCP tools behind `tool_search` above
  `tools.lazy_mcp_threshold`. It is opt-in.
  - **Option:** making it the default would shrink prompts when many servers
    are connected, at the cost of one search step before the first use of an
    MCP tool.
- **Approvals inside the OS sandbox.**
  - **Current default:** Seatbelt and bubblewrap count as isolated, so their
    commands do not ask, like containers.
  - **Option:** treating them like restricted-host would ask again. They run
    on host paths, but the kernel policy limits writes and hides secrets.

Known gaps worth knowing when choosing defaults:

- **Proxy approvals.** Unknown domains with a non-empty `trusted_domains`
  are refused after 30 seconds, because no UI answers proxy approvals yet.
- **MCP stdio servers.** They run unsandboxed, with your environment.
- **Approvals with nobody there.** Without a person to answer (cron,
  webhooks), anything that needs approval waits for the timeout and fails.
