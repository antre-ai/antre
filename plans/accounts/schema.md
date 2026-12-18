# Provider accounts: one schema for every provider credential

Status: design, waiting for a go. Nothing here is implemented.

An **account** becomes the only thing in Antre that holds an LLM provider
credential. A provider describes where to call; an account says as whom.
Everything that picks a model can also pick an account, or leave it on
Automatic.

## 1. Where credentials live today

### In this model now

| Place | Today | After |
|---|---|---|
| `antre.toml` `api_key`, `setup_token`, `accounts` | read into `ProviderEntry` | accounts that point at the file, secret never copied |
| Named provider variables (`KIMI_API_KEY`...), `ANTRE_PROVIDER` + `ANTRE_API_KEY`, `ANTHROPIC_OAUTH_TOKEN` | read inside each registration function | accounts that point at the variable |
| `env_variables` rows with a provider variable name | reach model re-detection, not the startup registry | same lookup for everyone: process, then `[env]`, then this table |
| `provider_keys.json`, LLM entries | plaintext file, plus an `.enc` copy nothing reads | `provider_accounts` + `provider_credentials` |
| `oauth_tokens.json`, LLM logins (Codex, Copilot, Kimi Code, imported `anthropic`) | plaintext file, never covered by the vault | same two tables |
| `~/.codex/auth.json` | read live after consent | account with origin `external` |
| The same files in the home config dir, when the config dir differs | merged at every start | imported once |
| Model discovery, probes, context probes, daily refresh, model detection | several private copies of the merged config | one account snapshot |
| Image generation, native web search, memory embeddings, OpenAI/Gemini/Groq voice fallback | each has its own chain, some miss UI keys | ask the account store for the provider's Automatic account |
| Importers `openclaw-import`, `hermes-import` | write the JSON files | call the account store |
| `antre auth login/status/logout`, `antre doctor`, `antrectl providers` | file access, or toml and environment only | account store |
| `portable` export and import | copies `provider_keys.json`, forgets OAuth logins | see section 5 |
| Nix modules, Docker examples | `${VAR}` in `settings`, or variables | unchanged mechanism, new example with `accounts` |

### Out, and why

| Place | Why |
|---|---|
| Voice (`voice-*`) and phone entries of `provider_keys.json` | Not LLM providers: no models, no rotation, no limits. The file stays and keeps only these |
| `mcp:<server>` entries of `oauth_tokens.json` | They belong to an MCP server. The file stays and keeps only these |
| Copilot's exchanged API token | A cache of minutes: memory only, rebuilt from the login |
| Web search (Brave, Perplexity...), Firecrawl, reranker keys | Single-purpose service keys with their own config fields |
| MCP servers, channels, connectors, webhooks, SSH keys | Already have their own store and encryption |
| External agents (Claude Code, Codex, ACP) | They use their own login through `env`; Antre never calls the provider for them |
| Provider `headers` | Config only. They may hold a secret, but they describe the endpoint |

## 2. Schema

New crate **`antre-accounts`**: it owns these tables, their migrations, the
import and the resolver. It sits below `providers`, `provider-setup`, `chat`
and `gateway`, and above `config`, `oauth` and `vault`. None of the existing
crates fits: `provider-setup` is above `providers`, and `gateway` is above
everything.

The tables are in `antre.db`, whose pool already sets `foreign_keys(true)`.
Times are Unix milliseconds.

