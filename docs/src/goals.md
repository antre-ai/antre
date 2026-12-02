# Goals

`/goal` gives a session a goal the agent keeps working toward across turns.
After each turn, a short check reads the goal and the turn and decides what
happens next:

- **done**: the completion criteria are met (or, without criteria, the
  objective is clearly achieved, as shown by the turn itself). The goal ends
  and you are notified.
- **blocked**: the agent cannot go further without you. The goal ends and you
  are notified, with the reason.
- **continue**: Antre starts another turn with a reminder of the goal and the
  suggested next step, until the turn budget runs out when the goal has one.

## Setting a goal

```
/goal [--check "<command>"] <objective> [done when: <criteria>] [--turns N]
```

```
/goal make the e2e suite green done when: every spec passes --turns 10
/goal --check "cargo test -p antre-sessions" fix the goal store tests
```

- The text before `done when:` (or `until:`) is the objective; the text after
  it is the completion criteria. Criteria make the check stricter: without
  them it judges the objective itself.
- `--turns N` (or `-n N`) sets a turn budget. Without it the budget is
  `goals.default_max_turns`; when neither is set, the goal has no budget and
  runs until it is met, blocked or stopped. `goals.max_turns_limit`, when
  set, caps every goal.
- `--check "<command>"` declares a validation command, run before each
  check (see [Validation command](#validation-command)). Quote it when it
  has spaces; single or double quotes both work.
- The first turn starts right away. A new goal replaces the session's
  previous one.

`/goal` works in the web chat and, from operator direct messages, in every
channel.

## Managing a goal

| Command | Effect |
| --- | --- |
| `/goal` or `/goal status` | Show the goal, its status, turns used and the last check |
| `/goal pause` | Keep the goal but start no new turn |
| `/goal resume` | Start the next turn. A blocked goal or one out of turns gets a fresh budget, or none when no default is set |
| `/goal stop` | End the goal |
| `/goal clear` | End and forget the goal |

Stopping a reply (the stop button, `/stop` in a channel, `chat.abort`) pauses
the goal, so it never starts a new turn behind your back.

The web chat shows the goal above the message box: objective, status, turns
used, criteria and the last check's reason, with Pause, Resume and Stop.

## What counts as a turn

Every turn that finishes while the goal is active counts, including turns you
start by sending a message yourself. After a restart, an active goal starts
its next turn once Antre is back.

Goals follow turns that allow private context: the web chat and direct
messages. Turns in shared group chats are not checked.

## The check

The check is one model call without tools. It sees the objective, the
criteria, the turn count and the latest messages of the session (up to 8,000
characters), and answers `done`, `continue` or `blocked` with a reason. Claims
without evidence in the turn do not count as done. An answer it cannot read
counts as `continue`; set a turn budget (`--turns` or
`goals.default_max_turns`) if a goal must stop after a number of turns.

The model is `goals.check_model` when set, else the catalog's utility model for
the session's provider, else the session's own model.

## Validation command

A goal can carry a command that proves it, such as a test suite. When it is
set, the command runs after each turn, before the check:

- It runs like the agent's own `exec` tool calls: in the session's sandbox
  when the session is sandboxed, and under the session's
  [permission mode](permission-modes.md). In `default` mode, or when the
  command matches a dangerous pattern, you are asked to approve it.
- It stops after `goals.check_timeout_secs` seconds. Its output (stdout, then
  stderr) is cut to the last `goals.check_output_chars` characters.
- **Non-zero exit**: the goal is not reached. The check model is not called;
  the next turn starts with the command's output so the agent can fix what
  failed.
- **Exit 0**: the check model decides as usual, with the command's output in
  its input. A passing command alone does not end the goal, so criteria the
  command cannot test still count.
- **Cannot run** (refused by plan mode, approval denied, no `exec` tool): the
  goal is blocked with the reason, since another turn would not change that.

The command is saved with the goal, so it survives a restart, and the web chat
shows it under the objective.

## Notifications

When a goal is reached, blocked or out of turns, Antre posts a notice to the
session. With `goals.notify_channel`, the notice is also sent to the session's
channel; with `goals.notify_push`, a push notification goes to your devices.

## Configuration

```toml
[goals]
enabled = true
# default_max_turns = 20       # Budget when /goal does not give one (default: none)
# max_turns_limit = 200        # Highest budget a goal may ask for (default: no cap)
# check_model = "anthropic::claude-haiku-5-5"
notify_channel = true          # Tell the session's channel when a goal ends
notify_push = true             # Send a push notification too
check_timeout_secs = 300       # Longest run of a goal's validation command
check_output_chars = 4000      # Output of the validation command kept
```

These settings apply on save. With `enabled = false`, `/goal` refuses and
active goals stop being pursued.

## RPC

| Method | Scope | Parameters |
| --- | --- | --- |
| `goal.get` | read | `sessionKey` |
| `goal.set` | write | `sessionKey`, `objective`, `criteria?`, `check?` (validation command), `maxTurns?`, `start?` (default true); or `sessionKey`, `command` (the text after `/goal`) |
| `goal.pause`, `goal.resume`, `goal.stop` | write | `sessionKey` |

Each returns `{ goal }` (`goal.set` with `command` also returns `message`).
Clients subscribed to `goal.updated` get `{ sessionKey, goal }` on every change;
`goal` is `null` after `/goal clear`.

## Metrics

| Metric | Meaning |
| --- | --- |
| `antre_goals_started_total` | Goals set |
| `antre_goals_finished_total{status}` | Goals that ended: done, blocked, stopped, budget_exhausted |
| `antre_goals_turns_total` | Turns run while a goal was active |
| `antre_goals_checks_total{verdict}` | Checks after a goal turn: done, continue, blocked, error |
| `antre_goals_validations_total{result}` | Validation command runs: passed, failed, error |
