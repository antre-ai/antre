# Permission Modes

Each session runs in a permission mode that says what its agent may do
without asking you. Pick it in the composer, in the chip that also says where
the agent works (**Sandbox** or **Machine**) and, in a sandbox, which network
it has. Change it at any time, even during a reply: the next tool call follows
the new mode.

| Mode | File edits | Commands, MCP calls | Other side effects |
| --- | --- | --- | --- |
| **Plan first** (`plan`) | refused | refused | refused, until you approve a plan |
| **Ask** (`default`) | asked, except in a sandbox (below) | as the approval rules say | as the approval rules say |
| **Auto** (`auto`) | run | a fast model reviews each call that would ask; only risky ones reach you | same |
| **No confirmation** (`bypass`) | run | run, except commands matching a dangerous pattern | run |

"The approval rules" are the settings under `[tools.exec]` (`approval_mode`,
`security_level`, allowlist), MCP server trust and `[tools.fs]
require_approval`.

A session that never picked a mode uses `tools.permission_mode` (default
`default`). Sessions that only turned the older auto setting on count as
**Auto**. The former `accept_edits` mode is read as `default`, in the
configuration, in stored sessions and in `sessions.patch`.

## In a sandbox

In a container or VM sandbox, commands never ask: they cannot reach your
files. What still reaches the host, "the folder of the session" in the
panel, is what is mounted into the sandbox: the workspace entries of the data
directory (`MEMORY.md`, `memory/`…) and the managed Files. So **Ask** only asks before an edit
of one of those; edits elsewhere in the sandbox run. OS sandboxes (Seatbelt,
bubblewrap) share the host filesystem, so every edit asks there.

The composer shows the place with the level: **Sandbox · Ask**, **Machine ·
Auto**. On the machine the chip has an orange border, and **Machine · No
confirmation** is filled in orange. Moving a session to the machine sets
**Ask** again; moving it back to the sandbox restores the level it had there.

The network of the sandbox is chosen in the same panel; see
[Trusted Network](trusted-network.md#per-session-network). With **Your
list**, a site outside the list follows the level:

| Level | A site outside the list |
| --- | --- |
| **Plan first** | blocked |
| **Ask** | asked, in the chat of the session: allow once (for ten minutes), always (for this session) or deny |
| **Auto** | a fast model decides; it asks you only for sites it judges risky |
| **No confirmation** | blocked, without asking |

See [Trusted Network](trusted-network.md#sites-outside-the-list).

## Plan mode

In plan mode the agent can read and search (files, the web, sessions,
memory, MCP resources), keep its [plan](plan.md) with `update_plan`, ask you
questions and start read-only sub-agents. Any other tool call is refused with
a message telling the agent to finish its plan.

When it is ready, the agent calls `exit_plan_mode` with its plan. You get an
approval request showing the plan, in the web chat or in the session's
channel:

- **Approve**: the session leaves plan mode for `tools.permission_mode` (or
  **Ask** when that is `plan` too) and the agent carries out the plan.
- **Deny**: the session stays in plan mode and the agent asks what to change.

## Where it is enforced

The server checks the mode on every tool call, before the tool runs, so a
client cannot step around it:

- the tool registry's gate refuses side effects in plan mode and asks before
  edits in **Ask** mode, except edits that stay inside a sandbox;
- prompts that tools raise themselves (commands, MCP calls, edits with
  `tools.fs.require_approval`) go through the approval manager, which runs
  them without asking in **No confirmation**, runs edits in **Auto**, and
  lets the auto-mode model judge the rest in **Auto**.

Sub-agents started with `spawn_agent`, including background tasks, run under
their parent session's mode. Commands matching a dangerous pattern (`rm -rf
/`, force pushes…) always reach you on the machine, even in **No
confirmation**.

## Configuration and API

```toml
[tools]
permission_mode = "default"   # default | plan | auto | bypass
```

Set a session's mode with `sessions.patch`:

```json
{ "key": "main", "permissionMode": "plan" }
```

`null` clears it, so the session follows the configured default again.
`sessions.list` and the session payloads carry `permissionMode` (the session's
own choice, `null` when it has none).

Metric: `antre_permission_mode_refusals_total{mode}` counts calls refused by
the mode.