```sql
CREATE TABLE IF NOT EXISTS providers (
    id             TEXT    NOT NULL PRIMARY KEY
                   CHECK (id <> '' AND id NOT GLOB '*[^a-zA-Z0-9._-]*'),
    kind           TEXT    NOT NULL CHECK (kind IN ('builtin', 'custom')),
    origin         TEXT    NOT NULL CHECK (origin IN ('builtin', 'config', 'ui')),
    display_name   TEXT    CHECK (display_name <> ''),
    endpoint       TEXT    CHECK (endpoint <> ''),
    wire_api       TEXT    CHECK (wire_api IN ('chat-completions', 'responses', 'anthropic')),
    automatic      TEXT    NOT NULL DEFAULT 'rotate' CHECK (automatic IN ('rotate', 'first')),
    enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    removed_at     INTEGER,
    CHECK ((kind = 'custom') = (id GLOB 'custom-*')),
    CHECK ((kind = 'builtin') = (origin = 'builtin')),
    CHECK (origin <> 'ui' OR endpoint IS NOT NULL),
    CHECK (kind = 'custom' OR removed_at IS NULL)
) STRICT;

CREATE TABLE IF NOT EXISTS provider_models (
    provider_id TEXT    NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    position    INTEGER NOT NULL CHECK (position >= 0),
    model       TEXT    NOT NULL CHECK (model <> '' AND model NOT LIKE '%::%'),
    PRIMARY KEY (provider_id, model),
    UNIQUE (provider_id, position)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS provider_accounts (
    id          TEXT    NOT NULL PRIMARY KEY CHECK (id GLOB 'acc_?*'),
    provider_id TEXT    NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
    slug        TEXT    NOT NULL
                CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9_-]*'
                       AND length(slug) <= 64 AND slug NOT IN ('auto', 'automatic')),
    label       TEXT    CHECK (label <> ''),
    credential  TEXT    NOT NULL
                CHECK (credential IN ('api_key', 'setup_token', 'oauth', 'none')),
    origin      TEXT    NOT NULL CHECK (origin IN ('ui', 'config', 'env', 'external')),
    position    INTEGER NOT NULL CHECK (position >= 0),
    standby     INTEGER NOT NULL DEFAULT 0 CHECK (standby IN (0, 1)),
    enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    endpoint    TEXT    CHECK (endpoint <> ''),
    login       TEXT    CHECK (login <> ''),
    key_hint    TEXT    CHECK (length(key_hint) BETWEEN 1 AND 4),
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    removed_at  INTEGER,
    CHECK (origin <> 'env' OR (credential IN ('api_key', 'setup_token') AND standby = 1)),
    CHECK (origin <> 'external' OR credential = 'oauth'),
    CHECK (login IS NULL OR credential = 'oauth'),
    CHECK (key_hint IS NULL OR credential IN ('api_key', 'setup_token')),
    UNIQUE (id, provider_id),
    UNIQUE (id, credential, origin)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_accounts_slug
    ON provider_accounts(provider_id, slug) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_accounts_position
    ON provider_accounts(provider_id, position) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS provider_credentials (
    account_id  TEXT    NOT NULL PRIMARY KEY,
    credential  TEXT    NOT NULL CHECK (credential <> 'none'),
    origin      TEXT    NOT NULL,
    reference   TEXT    CHECK (reference <> ''),
    secret      TEXT    CHECK (secret <> ''),
    protection  TEXT    CHECK (protection IN ('plain', 'vault')),
    revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at  INTEGER NOT NULL,
    FOREIGN KEY (account_id, credential, origin)
        REFERENCES provider_accounts(id, credential, origin)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK ((secret IS NOT NULL) =
           (origin = 'ui' OR (origin = 'config' AND credential = 'oauth'))),
    CHECK ((reference IS NULL) = (secret IS NOT NULL)),
    CHECK ((protection IS NULL) = (secret IS NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS provider_account_limits (
    account_id   TEXT    NOT NULL REFERENCES provider_accounts(id) ON DELETE CASCADE,
    kind         TEXT    NOT NULL
                 CHECK (kind IN ('rate_limit', 'quota_5h', 'quota_daily', 'quota_weekly',
                                 'quota_monthly', 'quota_unknown', 'auth', 'billing')),
    retry_at     INTEGER NOT NULL,
    reset_known  INTEGER NOT NULL CHECK (reset_known IN (0, 1)),
    reported_at  INTEGER NOT NULL,
    message      TEXT    NOT NULL DEFAULT '' CHECK (length(message) <= 500),
    PRIMARY KEY (account_id, kind),
    CHECK (retry_at >= reported_at),
    CHECK (kind NOT IN ('auth', 'billing') OR reset_known = 0)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_provider_account_limits_retry
    ON provider_account_limits(retry_at);

CREATE TABLE IF NOT EXISTS provider_aliases (
    old_provider TEXT NOT NULL PRIMARY KEY
                 CHECK (old_provider <> '' AND old_provider NOT GLOB '*[^a-zA-Z0-9._-]*'),
    provider_id  TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    account_id   TEXT,
    origin       TEXT NOT NULL CHECK (origin IN ('config', 'ui')),
    created_at   INTEGER NOT NULL,
    CHECK (old_provider <> provider_id),
    FOREIGN KEY (account_id, provider_id)
        REFERENCES provider_accounts(id, provider_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX IF NOT EXISTS idx_provider_aliases_target
    ON provider_aliases(account_id, provider_id);

CREATE TABLE IF NOT EXISTS provider_model_aliases (
    old_provider TEXT NOT NULL REFERENCES provider_aliases(old_provider) ON DELETE CASCADE,
    old_model    TEXT NOT NULL CHECK (old_model <> ''),
    model        TEXT NOT NULL CHECK (model <> '' AND model NOT LIKE '%::%'),
    PRIMARY KEY (old_provider, old_model)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS provider_credential_imports (
    source      TEXT    NOT NULL PRIMARY KEY CHECK (source <> ''),
    imported_at INTEGER NOT NULL,
    accounts    INTEGER NOT NULL CHECK (accounts >= 0),
    backup_path TEXT
) STRICT;
```

