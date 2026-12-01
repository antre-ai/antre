# Permission Modes

Each session runs in a permission mode that says what its agent may do
without asking you. Pick it in the composer (the shield button next to the
model) and change it at any time, even during a reply: the next tool call
follows the new mode.

| Mode | File edits | Commands, MCP calls | Other side effects |
| --- | --- | --- | --- |
| **Ask** (`default`) | asked every time | as the approval rules say | as the approval rules say |
| **Accept edits** (`accept_edits`) | run | as the approval rules say | as the approval rules say |
| **Plan** (`plan`) | refused | refused | refused, until you approve a plan |
| **Auto** (`auto`) | run | a fast model reviews each call that would ask; only risky ones reach you | same |
| **Bypass** (`bypass`) | run | run, except commands matching a dangerous pattern | run |

"The approval rules" are the settings under `[tools.exec]` (`approval_mode`,
`security_level`, allowlist), MCP server trust and `[tools.fs]
require_approval`.

A session that never picked a mode uses `tools.permission_mode` (default
`accept_edits`, which matches how Antre behaved before modes existed).
Sessions that only turned the older auto setting on count as **Auto**.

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
  edits in **Ask** mode;
- prompts that tools raise themselves (commands, MCP calls, edits with
  `tools.fs.require_approval`) go through the approval manager, which runs
  them without asking in **Bypass**, runs edits in **Accept edits** and
  **Auto**, and lets the auto-mode model judge the rest in **Auto**.

Sub-agents started with `spawn_agent`, including background tasks, run under
their parent session's mode. Commands matching a dangerous pattern (`rm -rf
/`, force pushes…) always reach you, even in **Bypass**.

## Configuration and API

```toml
[tools]
permission_mode = "accept_edits"   # default | accept_edits | plan | auto | bypass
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
