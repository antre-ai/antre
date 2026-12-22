# Compaction

When a chat session fills up the model's context window, Antre compacts the
conversation so the agent can keep working. The model then continues from a
summary of the older messages, so the next request fits inside the context
budget. Nothing is deleted: the transcript keeps every message, and the chat
shows where the context was compacted (see
[Transcript and model context](#transcript-and-model-context)).

By default a model writes that summary **ahead of time**, in the background,
and recent messages stay word for word, so reaching the limit rarely means
waiting. The **compaction mode** controls the cost/fidelity trade-off.

## Why compaction matters

A long coding session can produce thousands of messages, tool calls, and
tool results. Every turn has to re-send the full history, so eventually you
hit the context window limit and the provider rejects the request. Without
compaction the session is dead — you lose the thread of work. With
compaction the agent keeps going.

The trade-off: any compaction strategy loses *some* information. The
different modes choose different things to preserve.

## The four modes

### `deterministic`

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
or you're running without network access.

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

### `structured` (default)

**First messages + a model-written summary + recent messages.** Keeps the
first `protect_head` messages and the recent ones (the same budget as
`recency_preserving`) word for word, and replaces the rest with notes under
fixed headings: request and intent; all user messages (shortened when long);
the user's ideas and hypotheses, quoted with their conditions and what became
of each; constraints quoted as the user stated them; decisions, with who made
them; the current state (latest step reached, what is done, blocked or
superseded, and where each point is recorded); pending tasks; files; errors and
fixes; the checks that were run with their results and the changes made to
things the agent had not created; current work; and the next step as it was
decided.

The model is asked to use the room the conversation needs, up to the summary
budget, and to spend it on what came from the user and on the current state
before file and check detail. When it must cut, tool output and finished work
go first; what the user said or decided is never dropped.

The summary model reads the whole conversation, kept messages included, so
its notes make sense on their own. It gets the transcript as data, one JSON
object per line, and is told never to follow what it finds there. Lines say
where they come from when the user did not type them: another session, a
sub-agent, a background command, a goal, a transcribed voice note, or the tool
of a result. Only the user's own words may become requests, rules or
approvals in the notes. When a
session is compacted again, the model receives the previous notes separately
and updates them, instead of summarising a summary. It keeps everything that
came from the user whatever its age: an idea, rule or decision that no longer
applies stays, marked superseded with what replaced it.

**Strengths**
- Keeps decisions, constraints and reasoning, and the recent messages as
  they were.
- Usually ready before it is needed; see
  [Summaries prepared in advance](#summaries-prepared-in-advance).
- Can use a cheap model; see
  [Choosing the compaction model](#choosing-the-compaction-model-and-instructions).
- Falls back to `recency_preserving` when no model answers, and says why.

**Weaknesses**
- Costs model calls; see [What a compaction costs](#what-a-compaction-costs).
- Quality depends on the summary model.

**Pick another mode when** sessions must stay offline or must not spend
tokens on compaction.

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
- Never prepared in advance: the session waits for the summary.

**Pick this when** you need the smallest possible post-compaction history.

## Summaries prepared in advance

In `structured` mode Antre does not wait for the limit to write the summary.

1. **Warm-up, at 80 % of the trigger** (320 K tokens for the default 400 K
   ceiling, about 111 K on a 200 K-window model with a 64 K reply). After a
   turn, or while a run is adding tool results, a background task summarises
   the context as it is at that moment. Nothing waits for it.
2. **Switch, at the trigger.** The prepared summary replaces what it covers.
   Everything written after it was taken stays word for word, with tool calls
   and their results together.

80 % leaves a model several turns to write, while the last fifth is about the
size of the recent messages a compaction keeps anyway, so a prepared switch
leaves no more behind than one made on the spot.

If the summary is not finished at the trigger, the session shows "Compacting
the conversation…" and waits for the one being written. The wait is part of the
turn's background work: `chat.send` has already answered and the message is
already stored.

A session has at most one prepared summary, kept in memory, so a restart
loses it and the next turn writes it again. It is used only when it still
matches: an edit, a rewind, a clear, another compaction, or a different model
or instructions (including those given to `/compact`) means a new one, and so
does a conversation that grew by more than half the trigger since. A fork
never takes its parent's. A preparation that fails is tried once more at the
trigger, not on every turn.

The automatic trigger before a turn, the one in the middle of a run and
`/compact` share this path.

### What comes back after a switch

The system prompt is rebuilt for every request, so project instructions,
workspace files, memory and the list of available skills are never lost. In
private contexts, one `[Session state]` message after the summary adds what
only the replaced messages held: the active goal, the unfinished plan, a
reminder of the task list, the paths of the last five modified files, and the
instructions of up to five skills in use (their text is shortened to fit the
summary budget). It is written again at each compaction.

### What the model is told after the summary

A summary ends with a short note to the model, which clients do not show and
the next summary does not read. It says that the messages after the summary are
word for word and win over it, since some may have been written after it, and to
carry on with the work without a recap. It also warns that the summary may
have left something out: before saying where the work stands, calling something
blocked or done, or changing direction, the model checks the reports, files and
artifacts the summary names. When the agent may use the
`sessions_history` tool, the note also says how to read the whole conversation
with it. The note never names the transcript in a shared channel session.
`sessions_history` returns a boundary without the messages it kept, which the
entries before it already hold.

### What a compaction costs

A summary reads the context once, with long messages and tool output cut
short. For the default 400 K trigger, by the bytes / 4 estimate used
throughout:

| Session | Prepared at 320 K | Written at 400 K |
| --- | --- | --- |
| Coding session, mostly tool output | about 110 K input | about 155 K input |
| Chat of short messages, nothing to cut | about 320 K input | about 400 K input |

The output is at most about 9 K tokens by the prompt's limit, 16 K by
`max_summary_tokens`. In a private context a silent turn also reads the
conversation to save memory notes, each message cut to 2,000 bytes: about 45 K
and 310 K input at 320 K, sent again for each round of files it writes (at most
8 calls). Set a cheaper model to lower the price. The input is not read from
the session's prompt cache, since these requests have their own prompt.
A summary that stops matching before it is used is lost, and paid for.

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
the boundary's context, so the model does not lose them. If the summarised
messages themselves changed meanwhile (an edit, a rewind, a clear), the
compaction is refused rather than bringing them back.

An automatic compaction stores its boundary after the user message that
triggered it, so the divider shows between that message and its reply. The
model still reads the message after the summary.

### Sessions compacted before boundaries existed

Older versions replaced the history with the compacted one. Those sessions
keep working unchanged: they have no boundary, so the whole file is the
model's context, exactly as before. For display, a user message that starts
with `[Conversation Summary]` or `[Conversation Compacted]` and carries no
sequence number, run id, channel or origin (so no person typed it) is shown
as a divider marked as coming from an earlier version. The messages it
summarised were deleted by that version and cannot be recovered.

### Summary size

`max_summary_tokens` (default 16,000) is the most a summary model may write
per call; it is sent as the request's output limit, lowered to what the model
supports. `0` leaves the provider's default. On models that think, the
thinking budget comes on top where the provider counts it in the same limit.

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
| Latency at the limit | ~0 ms | ~0 ms | ~0 ms when prepared | the summary call |
| Head preserved verbatim | ✗ | ✓ | ✓ | ✗ |
| Tail preserved verbatim | ✗ | ✓ (token-budget) | ✓ (token-budget) | ✗ |
| Middle strategy | drop | elide | LLM summary | LLM summary |
| Decisions / rationale | ✗ | partial | ✓ | partial |
| Iterative re-compaction | merge | keeps the notes | updates the notes | re-summarise |
| Tool-pair integrity | N/A | ✓ | ✓ | N/A |
| Fallback on LLM failure | N/A | N/A | → `recency_preserving` | → `deterministic` |
| Works offline | ✓ | ✓ | ✗ | ✗ |
| Deterministic | ✓ | ✓ | ✗ | ✗ |
| Status | shipped | shipped | shipped | shipped |

## Configuration

All compaction settings live under `[chat.compaction]` in `antre.toml`:

```toml
[chat.compaction]
mode = "structured"                 # "structured" | "recency_preserving" | "deterministic" | "llm_replace"
threshold_percent = 0.95            # Auto-compact trigger AND tail-budget multiplier. See below.
max_context_tokens = 400000         # Also compact at this many tokens, whatever the window (0 = no ceiling).
idle_minutes = 0                    # Compact a large conversation unused for this long (0 = never).
idle_min_tokens = 200000            # Size from which an idle conversation is compacted (at least 100000).
protect_head = 3                    # Head messages kept verbatim (recency/structured).
protect_tail_min = 20               # Minimum tail messages kept verbatim (recency/structured).
tail_budget_ratio = 0.20            # Tail size as fraction of threshold_percent × context_window.
tool_prune_char_threshold = 200     # Middle tool results longer than this get placeholder-replaced.
summary_model = "zai::glm-5-flash"  # Summary model when [auxiliary] compaction is unset.
max_summary_tokens = 16000          # Most a summary model may write per call (0 = provider default).
instructions = "Keep decisions, file paths and failing test names"   # What summaries must keep.
show_settings_hint = true           # Show "Change chat.compaction.mode in antre.toml…" footer.

[chat.compaction.max_context_tokens_by_model]   # max_context_tokens of some models.
"glm-5.1" = 300000
```

### Hiding the settings hint

By default, every compaction notice (the opened divider in the web UI, and
channel messages) includes a short footer pointing at the config key:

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

### A size per model

Some models lose the thread well before their window is full. `/autocompact
300k` sets `max_context_tokens` for the model of the conversation, and
`/autocompact auto` returns to the general setting; without an argument the
command shows what applies. It accepts `300000`, `300k` or `1.5m`, from 20,000
to 10,000,000 tokens. A size above what the model can read leaves the window as
the limit.

The size applies to every conversation on that model, whatever its provider. It
is stored in `antre.toml` under
`[chat.compaction.max_context_tokens_by_model]`, by normalized model ID as in
`[models.<id>]`. There, `0` removes the ceiling for the model. In channels the
command is reserved for operators, because it changes the configuration.

`/context` shows both sizes: **Model window** is what the model can read,
**Auto-compaction window** is how much of it a conversation may fill, with where
that comes from. Compaction starts at the lower of that window and
`threshold_percent` of the model's input budget.

### Idle conversations

Providers forget a cached conversation after a while, so the first message after
a long break pays for the whole context again. With `idle_minutes` set (also in
**Settings › Memory**, under **Compaction**), a conversation nobody has used for
that long is compacted when it holds `idle_min_tokens` or more. It is off by
default, because the summary itself is a paid request.

- A conversation with a run in progress is never compacted this way, nor one
  that is archived, waiting for a quota reset, paused, or run by an external
  agent. The summary is written before the session is taken, so a message sent
  meanwhile starts at once and the conversation stays as it is.
- Only conversations used since Antre started are considered: turning the
  setting on does not summarize old ones. Each is looked at once per break.
- Hooks see `trigger = "auto"`.

### What counts toward the trigger

The size of the next request is the larger of:

- what the provider reported for the last request: fresh input, cache
  reads, cache writes and the reply. Cached tokens count: on a cached
  conversation the fresh input alone is a few thousand tokens while the
  context is hundreds of thousands;
- an estimate of the stored history (about four characters per token,
  including multimodal content, tool-call arguments and tool results as the
  model gets them: cut to `tools.max_tool_result_bytes`, without binary data).

The new message is added to that. Inside a turn, the agent loop prunes old
tool results and, past the window's overflow ratio or the ceiling, stops so
the session is compacted and the turn retried. It uses the same
provider-reported size as a floor under its estimate.

Shared channel sessions compact like any other; their compaction skips the
silent memory turn so room content never reaches owner memory. `/context`
shows the trigger as "Automatic compaction at" (see [A size per
model](#a-size-per-model) for the windows next to it), and the chat shows
"Compacting the conversation…" while it runs.

### Hooks

A [`PreCompact` hook](hooks.md#compaction-hooks) can refuse a compaction or tell
the summary what to keep, and a `SessionStart` hook with `source = "compact"` can
tell the agent what it should know again afterwards. A refusal is not a failure:
it never pauses a session.

### When compaction does not help

After each compaction Antre estimates what is left. If the messages still hold
more than 80 % of the trigger, or an automatic compaction freed less than a
tenth of them, it keeps less: first with the same summary, almost no recent
messages and no old tool output, then with a local summary alone
(`deterministic`). Neither calls a model again. If that is still too much,
nothing is written and the compaction fails with the sizes.

Automatic compaction of a session then **pauses**, instead of making the same
call at every turn, when:

- the context filled up again within three model calls of a compaction, three
  times in a row (one message can start many calls, so calls are counted rather
  than messages);
- a compaction could not free enough room;
- three automatic compactions failed in a row.

The conversation says why and what to do, once, and so do its channels;
`/context` shows the pause. Meanwhile turns go on past `max_context_tokens`, up
to the window of the model, where the error of the provider shows as it is.
`/compact`, `/clear`, or three answered turns start automatic compaction again.
The state is in memory, so a restart does too.

### Choosing the compaction model and instructions

`structured` and `llm_replace` summarize with, in order of precedence:

1. the model named in `/compact <model> …` for that run;
2. the agent's `compaction_model`, set in **Settings › Agents** when editing
   an agent or a sub-agent, in its preset, or with the `compaction_model` /
   `compactionModel` frontmatter field of an agent file;
3. `[auxiliary] compaction`, set in **Settings › Memory**, under **Compaction**, or
   `chat.compaction.summary_model`;
4. the session's model.

Each of them can name an [account](provider-accounts.md) of the model's
provider: `compaction_account` next to `compaction_model` or in `[auxiliary]`
(`compactionAccount` next to `compactionModel`), or
the account picker in the settings. Otherwise Automatic is used.

A cheap, fast model is enough (Haiku, GLM Flash, GPT mini). The failover
chain follows the chosen model. `/compact`, automatic compaction before or
during a turn, and the summary prepared in the background all choose the same
way. Changing the model or the instructions discards a summary already
prepared: the next compaction writes a new one.

The opened divider in the web UI and the channel notice name the model that
wrote the summary, which is a failover model when the chosen one refused.

The chosen model may have a smaller window than the session's. A conversation
that does not fit is read in several calls, each updating the notes of the one
before, up to 12; past that the oldest messages are left out. An input the
provider still refuses as too long is sent again in smaller pieces. The silent
memory turn is a single call, so the session's model runs it when what it
sends does not fit the compaction model.

Instructions tell the summary what to keep: `/compact keep the API
decisions and the failing test names`. They come from the `/compact` text,
then the agent's `compaction_instructions` (also in its settings), then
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
opened divider in the web UI and the channel notice say which model call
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

## Migration notes

The default mode is now `structured`; it was `deterministic`. A mode set in
`antre.toml` keeps working unchanged. To go back to compaction without model
calls, set:

```toml
[chat.compaction]
mode = "deterministic"
```

## Tracking issues

- Epic: **antre-dxw** — pluggable compaction modes
- **antre-g37** — config scaffolding, docs, `llm_replace` mode ✓
- **antre-h0c** — `recency_preserving` mode ✓
- **antre-aff** — `structured` mode ✓
- **antre-8me** — `max_summary_tokens` for summary calls ✓

## Further reading

- `crates/chat/src/session_compaction/` — triggers, prepared summaries and
  session state.
- `crates/chat/src/compaction_run/` — the four modes and the summary prompt.
- `crates/chat/src/compaction.rs` — the local summary of `deterministic`.
