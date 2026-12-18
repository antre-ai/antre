#!/usr/bin/env bash
# Hook handler: passes Antre's PreToolUse event (Claude Code hook protocol) to
# dcg and returns its decision to Antre.
# When dcg is not installed the hook is a fail-open no-op (all commands pass
# through) but a loud warning is written to stderr so the gateway log makes
# it obvious that the guard is inert.

set -euo pipefail

# Hooks run in the Antre gateway process environment, which under systemd
# often strips `$HOME/.local/bin` and friends. Prepend the usual user/local
# bin directories so `dcg` installed via `uv tool install` / `pipx` / brew is
# resolvable regardless of how Antre was launched.
export PATH="${HOME:-/root}/.local/bin:/usr/local/bin:/opt/homebrew/bin:${PATH:-/usr/bin:/bin}"

# Warn loudly (but do not block) when dcg is not installed.
if ! command -v dcg >/dev/null 2>&1; then
    echo "dcg-guard: 'dcg' binary not found on PATH (PATH=$PATH); command NOT scanned. Install dcg to enable the guard." >&2
    cat >/dev/null
    exit 0
fi

INPUT=$(cat)

# Only inspect exec tool calls. Quotes inside JSON strings are escaped, so this
# text can only match a real field, never part of a command.
EXEC_TOOL='"tool_name":"exec"'
BASH_TOOL='"tool_name":"Bash"'
if [[ "$INPUT" != *"$EXEC_TOOL"* ]]; then
    exit 0
fi

# Antre has no one to answer dcg's "ask", so refuse what it could not check.
export DCG_UNVERIFIED_DECISION="${DCG_UNVERIFIED_DECISION:-deny}"

# dcg knows the shell tool as Bash. It denies with a JSON decision on stdout and
# exit 0, which Antre reads itself; any failure to run blocks the command.
printf '%s' "${INPUT//$EXEC_TOOL/$BASH_TOOL}" | dcg || exit 2
