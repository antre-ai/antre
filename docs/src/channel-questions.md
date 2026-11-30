# Approvals and Questions in Channels

When a run needs an answer from the user, Antre asks in the chat the session is
bound to (Telegram, Discord, Slack, Matrix, Microsoft Teams, WhatsApp, Signal,
Nostr, phone calls), not only in the web UI. Three kinds of request do this:

| Request | Asked when | Answer |
|---------|-----------|--------|
| **Tool approval** | a command needs approval (`tools.exec.approval_mode`), or a tool or sampling request from an MCP server with a `trust` that asks (see [MCP](mcp.md#tool-approval-and-trust-tiers)) | Allow once, Always allow, or Deny |
| **Agent question** | the agent calls the `ask_user` tool | one of its options, or typed text |
| **MCP elicitation** | an MCP server asks for input while a tool runs | the form's choice, typed values, or Decline |

Web-only sessions keep using the web UI for approvals. `ask_user` in a session
with no channel returns an error to the agent, which then asks in its reply.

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
is told too, so nobody answers a question that is already closed.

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
