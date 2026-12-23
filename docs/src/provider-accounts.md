# Provider Accounts

An account is one way to call an [LLM provider](providers.md): an API key, a
Claude setup token, or a login (Codex, GitHub Copilot, Kimi Code). A provider
can have several: a personal and a work key, two coding plans, two logins.

By default Antre picks the account (**Automatic**). You can also choose one for
a conversation, an agent, a scheduled task or a channel.

## Where accounts come from

| Origin | How to add one | How to change it |
|--------|----------------|------------------|
| Antre | **Settings › Models and providers**, `antre auth login`, an import | **Settings › Models and providers** |
| `antre.toml` | `[[providers.<name>.accounts]]` | In the file |
| Environment | A variable such as `OPENAI_API_KEY`, in the process or in `[env]` | Where the variable is set |
| Another tool | `external_credentials = ["codex-cli"]` | In that tool |

Accounts from a file, the environment or another tool are read-only in
Antre: the page shows where each one comes from. Antre does not copy their key,
only its last four characters, so that you can tell keys apart.

The keys you add in Antre, and every login, are stored in its database,
`antre.db`.

## Adding accounts

### In the web UI

Open a provider's row in **Settings › Models and providers**. The list shows each account with
its name, its origin, the end of its key or who the login belongs to, and its
status. From there you can add an account, rename it, replace its key, log it in
again, disable it, change the order and delete it.

### In `antre.toml`

```toml
[[providers.openai.accounts]]
id = "personal"
label = "Personal"
api_key = "${OPENAI_API_KEY}"

[[providers.openai.accounts]]
id = "work"
label = "Work"
api_key = "${OPENAI_WORK_KEY}"
base_url = "https://proxy.example.com/v1"   # optional, for this account only

[[providers.anthropic.accounts]]
id = "max"
setup_token = "${ANTHROPIC_OAUTH_TOKEN}"    # needs allow_claude_subscription_tokens

[[providers.openai-codex.accounts]]
id = "work"
oauth = true                                # log in from the UI or the CLI
```

