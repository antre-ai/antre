# Export and Import

`antre data` copies an installation to an archive, for a backup or to move to
another machine. The same actions are in the web UI.

```bash
antre data export                          # antre-backup-<date>.tar.gz
antre data export --output my.tar.gz
antre data export --no-provider-keys       # an archive without provider keys
antre data inspect my.tar.gz               # what it holds
antre data import my.tar.gz --dry-run      # what would change
antre data import my.tar.gz
```

Stop the server before an import from the command line, or restart it
afterwards.

## What the archive holds

The configuration, the workspace files, the databases and the conversations.
Session media and [managed files](managed-files.md) are left out unless you ask
for them with `--include-media` and `--include-files`.

## Provider keys

By default the archive holds your [provider accounts](provider-accounts.md),
**with their keys and logins in clear**, so that they work on the other machine.
Keep it like a password. Keys encrypted with the vault are opened first; when the
vault is locked they are left out, and the export names them.

### Without provider keys

`--no-provider-keys` makes an archive that holds none of the keys and logins of
your providers. The accounts stay listed without their key, to fill in after the
import. What is left out:

- the keys and logins in the database, and all of `provider_keys.json` (voice and
  phone keys included) and `oauth_tokens.json`;
- under `[providers]` in `antre.toml`: `api_key`, `setup_token`, the headers
  written in clear, and the password or key in a `base_url`;
- the variables that hold a provider key, both in `[env]` and among those saved
  in the settings: the known ones such as `OPENAI_API_KEY`, those an account names
  with `${NAME}`, and those with the same value as a provider key;
- any other setting of `antre.toml` or `mcp-servers.toml` that repeats one of these
  keys, or that gives a program one of these variables in clear.

The export lists what it took out, by name and never by value: on the command
line, or in the server's log for an export from the web UI. The list is also in the
archive's `manifest.json`. A variable is left out even when a channel or an MCP
server uses it too; the list then says where to set it again.

The export stops when it cannot tell which keys to leave out: a file that is not
valid TOML, or a provider key encrypted with a locked vault. Unlock the vault and
export from the web UI. Other encrypted variables are left out when the vault is
locked.

**This is not an archive without secrets.** It can still hold:

| Where | What |
|-------|------|
| `antre.toml` | Keys of voice, web search and memory written in their own section, channel tokens, other variables of `[env]`, and text in comments, unless they repeat a provider key |
| `mcp-servers.toml` | Keys, headers and variables of MCP servers |
| `antre.db` | Channel tokens, webhook secrets, SSH keys, connector logins and the other saved variables, encrypted or not as they are in your database |
| Conversations, `memory.db`, workspace and agent files, media and managed files | Whatever was written in them, a key pasted in a message included |

Variables of the server's own environment are never in an archive. Set them again
on the new machine.

## What an import does

- **Skip** (default) keeps what you already have; `--conflict overwrite`
  replaces it with the archive's version.
- Accounts are matched by provider and name. Conversations, tasks, webhooks and
  channels find their account again. If it does not exist on this machine, they
  use Automatic.
- Keys are encrypted on arrival if
  [`auth.vault_provider_keys`](provider-accounts.md#encryption) asks for it. If the
  vault is locked, a warning says what is left to do.
- Archives made by earlier versions can be imported too.
