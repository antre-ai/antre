# Background Commands

The agent can start a long command (a build, a test suite, a dev server) in
the background and keep working while it runs, like Claude Code's background
Bash. It calls `exec` with `background: true` and gets a task id back at once.

The command runs exactly as a normal `exec` would: in the session's sandbox,
under its [permission mode](permission-modes.md), with the same approval
prompt and the same secret masking. Its timeout defaults to one hour and may
be set up to 24 hours (a normal `exec` stops at 30 minutes). A session can
have 8 commands running at once.

## Commands that run too long

A command the agent waits for (`exec` without `background`) is not stopped
when its `timeout` runs out (30 seconds by default, at most 1800). It goes on
in the background instead, as if it had been started there, and the agent gets
its task id, the output so far and a note telling it to carry on with other
work. The time spent waiting for an approval does not count. Once in the
background the command may run for up to one hour, or its `timeout` if that is
longer, and the session gets the usual message when it ends.

In the web UI, the card of a running `exec` call has **Move to the background**,
which does the same at once. If the reply is stopped while the agent still
waits for a command, the command is stopped with it.

Commands run outside a session (no session to tell when they end) still stop
at their timeout.

## Following a command

- **`shell_output`** reads a command's output. Pass the `next` offset of the
  previous call as `since` to get only what is new. With `wait_secs` (up to
  600) it waits for new output, for a line containing `until`, or for the
  command to end, whichever comes first: the agent uses it to watch a build or
  to wait until a server prints that it is ready. Without `task_id` it lists
  the session's background commands.
- **`shell_stop`** ends a command.
- When a command ends, the session gets a message with its exit code and the
  end of its output, and the agent carries on from there. If a reply is
  running, the message waits until it ends.

Output is followed live for commands that run on this machine (no sandbox, or
the macOS and Linux OS sandboxes). In a container sandbox (Docker, Podman,
Apple Container) the output arrives when the command ends. Each command keeps
the last 256 KiB of its output.

## In the web UI

At the end of the thread, next to the run's timer, a **background commands**
chip counts the session's commands; it opens on the list with their status. **Output** opens the output, refreshed while the
command runs; **Stop** ends it, and the agent is told it was stopped.

In the conversation itself:

- The `exec` call that started a command shows its live status, with
  **Stop** while it runs and **Show in the tasks** to open its output in the tray.
- The message that tells the agent a command ended shows as a card instead of
  raw text: the command, its exit status (green for exit 0, red for a failure,
  grey when stopped), how long it ran, and its last lines of output under
  **Last output**. The agent still receives the full text.

A session bound to a channel (Telegram, Slack…) gets one short line when a
command ends, such as ``✅ Background command `cargo build` finished after
65s.``, followed by the agent's reply.

## Limits

- Commands live in memory: restarting Antre ends them, and finished commands
  are forgotten after the 50 most recent.
- Stopping a command in a container sandbox ends the `exec` client; a process
  that detached itself inside the container may keep running.
- Channels get the one-line ending notice and the agent's reply, not the tray
  or the output.

## RPC

| Method | Params | Returns |
|--------|--------|---------|
| `shell_tasks.list` | `{ sessionKey }` | `{ tasks }`, newest first |
| `shell_tasks.output` | `{ id, since? }` | `{ task, output, next, skipped }` |
| `shell_tasks.stop` | `{ id }` | `{ task }` |
| `shell_tasks.background` | `{ sessionKey, toolCallId }` | `{ ok }`; fails when that `exec` call is not waiting on a running command |

The `shell_tasks.updated` event carries `{ task }` on every start and end.
A task is `{ id, sessionKey, command, status, exitCode, error, startedAt,
finishedAt, outputBytes }`, with `status` one of `running`, `exited`,
`failed`, `stopped`.
