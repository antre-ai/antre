# Background Commands

The agent can start a long command (a build, a test suite, a dev server) in
the background and keep working while it runs, like Claude Code's background
Bash. It calls `exec` with `background: true` and gets a task id back at once.

The command runs exactly as a normal `exec` would: in the session's sandbox,
under its [permission mode](permission-modes.md), with the same approval
prompt and the same secret masking. Its timeout defaults to one hour and may
be set up to 24 hours (a normal `exec` stops at 30 minutes). A session can
have 8 commands running at once.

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

Under the conversation, a **background commands** tray lists the session's
commands with their status. **Output** opens the output, refreshed while the
command runs; **Stop** ends it, and the agent is told it was stopped.

## Limits

- Commands live in memory: restarting Antre ends them, and finished commands
  are forgotten after the 50 most recent.
- Stopping a command in a container sandbox ends the `exec` client; a process
  that detached itself inside the container may keep running.
- Channels see the agent's message about the ending, not the tray.

## RPC

| Method | Params | Returns |
|--------|--------|---------|
| `shell_tasks.list` | `{ sessionKey }` | `{ tasks }`, newest first |
| `shell_tasks.output` | `{ id, since? }` | `{ task, output, next, skipped }` |
| `shell_tasks.stop` | `{ id }` | `{ task }` |

The `shell_tasks.updated` event carries `{ task }` on every start and end.
A task is `{ id, sessionKey, command, status, exitCode, error, startedAt,
finishedAt, outputBytes }`, with `status` one of `running`, `exited`,
`failed`, `stopped`.