| Key | Description |
|-----|-------------|
| `id` | Required and unique for the provider: lower-case letters, digits, `-` and `_`. Other parts of the file use this name |
| `label` | Name shown in the UI. Default: the `id` |
| `api_key`, `setup_token` or `oauth = true` | The credential, one per account. An account with only a `base_url` is for a server that asks for no key |
| `base_url` | Endpoint of this account, instead of the provider's |
| `enabled` | `false` keeps the account without using it |
| `replaces`, `replaces_models` | See [Moving from a custom provider](#moving-from-a-custom-provider) |

Write keys as `${VARIABLE}` rather than in clear. When the variable is not set,
the account shows **Key missing** and is not called.

If an environment account stops being the only one, read
[Standby accounts](#standby-accounts): list its variable as an account too if you
want it in the rotation.

### From the command line

```bash
antre auth status                                         # every account and its status
antre auth login --provider openai-codex                  # log in
antre auth login --provider openai-codex --label Work     # log in one more account
antre auth login --provider openai-codex --account work   # log the same one in again
antre auth logout --provider openai-codex --account work  # forget its tokens
```

These commands work whether the server runs or not. Restart a running server
so that it uses the change. Without `--account` or `--label`, a login goes to the
account with the same owner, then to one that is logged out; otherwise it is
added. `logout` without `--account` logs out every login of the provider.

`antrectl`, which talks to a running server, has `providers accounts list`,
`choices`, `order` and `automatic`.

## Automatic

Automatic tries a provider's accounts in order: those of `antre.toml` in the
order of the file, then yours in the order of the page.

| `automatic` | When an account reaches its limit |
|-------------|-----------------------------------|
| `rotate` (default) | The next account answers |
| `first` | Only the first account is used; the call goes to the [failover chain](rate-limits.md) or waits |

```toml
[providers.anthropic]
automatic = "first"
```

With `rotate`, a rate limit, an empty quota, a refused key or a billing error
moves the call to the next account at once. Server and network errors do not:
they are not about the account. An answer that has started is never moved to
another account.

When a provider has no account that can be called, the call fails and says why
for each one: turned off, variable not set, vault locked. The
[failover chain](rate-limits.md) then takes over.

Voice, memory embeddings, image generation and web search also use a
provider's Automatic account when they have no key of their own. They follow a
change of account at once, except memory embeddings, which read the key when the
server starts: restart after changing it.

### Standby accounts

A standby account is shown but not used, unless the provider has no other
account that can be called. A limited account can still be called later, so a
limit does not wake a standby account.

Antre puts a key on standby instead of spending with it without asking:

- an environment variable, when the provider already has another account;
- a key that a file key was hiding before accounts existed;
- an account imported from another tool, when the provider already has one.

Turn standby off in **Settings › Models and providers** for your own accounts. For a variable,
declare it as an account in `antre.toml`.

## Choosing an account

| For | Where |
|-----|-------|
| A conversation | The account button next to the model picker (on a phone, in the message settings), or `/model openai::gpt-5.6-sol work`; `/model auto-account` goes back to Automatic |
| An agent | Its settings, or `account` and `compaction_account` in its preset |
| A scheduled task, a webhook | Its form |
| The heartbeat | **Settings › Heartbeat**, or `account` in `[heartbeat]` |
| A channel | Its settings |
| A fallback model | `{ model = "...", account = "..." }` in [`[failover]`](rate-limits.md#fallback-models) |
| Compaction | **Settings › Memory**, or `compaction_account` in `[auxiliary]` |

The web UI offers the choice when the provider has several accounts.

A chosen account is the only one used for that model. When it is at its limit,
the failover chain or the wait for the quota takes over, not the provider's other
accounts. A fallback to another model of the same provider keeps the account, so
that nothing is spent on one you did not choose.

Choosing a model of another provider goes back to Automatic.

### When an account is deleted

Whatever used it goes on with Automatic, and the conversation says which
account was deleted until you choose again. Scheduled tasks, webhooks and the
heartbeat say it too, until you save them again. The key and the limits are erased;
only the name stays. An account that comes back in `antre.toml` is recognised, and
the conversations that had chosen it use it again. If the file cannot be read,
its accounts are kept.

## Status and limits

| Status | Meaning |
|--------|---------|
| Ready | Can be called |
| Limited | At a rate limit or a quota, with the time it is tried again |
| Disabled | Turned off by you |
| Key missing, Not logged in | The variable is not set, or the login is gone |
| Vault locked | Encrypted, and the vault is locked |
| Ignored | A Claude subscription token while `allow_claude_subscription_tokens` is off |

Each account has its own limits: one account's empty quota does not stop the
others. Without a reset time from the provider, an account is tried again after
60 seconds for a rate limit, and 15 minutes for a quota, a refused key or a
billing error. Limits are kept when the server restarts. Replacing a key or logging in
again clears them.

A limit does not stop you before its reset: providers often reset early, or a
plan is topped up. Each message you send (in the web chat, through the API or
from a channel) tries the limited accounts again, after the ones that are not
limited. An answer clears the account's limits; a new refusal replaces them
with what the provider now says. Jobs, heartbeats, sub-agents and the automatic
resumption of a [parked run](rate-limits.md#what-happens) keep respecting the
limit until its reset.

To clear a limit without sending a message, press "Try … again now" on the
account's row in Settings → Providers, or call the `providers.accounts.clear_limits`
RPC (`{"provider": "zai-code", "id": "<account id or slug>"}`). The next call,
from any conversation, tries the account.

`antre doctor` lists the accounts that need attention.

## Encryption

`auth.vault_provider_keys` decides whether the keys and logins kept in
`antre.db` are encrypted with the [vault](vault.md):

| Value | Keys added in Antre | After a restart |
|-------|---------------------|-----------------|
| `auto` (default) | Encrypted when the server [unlocks its vault by itself](vault.md#unattended-auto-unseal), readable otherwise | Every account works |
| `always` | Encrypted | These accounts are locked until someone unlocks the vault |
| `never` | Readable | Every account works |

With `always` and a locked vault, conversations, scheduled tasks and channels
use the accounts of `antre.toml` and of the server's environment, which the vault
never locks. If a provider has no other account, its calls fail and say that the vault
is locked, and the [failover chain](rate-limits.md) takes over. You cannot add a key
or log in until the vault is unlocked.

### Variables saved in the settings

The vault encrypts every variable saved in the settings, whatever
`auth.vault_provider_keys` says. After a restart, the accounts that read one are
**Key missing** until someone unlocks the vault, under `auto` and `never` too. This also
concerns an account of `antre.toml` whose `${NAME}` is saved there. To avoid it, do
one of these:

- add the key as an account in **Settings › Models and providers**, and delete the variable;
- set the variable in the environment of the server, or in `[env]`;
- let the server [unlock its vault by itself](vault.md#unattended-auto-unseal).

A readable key says so in **Settings › Models and providers**. `antre.db` can be read by its
owner only.

## Coming from an earlier version

Keys and logins used to be in `provider_keys.json` and `oauth_tokens.json`. At
its first start, Antre moves them to the database, with their names, order and
endpoints. Voice and phone keys stay in `provider_keys.json`, and the
logins of MCP servers in `oauth_tokens.json`.

Before changing a file, Antre copies it next to the original, as
`provider_keys.json.pre-accounts.bak`. **These copies hold your keys in clear.**
Once your accounts work, delete them from **Settings › Models and providers** or by hand;
`antre doctor` mentions them until then. To go back to an earlier version, put them
back under their original name: accounts added since then are not in them.

If the keys must be encrypted and the vault is locked, the files stay as they
are and the move happens when you unlock it. **Settings › Models and providers** tells you when
keys wait for the vault, and when they could not be moved, with the reason.

### Moving from `api_key`

`api_key` or `setup_token` written directly on a provider still works, as an
account called `default`. `antre config check` shows what to write instead:

```toml
# Before
[providers.zai]
api_key = "${Z_API_KEY}"

# After
[[providers.zai.accounts]]
id = "default"
api_key = "${Z_API_KEY}"
```

Antre never rewrites this part of the file.

### Moving from a custom provider

A second key used to need a provider of its own, such as
`custom-kimi-work`. Make it an account, delete the `custom-` section, and name it
in `replaces`:

```toml
[[providers.kimi-code.accounts]]
id = "personal"
api_key = "${KIMI_API_KEY}"

[[providers.kimi-code.accounts]]
id = "work"
api_key = "${KIMI_WORK_KEY}"
replaces = "custom-kimi-work"
replaces_models = { "kimi-k3" = "k3" }   # only for models with another name
```

Conversations, agents and tasks that used `custom-kimi-work::k3` then use
`kimi-code::k3` on the `work` account. While the old section is still in the
file, it wins and `antre config check` says so. To keep two accounts from
replacing each other at a limit, add `automatic = "first"` to the provider.

## For integrations

The `providers.accounts.list`, `.save`, `.remove`, `.reorder`, `.automatic`
and `.choices` RPCs manage accounts, and `providers.accounts.changed` is sent
after a change. No answer holds a key. `sessions.patch` takes `accountId`.
Rotations and limits are counted by `antre_llm_account_rotations_total` and
`antre_llm_account_limits_total`.
