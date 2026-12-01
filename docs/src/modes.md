# Modes

Modes are session-scoped prompt overlays. They change how the currently selected
chat agent works right now without creating a new agent, changing memory, or
changing sub-agent presets.

Use modes when you want a temporary working style:

| Mode | Use it for |
|------|------------|
| `concise` | Short, direct answers |
| `explanatory` | Doing the work and explaining the choices in short "Insight" notes |
| `learning` | Explanatory, plus small `TODO(human)` pieces left for you to write |
| `proactive` | Starting right away with stated defaults instead of asking |
| `technical` | Detailed technical analysis |
| `creative` | Broad ideation and alternatives |
| `teacher` | Step-by-step explanation |
| `plan` | Scoping and sequencing before implementation |
| `build` | Implementation-focused work |
| `review` | Bug-focused code review |
| `research` | Evidence-first investigation |
| `elevated` | Extra caution for risky operations |

Switch the active session from the web chat input or any channel that supports
regular slash commands:

```text
/mode
/mode review
/mode 3
/mode none
```

`/mode` lists available modes. `/mode none` clears the overlay.
`/output-style` is the same command under Claude Code's name.

## Configure Modes

Built-in modes are available on every install. Add or override modes in
`antre.toml`:

```toml
[modes.presets.incident]
name = "Incident"
description = "production incident response"
prompt = "Prioritize impact, timeline, mitigation, rollback, logs, and clear status updates."
```

Mode presets are intentionally small. For durable identity, memory, and chat
history, create a chat agent. For delegated work through `spawn_agent`, use an
agent preset.

## Claude Code Output Styles

Output styles written for Claude Code load as modes:

- `~/.claude/output-styles/*.md` (user-global)
- `.claude/output-styles/*.md` in the working directory and every directory
  above it up to the repository root (the nearest one wins)

```markdown
---
name: Terse
description: One-line answers
---
Answer in one line. Skip preamble and recaps.
```

The `name` frontmatter field names the style, or the file name when it is
missing. The mode id is that name in lowercase with spaces as `-`, so the
file above is selected with `/output-style terse`. The body is the prompt
overlay; `description` shows in the `/mode` list. Other fields, such as
`keep-coding-instructions`, are ignored. A style whose frontmatter does not
parse still loads, without its fields.

Output styles of an enabled [Claude Code plugin mod](mods.md#claude-code-plugins)
load as `<plugin>:<style>` (for example `/mode deploy-tools:terse`) and go
away with the plugin.

A style replaces a built-in mode with the same id, but a mode defined in
`antre.toml` always wins. Styles are read when the configuration loads;
restart Antre after adding one.
