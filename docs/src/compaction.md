# Compaction

When a chat session fills up the model's context window, Antre compacts the
conversation so the agent can keep working. The model then continues from a
summary of the older messages, so the next request fits inside the context
budget. Nothing is deleted: the transcript keeps every message, and the chat
shows where the context was compacted (see
[Transcript and model context](#transcript-and-model-context)).

The **compaction mode** you choose controls the cost/fidelity trade-off:
faster and free, or slower and higher quality. Antre supports four modes
out of the box.

## Why compaction matters

A long coding session can produce thousands of messages, tool calls, and
tool results. Every turn has to re-send the full history, so eventually you
hit the context window limit and the provider rejects the request. Without
compaction the session is dead — you lose the thread of work. With
compaction the agent keeps going.

The trade-off: any compaction strategy loses *some* information. The
different modes choose different things to preserve.

## The four modes

### `deterministic` (default)

**Zero LLM calls, instant, offline.** Inspects the message history directly
and builds a structured summary: message counts, tool names, file-path
mentions, recent user requests, keyword-matched pending work, and a
head-3 + tail-5 timeline. Replaces the entire history with that one summary
as a single user message.

**Strengths**
- Free (no tokens, no network).
- Deterministic output — two runs on the same history produce the same
  summary, so debugging and testing is easy.
- Works offline and on air-gapped deployments.
- Zero prompt-injection surface (the LLM never sees the raw history).

**Weaknesses**
- Can't preserve decisions or reasoning chains — it's a navigation index,
  not a narrative.
- "Pending work" relies on keyword matches (`todo`, `next`, `pending`…)
  which miss naturally-phrased follow-ups.
- Middle history is dropped entirely; only the head and tail show up in the
  timeline preview.
- Tail context is not preserved verbatim, so the LLM retry doesn't see the
  most-recent turns word-for-word.

**Pick this when** the session is a short chat channel, you're cost-sensitive,
or you're running without network access. This is the default so new
installs don't silently spend tokens on compaction.

### `recency_preserving`

**Zero LLM calls, higher fidelity.** Keeps the first few messages (system
prompt + first exchange) and the most recent ~20 % of the context window
verbatim. The middle region is collapsed into a short marker message
(`"N earlier messages were elided… Recent messages are preserved verbatim
below."`) and any bulky tool-result content in the retained slice is
replaced with a placeholder so a single multi-KB tool output can't blow
through the context window on its own.

**Strengths**
- No LLM cost, still offline-safe.
- Tail context is preserved verbatim, so the retry sees the most-recent
  turns exactly as they happened.
- Keeps reasoning chains from the middle that don't depend on tool output.
- Repairs orphaned tool-call / tool-result pairs so strict providers
  (Anthropic, OpenAI strict mode) don't reject the retry.

**Weaknesses**
- Cannot merge redundant discussions (same topic raised five times
  survives five times).
- No semantic understanding of what's important.

**Pick this when** you want a significant quality boost over `deterministic`
without paying any tokens — the best free option for most agentic coding
sessions.

### `structured`

**Head + LLM structured summary + tail.** The highest-fidelity mode. Same
head and tail boundary logic as `recency_preserving`, but the middle is
summarised with a single LLM call using a structured template:

```
## Goal
## Constraints & Preferences
## Progress
### Done / ### In Progress / ### Blocked
## Key Decisions
## Relevant Files
## Next Steps
## Critical Context
```

This is the same convention used by `hermes-agent`'s `ContextCompressor`
and `openclaw`'s compaction safeguard. Iterative re-compaction preserves
and updates prior summary sections (work moves from *In Progress* to
*Done* as it completes).

**Strengths**
- Highest fidelity — preserves reasoning, decisions, and cross-session
  context.
- Supports a cheap auxiliary summary model via `summary_model`, so you can
  run a big frontier model for coding and a small fast model for
  compaction.
- Automatic fallback to `recency_preserving` on LLM failure, so compaction
  never silently drops information.

**Weaknesses**
- Costs a summary LLM call per compaction.
- Quality depends on the summary model's instruction-following.

**Pick this when** session quality matters more than per-compaction cost —
e.g. long agentic coding sessions where losing a decision would mean
re-doing hours of work.

### `llm_replace`

**Replace the whole model context with a single LLM-generated summary.** The
pre-PR-#653 behaviour: stream a plain-text summary from the session's
provider; the model context becomes one user message containing the
summary. No head/tail preservation.

**Strengths**
- Maximum token reduction — the retry sees one message, period.
- Works with any provider that supports streaming.

**Weaknesses**
- Loses recent turns verbatim (strictly worse than `structured` for the
  same cost).
- No structured template, so summary quality varies with the model.
- No automatic fallback — an LLM failure aborts compaction.

**Pick this when** you need the smallest possible post-compaction history
and `structured` isn't available yet (or you explicitly want the old
behaviour).

## Transcript and model context

A session's history file (`history.jsonl`) is append-only. Compaction does
not rewrite it: it appends one **boundary** entry,
`{"role": "compaction", ...}`, that holds

- `summary`: the summary text, shown when the divider is opened;
- `context`: the strategy's output, which is what the model sees in place of
  every entry before the boundary (the summary message, plus whatever head
  and tail messages the mode keeps);
- `compacted_messages`: how many transcript entries came before it.

The **model context** of a session is the last boundary's `context` followed
by every entry after it; a session without a boundary is its own context.
Every path that sends history to a provider reads it this way
(`SessionStore::read_context` in `crates/sessions/src/context_read.rs`, and
the message converter applies the same rule to any whole transcript it is
given). The rule itself lives in `crates/protocol/src/compaction.rs`.

```mermaid
flowchart LR
    subgraph T[history.jsonl]
        A[messages 0..n] --> B["compaction (summary, context)"] --> C[messages after]
    end
    B -- context --> M[model]
    C --> M
    T -- every entry --> UI[web UI]
```

The web UI receives every entry. A boundary arrives without its `context`
and renders as a **Context compacted here** divider whose summary opens on
click; older messages load page by page as you scroll up, as before. The
`compact` and `auto_compact` `done` events carry a `boundary` field
(`historyIndex`, `summary`, `compactedMessages`) so an open chat draws the
divider without reloading.

Because entries are only appended, a message index (`historyIndex`) names the
same message before and after a compaction, so edit, rewind, fork, search and
voice replies keep working on messages above the divider:

- **Rewind / edit** to a message above a boundary truncates the transcript
  there, boundary included, so the model again sees the full history up to
  that point (and compacts again if it no longer fits).
- **Fork** copies the entries up to the fork point, boundaries included, so
  the fork's model context matches the parent's at that point.

When a turn lands while a compaction is running, the entries it appended join
the boundary's context, so the model does not lose them.

### Sessions compacted before boundaries existed

Older versions replaced the history with the compacted one. Those sessions
keep working unchanged: they have no boundary, so the whole file is the
model's context, exactly as before. For display, a user message that starts
with `[Conversation Summary]` or `[Conversation Compacted]` and carries no
sequence number, run id, channel or origin (so no person typed it) is shown
as a divider marked as coming from an earlier version. The messages it
summarised were deleted by that version and cannot be recovered.

### Summary size

The summary budget follows the model's context window instead of a fixed
1,200 characters: a summary may fill **5 % of the window** (about four
characters per token), between 1,200 and 48,000 characters, with at most one
line per 50 characters of budget (never fewer than 24) and lines of up to an
eighth of the budget (160 to 1,000 characters). A 200k-token model gets a
40,000-character summary, an 8k-token model about 1,600 characters. When
the window is unknown (deterministic mode without a provider), the previous
1,200 characters / 24 lines / 160 characters per line apply. Over budget, the
same rules as before drop lines: duplicates first, then plain lines, then
bullets, keeping headers.

## Comparison at a glance

| Feature | `deterministic` | `recency_preserving` | `structured` | `llm_replace` |
|---|---|---|---|---|
| LLM calls | 0 | 0 | 1 | 1 |
| Token cost | none | none | medium | medium |
| Latency | ~0 ms | ~0 ms | 1–10 s | 1–10 s |
| Head preserved verbatim | ✗ | ✓ | ✓ | ✗ |
| Tail preserved verbatim | ✗ | ✓ (token-budget) | ✓ (token-budget) | ✗ |
| Middle strategy | drop | prune tool output | LLM summary | drop |
| Decisions / rationale | ✗ | partial | ✓ | partial |
| Iterative re-compaction | merge | N/A | template update | re-summarise |
| Tool-pair integrity | N/A | ✓ | ✓ | N/A |
| Fallback on LLM failure | N/A | N/A | → `recency_preserving` | abort |
| Works offline | ✓ | ✓ | ✗ | ✗ |
| Deterministic | ✓ | ✓ | ✗ | ✗ |
| Status | shipped | shipped | shipped | shipped |

## Configuration

All compaction settings live under `[chat.compaction]` in `antre.toml`:

```toml
[chat.compaction]
mode = "deterministic"              # "deterministic" | "recency_preserving" | "structured" | "llm_replace"
threshold_percent = 0.95            # Auto-compact trigger AND tail-budget multiplier. See below.
max_context_tokens = 400000         # Also compact at this many tokens, whatever the window (0 = no ceiling).
protect_head = 3                    # Head messages kept verbatim (recency/structured).
protect_tail_min = 20               # Minimum tail messages kept verbatim (recency/structured).
tail_budget_ratio = 0.20            # Tail size as fraction of threshold_percent × context_window.
tool_prune_char_threshold = 200     # Middle tool results longer than this get placeholder-replaced.
summary_model = "zai::glm-5-flash"  # Summary model when [auxiliary] compaction is unset.
max_summary_tokens = 4096           # RESERVED — see note below.
instructions = "Keep decisions, file paths and failing test names"   # What summaries must keep.
show_settings_hint = true           # Show "Change chat.compaction.mode in antre.toml…" footer.
```

### Hiding the settings hint

By default, every compaction notice (web UI compact card and channel
messages) includes a short footer pointing at the config key:

> *Change `chat.compaction.mode` in `antre.toml` (or the web UI settings
> panel) to pick a different compaction strategy.*

Once you know the setting exists, this becomes noise. Set:

```toml
[chat.compaction]
show_settings_hint = false
```

The mode and token counts still ship with every compaction notice — only
the footer is stripped.

All fields are optional. When a field is omitted the default shown above is
used. `deterministic` mode ignores every field except `mode` and
`threshold_percent`.

### Picking a threshold

`threshold_percent` serves two related purposes:

1. **Auto-compact trigger.** When the estimated next request would
   exceed `threshold_percent × input_budget` tokens, `send()` fires a
   compaction pre-emptively. The input budget is the current model's
   context window minus room for its reply (its max output, capped at a
   quarter of the window; an eighth when unknown) and a 2 % safety
   margin. On a 200 K model with 64 K max output the budget is 146 K, so
   the default `0.95` compacts at about 139 K tokens.
2. **Tail-budget multiplier.** For `recency_preserving` and `structured`
   modes, the size of the verbatim tail is
   `threshold_percent × tail_budget_ratio × context_window`. With the
   defaults that's 200 K × 0.95 × 0.20 = 38 K tokens of tail preserved.

Both uses move together: lowering `threshold_percent` compacts earlier
**and** shrinks the preserved tail, which is usually what you want on a
tight context window.

- Lower values (≈ 0.5) compact more aggressively and leave more headroom for
  a new burst of tool calls.
- Higher values (≈ 0.9) delay compaction as long as possible but risk
  blowing through the window on a single large tool result. The config
  validator clamps the effective value to `0.95` as an upper bound so
  auto-compact can't be accidentally disabled.

### Context ceiling

`max_context_tokens` (default `400000`) is an absolute trigger on top of
`threshold_percent`: the session compacts when the next request would
reach the lower of the two. Without it, a 1 M-token model would run to
about 800 K tokens before compacting, which is slow and expensive on every
turn. On models with a window under about 450 K the percentage fires first
and the ceiling changes nothing. Set it to `0` to compact only by window
size. The ceiling also sizes the verbatim tail of `recency_preserving` and
`structured` modes, so a compacted session fits under it.

### What counts toward the trigger

The size of the next request is the larger of:

- what the provider reported for the last request: fresh input, cache
  reads, cache writes and the reply. Cached tokens count: on a cached
  conversation the fresh input alone is a few thousand tokens while the
  context is hundreds of thousands;
- an estimate of the stored history (about four characters per token,
  including tool results, multimodal content and tool-call arguments).

The new message is added to that. Inside a turn, the agent loop prunes old
tool results and, past the window's overflow ratio or the ceiling, stops so
the session is compacted and the turn retried. It uses the same
provider-reported size as a floor under its estimate.

Shared channel sessions compact like any other; their compaction skips the
silent memory turn so room content never reaches owner memory. `/context`
shows the trigger as "Auto-compact at", and the chat shows "Compacting
conversation…" while it runs.

### Choosing the compaction model and instructions

`structured` and `llm_replace` summarize with, in order of precedence:

1. the model named in `/compact <model> …` for that run;
2. the agent's `compaction_model` (agent preset or the `compaction_model`
   / `compactionModel` frontmatter field of an agent file);
