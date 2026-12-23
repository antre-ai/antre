# Rate Limits and Quotas

Providers stop answering for two different reasons, and Antre treats them
differently:

- **Rate limits**: too many requests or tokens per minute. Waiting seconds to
  a few minutes fixes them.
- **Quotas**: a plan or subscription allowance is used up (Claude or Codex
  five-hour and weekly windows, the GLM coding plan, monthly credits). Waiting
  until the reset fixes them.

Billing problems (no credit left) and authentication errors are neither:
waiting does not help, so they fail immediately with a clear message.

## How errors are recognised

Each provider turns a failed HTTP response into a typed error from its
status, headers and body:

| Provider | Where the reset comes from |
|---|---|
| Any | `Retry-After` (seconds or HTTP date) |
| Anthropic API keys | `anthropic-ratelimit-*-reset` (RFC 3339, the exhausted bucket) |
| Claude subscription | `anthropic-ratelimit-unified-reset` and the window in `...-representative-claim` |
| OpenAI | `x-ratelimit-reset-requests` / `-tokens` (durations such as `6m0s`) |
| Codex subscription | `x-codex-{primary,secondary}-reset-after-seconds` and window minutes, or `resets_at` / `resets_in_seconds` in the body |
| Z.AI / GLM coding plan | error codes 1308 / 1310 with a time such as `2026-11-28 03:15:42` in the message |
| Kimi Code | the plan's `GET {base_url}/usages`, asked after the refusal (see below) |

A 429 whose body says the balance is used up (Z.AI error 1113, "insufficient
balance", "no resource package") is a billing error, not a rate limit.

Times printed without an offset are read in the provider's timezone from the
model catalog (`rate_limit_tz`; China Standard Time, UTC+8, for Z.AI), never
in the server's local zone. Every instant is stored in UTC. A parsed reset in
the past or more than eight days ahead is treated as unknown.

Kimi names the window that ran out (5 hours, month) but not its reset, and its
`Retry-After: 30` is not about the quota. Antre then asks the plan's usage
endpoint with the same credentials, for the `kimi-code` provider and for custom
providers whose `base_url` is the Kimi Code API (`https://api.kimi.com/coding/v1`
or `https://api.kimi.ai/coding/v1`), and nowhere else. The lookup stops after 5 s
and its answer is kept for a minute. When it fails, or does not list the window
that ran out, the reset stays unknown.

## Fallback models

```toml
[failover]
fallback_models = [
  "openai::gpt-5.6-sol",
  { model = "anthropic::claude-sonnet-5-5", account = "work" },
]
```

Models are tried in order. A plain name uses the provider's
[Automatic account](provider-accounts.md#automatic); with `account`, only that
one is called. A fallback to a model of the same provider keeps the account
chosen for the conversation, unless it names its own.

## What happens

0. **The provider has several accounts**: the call first moves to the
   provider's next account that is not limited (see
   [Several accounts per provider](providers.md#several-accounts-per-provider));
   the steps below apply once every account is limited. When an account is
   chosen, or with `automatic = "first"`, no other account is tried. Each
   account has its own limits.
1. **A fallback exists** (`failover.fallback_models` or other chain entries):
   the run moves on to the next provider, and the exhausted one is skipped
   until its reset instead of for a fixed minute.
2. **Short rate limits** (a minute or less): the run retries in place with
   backoff.
3. **Every provider is out and a reset is known** within
   `chat.quota_wait.max_wait_hours` (default 6 h): the run is parked. The
   chat shows which quota is used up, when the run resumes, a "Try now" and a "Stop waiting" button;
   channels (Telegram, Discord, Signal...) get a message saying when the run
   resumes, in your timezone. At the reset (plus up to 30 s of jitter) the run
   resumes with the same message, which is not stored twice.
4. **Every provider is out and the quota's reset is unknown**: the run is
   parked too, and tried again every 15 minutes, for
   `chat.quota_wait.max_wait_hours` in all. The chat says that the reset time
   is unknown and shows the next attempt; a channel is told once, not at each
   attempt.
5. **One provider is out, others failed otherwise**: the run is parked as
   well. When another provider only had a server error, a timeout or a network
   error, it may recover long before the reset: the run is tried again after 1,
   2, 4, 8, then every 15 minutes, until the reset if that comes first. The chat
   shows the reset and the next attempt separately. A refused key or a billing
   problem does not prevent the wait, and the message says what to fix.
6. **Reset too far away, or still refused after the longest wait**: the run
   fails with a message naming the provider, the window and, when known, the
   reset time.
7. **No provider hit a limit**: the run fails at once with one short reason per
   provider ("openai: key refused; zai-code: unavailable"). The providers' own
   answers are only in the server's logs.

An error in the request itself (context window exceeded, invalid request) never
waits, even when another provider is out of quota: no wait would fix it. The
context is compacted or the error shown, as for a single provider.

When every provider of the chain is out, the run waits for the one most likely
to come back first, whatever their order, including providers skipped because
they were already known to be out. A known reset counts at its time, an unknown
one on a window of a day or less at the next attempt, and an unknown weekly or
monthly one last: a monthly limit does not hide a 5-hour one.

Each move to another provider shows in the web chat: which provider refused
and why (quota with its reset time, rate limit with the wait, billing,
authentication, unavailable), which provider is tried next, and how many have
refused so far. When none is left, the chat says so before the error. The
event is a `chat` event with `state: "provider_failover"` and the fields
`provider`, `model`, `reason`, `resetsAt` (ms), `retryAfterMs`, `detail`,
`next`, `attempt` and `total`.

Parked runs are saved in `data_dir()/chat/quota-waits.json` and rescheduled
after a restart; a reset that passed while Antre was down resumes right away.
Cancel with "Stop waiting" in the chat, or with the `chat.cancel_quota_wait` RPC
(`{"sessionKey": "..."}`). "Try now", or the `chat.retry_quota_wait` RPC (same
parameter), clears the limit of the account that stopped the run and sends the
run at once, as if you had sent it again: it tries the limited accounts. If the
provider still refuses, the run is parked again with its new answer.

A message you send also tries the limited accounts, even before their reset
(see [Status and limits](provider-accounts.md#status-and-limits)). The "Retry"
button of a failed run clears the limit of the account it names first.

While a run is parked the web UI shows it as waiting, not running: the end of
the thread reads "kimi-code quota used up — resuming automatically at 14:30
(in 42 min)", or "reset time unknown — next attempt at 14:30", with a "Stop
waiting" button, and the session's row in the sidebar shows a clock with the
same time on hover. Stopping the wait also pauses the session's active goal.
Parking broadcasts a `chat` event with `state: "quota_wait"`, `provider`,
`resetsAt` (epoch milliseconds, `null` when unknown), `nextAttemptAt` and
`reasons` (the problems to fix, as `{provider, reason}`); the resumed run's own events, or `quota_wait_cancelled`, end
the wait. `sessions.list` and `sessions.switch` carry `quotaWait`
(`{provider, resetsAt, nextAttemptAt, reasons}` or `null`) so a reload shows the same state.

A parked run keeps its session: messages sent while it waits are queued behind
it, and they run after it resumes, or right away if you cancel the wait. See
[Reliable delivery and session lanes](delivery.md#one-run-per-session).

```toml
[chat.quota_wait]
enabled = true
max_wait_hours = 6
```
