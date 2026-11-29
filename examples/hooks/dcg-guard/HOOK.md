+++
name = "dcg-guard"
description = "Blocks destructive commands using Destructive Command Guard (dcg)"
emoji = "🛡️"
events = ["PreToolUse"]
command = "./handler.sh"
timeout = 5
+++

# Destructive Command Guard (dcg)

Uses the external [dcg](https://github.com/Dicklesworthstone/destructive_command_guard)
tool to scan shell commands before execution. dcg ships 49+ pattern categories
covering filesystem, git, database, cloud, and infrastructure commands.

This hook is **seeded by default** into `~/.antre/hooks/dcg-guard/` on first
run. When `dcg` is not installed the hook fails open (all commands pass
through) and writes a loud warning to stderr on every invocation — check the
gateway log if the guard appears inert.

## Install dcg

See the upstream [installation section](https://github.com/Dicklesworthstone/destructive_command_guard#installation).
The two supported commands from that README are:

```bash
uv tool install destructive-command-guard
# or
pipx install destructive-command-guard
```

> **Important:** this hook runs inside the **Antre service environment**,
> not your interactive shell. `dcg` must be resolvable on the service's
> `PATH`. The handler already prepends `$HOME/.local/bin`, `/usr/local/bin`
> and `/opt/homebrew/bin`, which covers the default install locations of
> `uv tool`, `pipx` and Homebrew. If you install `dcg` elsewhere, make sure
> that directory is on the gateway process `PATH` (e.g. via the systemd
> unit's `Environment=PATH=...`).

Once installed, restart Antre. The startup log will print either
`dcg-guard: dcg <version> detected, guard active` or
`dcg-guard: 'dcg' not found on PATH; destructive command guard is INACTIVE`.