This SQL was run on SQLite 3.54 (twice in a row, then with 24 writes it must
refuse: wrong pairs, duplicates, unknown accounts); Antre bundles 3.50, so part 1
repeats these cases as Rust tests.

References, each in a migration of the crate that owns the table:

```sql
-- antre-sessions
ALTER TABLE sessions ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_account
    ON sessions(account_id) WHERE account_id IS NOT NULL;
ALTER TABLE delegated_tasks ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_delegated_tasks_account
    ON delegated_tasks(account_id) WHERE account_id IS NOT NULL;
-- antre-webhooks
ALTER TABLE webhooks ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_webhooks_account
    ON webhooks(account_id) WHERE account_id IS NOT NULL;
```

```mermaid
erDiagram
    providers ||--o{ provider_models : "prefers"
    providers ||--o{ provider_accounts : "is called as"
    provider_accounts ||--o| provider_credentials : "proves itself with"
    provider_accounts ||--o{ provider_account_limits : "is limited by"
    providers ||--o{ provider_aliases : "replaces"
    provider_accounts |o--o{ provider_aliases : "replaces"
    provider_aliases ||--o{ provider_model_aliases : "renames"
    provider_accounts |o--o{ sessions : "chosen by"
    provider_accounts |o--o{ delegated_tasks : "chosen by"
    provider_accounts |o--o{ webhooks : "chosen by"

    providers {
        TEXT id PK "kimi-code"
        TEXT kind "builtin, custom"
        TEXT origin "builtin, config, ui"
        TEXT automatic "rotate, first"
        TEXT endpoint "UI value only"
    }
    provider_accounts {
        TEXT id PK "acc_..."
        TEXT provider_id FK
        TEXT slug "unique among live ones"
        TEXT credential "api_key, setup_token, oauth, none"
        TEXT origin "ui, config, env, external"
        INTEGER position
        INTEGER standby
        TEXT key_hint "last 4 characters"
        INTEGER removed_at
    }
    provider_credentials {
        TEXT account_id PK, FK
        TEXT reference "where to read it"
        TEXT secret "or the value"
        TEXT protection "plain, vault"
        INTEGER revision
    }
    provider_account_limits {
        TEXT account_id PK, FK
        TEXT kind PK
        INTEGER retry_at
        INTEGER reset_known
    }
    provider_aliases {
        TEXT old_provider PK "custom-kimi-chtibizoux"
        TEXT provider_id FK
        TEXT account_id FK
    }
    provider_model_aliases {
        TEXT old_provider PK, FK
        TEXT old_model PK
        TEXT model
    }
```

### One reason per table

