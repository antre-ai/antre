# Loops

`/loop` runs a prompt again and again in the same session, like Claude Code's
`/loop`: to watch a deploy, babysit a CI run, or keep checking something
until it is done.

```
/loop 10m check the deploy and tell me when it is healthy
/loop every 2h summarize new issues
/loop watch the CI run of this branch and fix what fails
/loop            # show the loop
/loop stop
```

## Two kinds of loops

- **With an interval** (`30s` is too short; `1m` to `1d`, written `5m`, `2h`,
  `1d`): the prompt runs now, then again each interval. A run that comes due
  while a reply is going waits for it to end.
- **Without an interval**, the loop is self-paced: after each run the agent
  calls the `schedule_wakeup` tool with a delay (60 seconds to 24 hours) and a
  short reason, picked from how fast what it waits on changes. If a run ends
  without that call, the loop ends.

In either kind the agent can end the loop with `schedule_wakeup` and
`stop: true`, for instance once the deploy is healthy. Each run is sent as a
turn of the session, with a note telling the agent it comes from the loop, not
from a new message. A session has at most one loop; starting another replaces
it. A loop ends on its own seven days after it started.

## Seeing and stopping a loop

In the web UI a **Loop** banner above the composer shows the prompt, the pace,
the time to the next run (or "running now"), the number of runs, the agent's
reason for its last delay, and a **Stop the loop** button. `/loop stop` works too, in
the web UI and on channels (operator direct chats only). Deleting the session
stops its loop.

Loops are saved in `data_dir()/loops.json` and carry on after a restart; a
self-paced loop that was running then runs again a minute after the start.

## RPC

| Method | Params | Returns |
|--------|--------|---------|
| `loop.get` | `{ sessionKey }` | `{ loop }` |
| `loop.command` | `{ sessionKey, command }` (the text after `/loop`) | `{ loop, outcome, message }` |
| `loop.stop` | `{ sessionKey }` | `{ stopped }` |

`outcome` is `none`, `shown`, `started`, `stopped` or `not_running`. `message` is the
English sentence the channels send; the web chat writes its own from `outcome`
and `loop`. A refused command carries a `reason` and its values in the `details`
of the error.

The `loop.updated` event carries `{ sessionKey, loop }` (`loop` is `null`
once it ends). A loop is `{ sessionKey, prompt, intervalSecs, nextAt,
iterations, createdAt, expiresAt, reason }`, with times in Unix milliseconds;
`intervalSecs` is `null` for a self-paced loop and `nextAt` is `null` while a
self-paced run is going.
