# Durable Delegation

A `spawn_agent` call with `nonblocking: true` starts a **background task**: a
sub-agent that keeps working after the turn that started it ends. Antre keeps
these tasks in its database, so they survive a restart, a crash or an update.

## What survives a restart

For each background task Antre stores:

- the `spawn_agent` parameters, enough to run the task again;
- its status (`running`, `completed`, `failed`, `cancelled`), result and error;
- the number of runs so far;
- a transcript: each tool call, its outcome, and the final answer.

When Antre starts, it looks at the tasks that were still running when it
stopped:

- If `delegation.resume_on_restart` is on and the task has runs left
  (`delegation.max_attempts`, counting the first), it starts again. The new
  run gets the original task plus the steps the earlier run already took, and
  is told to check the current state before repeating a step that changes
  something.
- Otherwise the task is marked failed ("interrupted by a restart") and the
  parent session is told.

Finished tasks whose result never reached the parent session, because Antre
stopped first, are handed to it after the restart. A result is still handed
over only once: if the parent already read it with `spawn_result`, nothing
happens.

## Results reach the parent, even when it is idle

When a background task finishes, the agent of the session that started it
gets the result in a new turn, with the session's usual tools. It can check
the result, carry on with the work the user asked for (an orchestrator starts
its next tasks there), and tells the user what the task found and what it did,
in the web UI and on the session's channel (see
[Delivery](delivery.md#background-sub-agents-report-back)). This works whether
or not the parent session is in the middle of a turn: the turn waits for the
current one to end, and starts right away when the session is idle.

## Same permissions as the parent

A background task runs under its parent session's settings: sandbox,
approvals, auto mode and tool policy. Every tool call it makes carries the
parent's session key, and a resumed task gets the same key back. A task
started from a sandboxed session stays sandboxed after a restart, and an
approval it needs shows up in the parent session.

## Watching and controlling tasks

The chat shows a **background tasks** strip above the message box when the
session has tasks. Expand it to see each task's status, model and attempt,
and:

- **Steps** opens the steps the task took, refreshed while it runs;
- **Stop** stops a running task;
- **Run again** restarts a failed or stopped task from its stored
  parameters, with the earlier steps as context.

The agent itself uses `spawn_status`, `spawn_result`, `spawn_list` and
`cancel_spawn` (see [Session Tools](session-tools.md)).

### RPC

| Method | Scope | Parameters | Returns |
| --- | --- | --- | --- |
| `delegation.list` | read | `sessionKey` (optional) | `{ persistent, tasks }`, newest first |
| `delegation.get` | read | `id`, `limit` (transcript steps, default 200) | `{ task, transcript }` |
| `delegation.cancel` | write | `id` | the task, with `cancelled` |
| `delegation.rerun` | write | `id` | `{ task }` |

Clients subscribed to `delegation.updated` get `{ task }` whenever a task
starts, finishes, is cancelled or runs again.

## Configuration

```toml
[delegation]
persist = true             # Keep tasks and transcripts across restarts
resume_on_restart = true   # Run interrupted tasks again after a restart
max_attempts = 3           # Runs per task, counting the first
keep_finished_days = 7     # Finished tasks stay listed this long
```

These settings are read at startup; changing them needs a restart. With
`persist = false`, tasks live in memory only, as before, and a restart loses
them.

## Limits

- A resumed task starts a new agent loop. It sees a summary of the earlier
  steps, not the earlier model's full context, and a step that was in flight
  when Antre stopped may run again.
- Running tasks that never finish are dropped after 48 hours.
- Blocking `spawn_agent` calls (without `nonblocking`) are part of the
  parent's turn and are not persisted.

## Metrics

| Metric | Meaning |
| --- | --- |
| `antre_spawn_agents_spawned_total{mode}` | Sub-agents started |
| `antre_spawn_agents_completed_total{status}` | Sub-agents finished |
| `antre_spawn_agents_tasks_in_flight` | Background tasks running now |
| `antre_spawn_agents_resumed_total` | Tasks run again after a restart or on request |
| `antre_spawn_agents_tasks_expired_total` | Tasks deleted after their retention |