| Table | Reason |
|---|---|
| `providers` | Something for accounts to belong to, and the home of UI settings that `provider_keys.json` held. A value set in `antre.toml` wins and is not copied here |
| `provider_models` | The ordered preferred models of `provider_keys.json`; one row each so no JSON list |
| `provider_accounts` | Who Antre can call a provider as; safe to list, log and send to the UI |
| `provider_credentials` | The only table with a secret, so listing accounts cannot load one |
| `provider_account_limits` | One row per account and window, so a weekly quota no longer hides a 5 h one, and limits survive a restart |
| `provider_aliases` | Old provider ids keep working in sessions, agents, crons and files |
| `provider_model_aliases` | Only for models whose id also changed |
| `provider_credential_imports` | Makes the import run once and remembers the backup |

### Choices worth challenging

- **The provider id is its slug.** It is already the first half of every
  `provider::model` and never changes. Accounts get an opaque id because their
  slug can be reused after a deletion.
- **`origin` and `reference` are separate from the secret.** An OAuth account
  declared in `antre.toml` still needs its tokens stored by Antre. The composite
  foreign key and the CHECKs allow only these pairs: UI and every OAuth login
  Antre made store a secret; config, environment and external ones store a
  reference; `none` has no row at all.
- **`standby`** keeps today's precedence. A key that exists today but is
  shadowed by another one (`KIMI_API_KEY` next to a config key, an `api_key`
  next to a `setup_token`, a UI key under a file key) must not silently join the
  rotation and start costing money. Automatic uses a standby account only when
  the provider has no usable regular account. A limited account is still usable,
  so a limit never wakes a standby one.
- **Accounts are marked removed, not deleted.** With a plain `SET NULL` the
  session would forget which account it lost and could show no notice. The
  credential row and limits are really deleted. A config account that comes back
  (a bad edit, a missing rebuild) takes its old row, so sessions find it again;
  a UI account with a reused slug is a new account.
- **No `is_default`.** The default is the first live account by `position`, so
  two defaults or none cannot happen. Order: file accounts in file order, then
  UI ones, then standby ones. Only UI accounts can be moved.
- **`STRICT`** because SQLite otherwise stores any type in any column.

### What the database does not store

Account status is computed, because it depends on the configuration and the
vault: `ready`, `limited`, `disabled`, `missing` (the variable is not set),
`locked` (vault sealed), `ignored` (a Claude subscription token while
`allow_claude_subscription_tokens` is off). `${VAR}` left unreplaced in the file
counts as `missing`; today it is sent to the provider as if it were the key.

### What each deletion does

| Action | Result |
|---|---|
| Delete a UI account | Credential and limits deleted, row marked removed. Sessions, tasks and webhooks keep the id: they run on Automatic and show "account X was deleted" until the user picks again |
| Remove an account from `antre.toml`, or unset the variable of an environment account | Same, and undone if it comes back. Skipped when the file failed to parse |
| Delete a custom provider | Its accounts as above, then `removed_at` on the provider. `RESTRICT` blocks a real deletion while accounts exist |
| Physically delete an account (no code path, manual SQL) | Credential, limits and aliases cascade; references become Automatic |
| Delete an alias | Its model aliases go; sessions with the old id show "model not found" as today |
| Delete a session, task or webhook | Nothing on the account |

### References that cannot be foreign keys

| Reference | Stored as | Why | Unknown or removed |
|---|---|---|---|
| Crons | `account_id` in the `cron_jobs.data` payload | the job is one JSON document | Automatic, notice on the job |
| Queued turns, quota waits, delegated `spec` | `account_id` in their JSON | replayed `chat.send` parameters | Automatic, notice in the session |
| Channel settings | `account_id` in `channels.config` | JSON, per chat and per user too | Automatic, notice in settings |
| Presets and Markdown agents, `compaction_model`, `[auxiliary]`, `[heartbeat]`, `learning`, `goals`, `[failover]` | account **slug** in the file | people write these files | `antre config check` warning, then Automatic |
| Assistant messages (usage) | `accountId` and `accountLabel` in `history.jsonl` | files, not a table; the label keeps old replies readable | shown as recorded |
| `api_key_usage` | unchanged | it counts Antre API keys, not provider accounts | |

