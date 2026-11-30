# Plan Card

For work that takes several steps, the agent writes down its plan with the
`update_plan` tool and keeps it current as it goes: an ordered list of short
steps, each `pending`, `in_progress` or `completed`, with at most one step in
progress at a time. The agent sends the whole list on every update.

## In the web chat

The plan shows as a card under the latest message, above the message box:
progress (`2/5 done`), the agent's note on why the plan changed, and each step
with its status. It updates live while the agent works. Click the header to
collapse it. Clearing the session (`/clear`) clears the plan.

## On channels

A session bound to a channel (Telegram, Slack, Discord…) gets the plan as text
when it is first made, when its steps change, and when every step is done:

```
Plan (1/3 done)
[x] Read the failing test
[>] Fix the parser
[ ] Run the suite
```

Step-by-step progress is not sent, to keep the chat quiet.

## With goals and background tasks

- During a [goal](goals.md), the progress check reads the plan along with the
  latest turn, and the next goal turn starts from the plan's current step when
  the check suggests none.
- [Background tasks](delegation.md) report through their own strip and
  transcript. `update_plan` belongs to the main agent: a sub-agent that calls
  it gets an error telling it to report through its result.

## RPC

| Method | Scope | Parameters | Returns |
| --- | --- | --- | --- |
| `plan.get` | read | `sessionKey` | `{ plan }`, `null` when the session has none |

Clients subscribed to `plan.updated` get `{ sessionKey, plan }` on every
change; `plan` is `null` after a clear.

The plan is stored in the session's state (`session_state`, namespace `plan`),
so it survives restarts. Metric: `antre_plan_updates_total`.