3. `[auxiliary] compaction`, set in **Settings → Memory → Compaction**, or
   `chat.compaction.summary_model`;
4. the session's model.

A cheap, fast model is enough (Haiku, GLM Flash, GPT mini). The failover
chain follows the chosen model.

Instructions tell the summary what to keep: `/compact keep the API
decisions and the failing test names`. They come from the `/compact` text,
then the agent's `compaction_instructions`, then
`chat.compaction.instructions` (also in Settings). With instructions, a
`deterministic` or `recency_preserving` session is summarized by a model
(`structured`) for that run, since only a model can follow them.

`/compact [model] [instructions…]` takes the first word as a model only
when it names one on its own: an exact id or name, the `fast` alias, or a
whole part of a model id (`haiku`, `glm`, `openai::gpt-5`). Anything else,
including ordinary words, is instructions. The web UI and channels parse it
the same way.

### When the summary model fails

`structured` and `llm_replace` call a model. That call, and the silent
memory turn before it, go through the provider failover chain
(`[failover]`), so a rate-limited or out-of-credit provider hands over to
the next one. When every provider fails, or none is available, compaction
still happens: `structured` keeps head and tail with a local summary
(`recency_preserving`), `llm_replace` falls back to `deterministic`. The
compact card in the web UI and the channel notice say which model call
failed and why, so a dead summary provider never leaves a session growing
unnoticed. The next turn checks the trigger again.