The database cannot check that a session's account belongs to its model's
provider, since the provider is inside the `model` text. `sessions.patch` clears
the account when the model moves to another provider, and the resolver ignores a
mismatch.

In files, the account sits next to the model: `model = "kimi-code::k3"` with
`account = "chtibizoux"`, `compaction_account`, and failover entries accept both
forms:

```toml
[failover]
fallback_models = ["zai-code::glm-5.3", { model = "kimi-code::k3", account = "chtibizoux" }]
```

## 3. Choosing an account at run time

1. Resolve the model: live provider first, then aliases. An alias brings its
   account, unless the caller names one.
2. Named account: use it alone. If it is limited, missing, locked or ignored,
   that is the provider failure, and the normal failover and quota wait follow.
3. Automatic: regular accounts in order. `rotate` moves on at a limit; `first`
   uses only the first and behaves like a named account.
4. Failover entries without an account inherit the named account when they are on
   the same provider. Otherwise another model of that provider would quietly use
   the account the user did not choose.

The registry must build one instance per account with exactly that account's
credential. Today's overlay can fall back to a variable when a token is ignored,
so a call could run on a key the account does not name.

Keys that gain the account: the chain's process-wide quota block (keyed by model
id today, so one pinned account's quota would block the other), plan limits
(keyed by provider, so two accounts overwrite each other), probe back-off,
the "unsupported model" list, live model lists and their cache, the Mistral rate
gate, context probes, metric labels (slug), and `ProviderIdentity`,
`ProviderFailure`, `Refusal` and `quota-waits.json`.

## 4. Migration

### Order at startup

The registry is built before the database is open today. The new order is:
config, open `antre.db`, migrations, vault (with auto-unseal), import, match
accounts with the file and the environment, then the registry and discovery.

`antre-accounts` migrates **first**. SQLite refuses any write to `sessions`
while the table it references does not exist, even with a `NULL` account, so the
tests of `sessions` and `webhooks` must run these migrations too.

### Import from files

Runs when `provider_keys.json` or `oauth_tokens.json` holds an LLM entry:

1. Copy the file to `<name>.pre-accounts.bak`, mode 0600, and sync it. An
   existing backup is kept and the new one gets a number.
2. In one transaction: create the missing providers, preferred models, accounts
   and credentials, then the `provider_credential_imports` row. Read every
   secret back and compare it. Any difference rolls back.
3. After the commit, rewrite the file without the entries that were imported.
   Voice, phone and `mcp:*` entries stay. The stale `provider_keys.json.enc`
   copy is deleted.

A crash before step 2 ends changes nothing. A crash before step 3 runs the
import again: an account with the same provider and secret is skipped, so
nothing is duplicated. A file that cannot be parsed is left alone with an error
in the log and the UI. Files written later by an older binary are imported the
same way. The home config dir's files are only read, once, because another
instance may own them.

| Source | Becomes |
|---|---|
| Single `apiKey`, or the old `{ "provider": "key" }` form | UI account `default` |
| `accounts[]` | UI accounts, same slug, label, order and endpoint |
| `<provider>` and `<provider>#<account>` OAuth tokens | `oauth` accounts, `default` for the bare name |
| `anthropic` in `oauth_tokens.json` | `setup_token` UI account, standby |
| A UI key that a file key shadows today | imported as standby |
| Two accounts both called `default` | the second gets `default-2` |
| `models`, `baseUrl`, `displayName` | `provider_models`, `providers` |
| Ids outside the allowed characters | turned into a slug, the old id kept as label |

### Accounts from the file and the environment

Matched at every start and config reload, never imported: the row holds a
reference (`providers.kimi-code.accounts.chtibizoux.api_key`, `KIMI_API_KEY`) and
the last 4 characters, and only for keys of 16 characters or more. An
environment account whose value equals a file account's is not listed twice.

### `api_key` on a provider

It still starts, for good. `api_key` or `setup_token` on a provider reads as its
first account, `default` (`primary` if that slug is taken). `antre config check`
and the startup log give the replacement, without the key:

