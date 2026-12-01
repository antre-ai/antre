# Status Line

A status line is a row (or a few) under the chat composer, printed by a
command you choose. It reads the same JSON on stdin as Claude Code's
`statusLine`, so scripts written for Claude Code work unchanged.

```toml
[status_line]
command = "~/.claude/statusline.sh"
padding = 0                 # extra spaces before each row
refresh_interval_secs = 10  # optional: also re-run on a timer
timeout_ms = 5000           # stop the command after this long
```

The command runs on the gateway host, in the session's project directory
(Antre's data directory when the session has no project), with the
terminal width in `COLUMNS`. It is configured only in `antre.toml`; Antre
never runs a `statusLine` found in a repository's `.claude/settings.json`.

## When it runs

- when a chat opens or you switch sessions;
- after each reply;
- when the session's mode, model or other settings change;
- every `refresh_interval_secs`, when set (at least 1).

Updates are debounced by 300 ms, and an older run's result is dropped when
a newer one was asked for.

## Output

Each line the command prints is a row. Output is shown only when the
command exits with status 0; a failure, a timeout or empty output leaves the
status line hidden. Stderr is not shown. At most 20 rows and 16 KiB are
kept.

ANSI colours (16, 256 and 24-bit), bold, dim, italic, underline and
strikethrough are rendered. OSC 8 hyperlinks become links when they point
to an `http` or `https` URL. Other escape sequences are dropped.

## Input

```json
{
  "hook_event_name": "Status",
  "session_id": "session:4f1c",
  "session_name": "Refactor the importer",
  "transcript_path": null,
  "cwd": "/home/me/repo",
  "model": { "id": "anthropic::claude-opus-5-5", "display_name": "claude-opus-5-5" },
  "workspace": { "current_dir": "/home/me/repo", "project_dir": "/home/me/repo", "added_dirs": [] },
  "version": "20261201.01",
  "output_style": { "name": "Explanatory" },
  "cost": {
    "total_cost_usd": 0.42,
    "total_duration_ms": 845000,
    "total_api_duration_ms": 0,
    "total_lines_added": 0,
    "total_lines_removed": 0
  },
  "context_window": {
    "total_input_tokens": 152340,
    "total_output_tokens": 8120,
    "context_window_size": 200000,
    "used_percentage": 31.5,
    "remaining_percentage": 68.5
  },
  "exceeds_200k_tokens": false
}
```

Differences from Claude Code:

- `session_id` is the Antre session key and `session_name` its title.
- `transcript_path` is always `null`: transcripts live in Antre's database.
- `output_style.name` is the session's [mode](modes.md), or `default`.
- `cost.total_cost_usd` comes from the model catalog prices; turns of
  unpriced models count as 0. `total_duration_ms` is the time since the
  session was created.
- `total_api_duration_ms`, `total_lines_added` and `total_lines_removed` are
  not tracked and are always 0.
- `context_window.used_percentage` is the latest request's input (cache
  included) over the model's context window, and `null` when the window is
  unknown.
- Claude Code fields Antre does not have (`rate_limits`, `prompt_cache`,
  `pr`, `worktree`, `vim`, …) are absent.

## Example

```bash
#!/bin/sh
input=$(cat)
model=$(printf '%s' "$input" | jq -r '.model.display_name // "no model"')
used=$(printf '%s' "$input" | jq -r '.context_window.used_percentage // 0 | floor')
cost=$(printf '%s' "$input" | jq -r '.cost.total_cost_usd')
printf '\033[1m%s\033[0m · %s%% context · $%.2f\n' "$model" "$used" "$cost"
```

The RPC behind it is `status_line.render` (`operator.read`), with
`sessionKey` and an optional `columns`.