### Model sizes and model switches

The context window comes from the [model catalog](model-catalog.md) entry of
the session's *current* model, not from a fixed guess. The estimate of the
next request counts the stored history as well as the last turn's usage, so
switching a long session to a model with a smaller window compacts before the
next request instead of failing with `context_window_exceeded`.

When no source knows a model's window, Antre budgets with a conservative
128 K default and the context meter shows `?` and "context window unknown"
rather than a percentage of a guess. Set the size with
`[models.<id>] context_window = …` or a provider-scoped override.

Manual `chat.compact` RPC calls ignore `threshold_percent` for the
trigger check and compact whatever's there, but still use it for the
tail-budget math inside recency-preserving and structured modes.

### Picking a summary model

See [Choosing the compaction model and instructions](#choosing-the-compaction-model-and-instructions).
`max_summary_tokens` is still reserved (beads **antre-8me**): setting it
logs a one-shot warning and the provider's default output limit applies.

## Migration notes

Upgrading from a pre-PR-#653 install? The default changed from implicit
LLM compaction to `deterministic`. If you want the old behaviour back,
set:

```toml
[chat.compaction]
mode = "llm_replace"
```

No other changes needed — `llm_replace` uses the session's primary model
just like the pre-PR behaviour did.

## Tracking issues

- Epic: **antre-dxw** — pluggable compaction modes
- **antre-g37** — config scaffolding, docs, `llm_replace` mode ✓
- **antre-h0c** — `recency_preserving` mode ✓
- **antre-aff** — `structured` mode ✓
- **antre-8me** — `max_summary_tokens` for summary calls *(follow-up; the summary model itself is configurable)*

## Further reading

- `hermes-agent/agent/context_compressor.py` — reference implementation of
  the head + LLM summary + tail strategy that inspired `structured` mode.
- `openclaw/src/agents/compaction.ts` + `pi-hooks/compaction-safeguard.ts`
  — LLM compaction with quality auditing and tool-pair repair.
- `crates/chat/src/compaction.rs` — current `deterministic` mode
  implementation.