```text
warning: providers.zai.api_key is replaced by accounts. Write:
  [[providers.zai.accounts]]
  id = "default"
  api_key = "${Z_API_KEY}"
```

Antre does not rewrite the file: on NixOS it is generated. The UI, the importers
and the CLI stop writing `api_key`. The template, docs and nix example show
accounts only. Validation errors are kept for what is ambiguous: two credentials
in one account, or a duplicate id.

### Sealed vault

Today the vault protects nothing here: the plaintext file always stays, which is
also why a restart works. Encrypting everything would break unattended runs on a
server that restarts sealed. So each credential records its own `protection`,
chosen by a new setting, `auth.vault_provider_keys`:

| Value | Behaviour |
|---|---|
| `auto` (default) | `vault` when the server unseals itself at boot (`ANTRE_VAULT_AUTO_UNSEAL_KEY_FILE`), otherwise `plain` |
| `always` | `vault`; after a restart these accounts are `locked` until the vault is unlocked |
| `never` | `plain` |

- File and environment accounts are never affected. On optilab that is every
  account of the nix file, so they all work after a reboot with the vault sealed.
- A UI account stored `plain` says so, with the two ways to change it.
- `antre.db` and its `-wal` and `-shm` files get mode 0600, and writes to the
  credential table use `secure_delete`, so a replaced key is not left in a free
  page.
- Unsealing encrypts what the setting allows, then rebuilds the registry.
  Disabling the vault decrypts these rows with the others. The encryption
  context is `provider-account:<account id>`, so a ciphertext cannot be moved to
  another account.
- While sealed, a locked login is not refreshed: its new refresh token could not
  be saved, and the login would be lost. `revision` is checked on every token
  write, so the CLI and the server cannot overwrite each other's refresh.

### Going back

An older binary ignores the new tables and column. To get the keys back, restore
the `.pre-accounts.bak` files. Accounts added since the upgrade are not in them.

## 5. Export and import

Adding the tables without touching `portable` would leak keys: the archive holds
a full `antre.db`, and `--no-provider-keys` only skips a JSON file. So:

- `--no-provider-keys` empties `provider_credentials` in the snapshot, before
  the file is compacted.
- With keys, vault rows are decrypted if the vault is open; otherwise they are
  left out and listed as a warning. OAuth logins are included for the first time.
- Import merges the account tables before `sessions`, matches accounts by
  provider and slug, and remaps the ids. A session whose account is unknown falls
  back to Automatic: otherwise one foreign key would reject the whole table.
- Tables are merged by column name. `SELECT *` already fails when an archive
  comes from a version with other columns, and `sessions` gets one more.

## 6. The two custom providers on optilab

```toml
[providers]
allow_claude_subscription_tokens = true

[providers.anthropic]
models = ["claude-opus-5-5"]
automatic = "first"

[[providers.anthropic.accounts]]
id = "personal"
label = "Personnel"
setup_token = "${CLAUDE_CODE_OAUTH_TOKEN}"

[[providers.anthropic.accounts]]
id = "healabs"
label = "Healabs"
setup_token = "${CLAUDE_CODE_HEALABS_OAUTH_TOKEN}"
replaces = "custom-anthropic-healabs"

[providers.kimi-code]
models = ["k3"]

[[providers.kimi-code.accounts]]
id = "main"
label = "Principal"
api_key = "${KIMI_API_KEY}"

[[providers.kimi-code.accounts]]
id = "chtibizoux"
label = "chtibizoux"
api_key = "${KIMI_CHTIBIZOUX_API_KEY}"
replaces = "custom-kimi-chtibizoux"

[failover]
fallback_models = ["kimi-code::k3"]
```

The same in nix:

