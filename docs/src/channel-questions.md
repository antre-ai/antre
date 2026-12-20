# Approvals and Questions

When a run needs an answer from the user, Antre asks in the web chat and in the
chat the session is bound to (Telegram, Discord, Slack, Matrix, Microsoft
Teams, WhatsApp, Signal, Nostr, phone calls). Three kinds of request do this:

| Request | Asked when | Answer |
|---------|-----------|--------|
| **Tool approval** | a command needs approval (`tools.exec.approval_mode`), or a tool or sampling request from an MCP server with a `trust` that asks (see [MCP](mcp.md#tool-approval-and-trust-tiers)) | Allow once, Always allow, or Deny |
| **Agent question** | the agent calls the `ask_user` tool | one of its options, or typed text |
| **MCP elicitation** | an MCP server asks for input while a tool runs | the form's choice, typed values, or Decline |

The first answer wins, wherever it comes from: the other places are closed
and told. Scheduled (cron) sessions have nobody to ask, so `ask_user` returns an
error there and the agent decides on its own.

## Questions in the web chat

Agent questions and MCP elicitation forms show as a card above the composer of
their session, like approvals:

- **Agent question**: the question, its options as buttons, and a text field
  when it takes a free answer (no options, or `allow_free_text: true`). Keys
  `1` to `9` pick an option when nothing is being typed; in the text field,
  Enter sends.
- **MCP elicitation**: the server's message and a form. Text, number, integer,
  yes/no, single-choice and multi-choice fields get their own controls; a
  form with any other field falls back to one JSON text field. **Decline**
  refuses the request.
- **Cancel** (or Esc when nothing has been typed) dismisses the question; the
  agent gets `cancelled`.

The card shows how long the question still waits. Stopping the run (the stop
button, `/stop`) cancels its questions. After a reload or a session switch the
card comes back as long as the question waits.

Once answered, an agent question stays in the transcript as a compact
"Question / Answer" entry; the answer reaches the agent as the tool's result,
not as a message from you.

Only a signed-in browser or app that has the session open can answer, never an
API key. The gateway checks every answer against what was offered: an option
that exists, free text only when the question accepts it, and a form that
matches its schema. An answer that does not fit is refused and the question
stays open.

Clients answer with the `questions.answer` RPC
(`{ id, sessionKey, reply }`, where `reply` is `{ type: "choice", index }`,
`{ type: "text", text }`, `{ type: "form", content }`, `{ type: "decline" }` or
`{ type: "cancel" }`) and list pending questions with `questions.list`. The
`questions.requested` and `questions.resolved` events announce them; the
`sessions.switch` result carries the session's `pendingQuestions`. An API key
sees the agent's questions there with `operator.read`, and the forms of MCP
servers only with `operator.approvals`.

## How each channel shows them

Each channel type declares in its capabilities how it can render a question
(`prompts` in the [capabilities reference](channels.md#capabilities-reference)).
When a question fits, it is shown natively; otherwise it is sent as numbered
text.

| Channel | Rendering | Limits before falling back to text |
|---------|-----------|------------------------------------|
| Telegram | Inline keyboard, 2 buttons per row | 20 options, 64-character labels |
| Discord | Message buttons, 5 per row | 25 options, 80-character labels |
| Slack | Block Kit buttons, 5 per row | 25 options, 75-character labels |
| Microsoft Teams | Adaptive Card actions, 3 per row | 10 options, 50-character labels |
| Matrix | Single-choice poll | 20 options, 100-character labels |
| WhatsApp, Signal, Nostr, phone calls | Numbered text | always text |

If a native send fails (for example the platform rejects the buttons), the same
question goes out as text instead, so it never disappears.

The text form looks like this:

```text
Approval needed for `cargo publish`.
1. Allow once
2. Always allow
3. Deny

Reply with a number (1–3) or the option name, or "cancel". Expires in 2 minutes.
```

## Answering

Pressing a button answers directly. Typed replies work on every channel, even
next to buttons:

- a number (`1`), an option name (`deny`), or a short word (`yes`, `y`, `no`,
  `n` for approvals and yes/no questions);
- any text, when the question takes a free answer (an `ask_user` question
  without options, or an elicitation form that is not a single choice);
- `cancel` (also `stop`, `abort`, `never mind`) to dismiss the question.
  Cancelling an approval denies it.

For approvals, **Allow once** (`yes`, `y`, `ok`) runs this call only and
**Always allow** (`always`) works like the web UI button: the exact shell
command, or the MCP tool on a server whose `trust` remembers approvals, stops
asking. `/approve N` keeps its existing meaning, which is Always allow.

A typed message that is not an answer is not lost: it goes to the agent as
usual, and the chat gets a reminder with the pending question.

An elicitation form with several fields takes one `name: value` line per field
(the field title also works as the name):

```text
Full name: Ada Lovelace
age: 36
```

An answer that does not match the form (a word where a number is expected, a
missing required field) gets an explanation, and the question stays open.

## Who may answer

The same rules apply on every channel, checked by the gateway:

- **Approvals** need an [operator](channels.md#operators-privileged-senders) in a direct
  chat, like `/approve`.
- **Agent questions and MCP elicitation** accept an operator, or a sender on
  the account allowlist (OTP-approved senders are on it). An empty allowlist
  only counts in direct chats: in a group, the sender must be an operator or
  listed explicitly.

Anyone else gets a refusal message, and the question stays open for someone
who may answer. Only the chat the question was asked in can answer it.

## Timeouts

| Request | Timeout | What the chat is told |
|---------|---------|-----------------------|
| Tool approval | 120 s (approval manager default) | the request expired and did not run |
| Agent question | `tools.ask_user.timeout_secs` (900 s) | no answer in time, the agent goes on without it |
| MCP elicitation | `mcp.elicitation_timeout_secs` (300 s) | the server stopped waiting |

When a question is answered somewhere else (the web UI, `/approve N`), the chat
is told too, so nobody answers a question that is already closed. The web card
of an unanswered agent question closes at the same timeout.

## Adding a channel

A new channel gets questions with two steps:

1. Declare its `prompts` support in `ChannelType::descriptor()`
   (`crates/channels/src/plugin/channel_type.rs`): `PromptSupport::TEXT`,
   `PromptSupport::buttons(max_options, max_label_chars, per_row)`, or
   `PromptSupport::poll(max_options, max_label_chars)`.
2. For buttons or polls, implement `ChannelOutbound::send_interactive` and send
   button presses to `ChannelEventSink::dispatch_interaction` with the button's
   callback data (`prompt:<id>:<n>`). Channels whose buttons post their value as
   a chat message (Teams `imBack`) need nothing more: that text is recognized.

Typed replies, authorization, timeouts and the text fallback come for free.
