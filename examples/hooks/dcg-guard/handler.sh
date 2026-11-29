#!/usr/bin/env bash
# Hook handler: passes Antre's PreToolUse event (Claude Code hook protocol) to
# dcg and blocks with exit 2 when dcg rejects the command.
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

# Only inspect exec tool calls.
TOOL_NAME=$(printf '%s' "$INPUT" | grep -o '"tool_name":"[^"]*"' | head -1 | cut -d'"' -f4)
if [ "$TOOL_NAME" != "exec" ]; then
    exit 0
fi

# Extract the command string from the tool input.
COMMAND=$(printf '%s' "$INPUT" | grep -o '"command":"[^"]*"' | head -1 | cut -d'"' -f4)
if [ -z "$COMMAND" ]; then
    exit 0
fi

# dcg expects Claude Code's Bash tool name.
DCG_INPUT=$(printf '{"tool_name":"Bash","tool_input":{"command":"%s"}}' "$COMMAND")
DCG_RESULT=$(printf '%s' "$DCG_INPUT" | dcg 2>&1) || {
    echo "$DCG_RESULT" >&2
    exit 2
}

exit 0