```nix
providers = {
  allow_claude_subscription_tokens = true;
  anthropic = {
    models = [ "claude-opus-5-5" ];
    automatic = "first";
    accounts = [
      { id = "personal"; label = "Personnel"; setup_token = "\${CLAUDE_CODE_OAUTH_TOKEN}"; }
      {
        id = "healabs";
        label = "Healabs";
        setup_token = "\${CLAUDE_CODE_HEALABS_OAUTH_TOKEN}";
        replaces = "custom-anthropic-healabs";
      }
    ];
  };
  kimi-code = {
    models = [ "k3" ];
    accounts = [
      { id = "main"; label = "Principal"; api_key = "\${KIMI_API_KEY}"; }
      {
        id = "chtibizoux";
        label = "chtibizoux";
        api_key = "\${KIMI_CHTIBIZOUX_API_KEY}";
        replaces = "custom-kimi-chtibizoux";
      }
    ];
  };
};
failover.fallback_models = [ "kimi-code::k3" ];
```

- `replaces` creates the alias, so `custom-kimi-chtibizoux::k3` in an old session
  opens as `kimi-code::k3` on the `chtibizoux` account. A model whose id differs
  goes in `replaces_models = { "old" = "new" }`. Neither provider needs it here.
- **`k3`, not `kimi-k3`.** `kimi-k3` is Moonshot's id. The coding plan answers an
  unknown id with an older model without thinking, so `docs/src/model-catalog.md`
  already maps `kimi-k3` to `k3`. The current nix file writes `kimi-k3` and works
  only through that mapping.
- **`automatic = "first"` for Claude.** The nix file says there must be no
  rotation between the personal and work subscriptions. The default, `rotate`,
  would add it as soon as both are accounts of one provider.
- `KIMI_API_KEY` must be listed. Left as a bare variable next to a declared
  account, it is a standby account and leaves the rotation.
- One failover entry replaces two: Automatic already tries both Kimi plans.
- The variable is `KIMI_CHTIBIZOUX_API_KEY` in the settings but
  `KIMICODE_CHTIBIZOUX_API_KEY` in a comment of the same file. Check which one
  sops defines.
- The old provider blocks must go at the same time. While one is still there, it
  wins over the alias, with a validation warning.

## 7. Open decisions

| # | Question | Recommendation |
|---|---|---|
| 1 | Claude on optilab: `first` or `rotate`? | `first`, as the nix comment asks. Failover can still name the second account |
| 2 | UI keys when the vault does not unseal itself | Keep them readable (`auto`). This is today's protection, stated openly. Set up auto-unseal to do better |
| 3 | Plaintext `.pre-accounts.bak` files | Keep them until the user clicks "Delete backup" in Settings; `antre doctor` mentions them. Deleting a key on a timer is worse |
| 4 | Keys shadowed today | Standby: visible, unused. The alternative, adding them to the rotation, can spend money without a decision |
| 5 | Voice and phone keys | Out of this change. They can get their own table later |
| 6 | Keys of the home config dir when the config dir differs | Import once. Keys added there later no longer appear in the other instance |
| 7 | Account as a metric label | Slug, never label or email |
| 8 | When to drop `api_key` on a provider | No date. It costs one function |

## 8. Found on the way

Read in the code, not reproduced. The first three disappear with this change:

- `hermes-import` writes `api_key`, but the key store reads `apiKey`, so imported
  keys are ignored.
- `openclaw-import` rewrites `provider_keys.json` without `accounts`, so accounts
  added in the UI are lost.
- `antrectl providers save-key` sends `key`, but the server reads `apiKey`.
- External agents inherit the gateway's environment, provider keys included.
  Separate issue.
- `GET /api/config` returns the raw `antre.toml`, inline keys included. Separate
  issue; file accounts with `${VAR}` are not affected.

## 9. Implementation split

Each part owns its files. Part 1 comes first, the others can run side by side.

1. `antre-accounts`: migrations, store, resolver, import, vault, startup order.
2. Registry, pool, failover, limits: `providers`, `agents`, and the four copies
   of the failover chain. Rebase on the discovery retry first.
3. References and commands: `sessions`, `webhooks`, `cron`, `channels`, `tools`,
   `/model`, `/usage`, quota wait.
4. Config: schema, validation, template, nix modules, docs.
5. Importers, `portable`, CLI, voice, memory and image lookups.
6. Web UI: Settings > LLMs, the account choice, reply and limit display, four
   languages, E2E.
