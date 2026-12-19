# Encryption at Rest (Vault)

Antre includes an encryption-at-rest vault that protects sensitive data
stored in the SQLite database. Environment variables (provider API keys,
tokens, etc.) are encrypted with **XChaCha20-Poly1305** AEAD using keys
derived from your password via **Argon2id**.

The vault is enabled by default (the `vault` cargo feature) and requires
no configuration. It initializes automatically when you set your first
password (during setup or later in **Settings > Authentication**).

Set `auth.vault_enabled = false` to keep password authentication without
encrypting stored secrets at rest. Existing installs keep vault behavior on
upgrade because the default is `true`.

## Key Hierarchy

The vault uses a two-layer key hierarchy to separate the encryption key
from the password:

```
User password
  │
  ▼ Argon2id (salt from DB)
  │
  KEK (Key Encryption Key)
  │
  ▼ XChaCha20-Poly1305 unwrap
  │
  DEK (Data Encryption Key)
  │
  ▼ XChaCha20-Poly1305 encrypt/decrypt
  │
  Encrypted data (env variables, ...)
```

- **KEK** — derived from the user's password using Argon2id with a
  per-instance random salt. Never stored directly; recomputed on each unseal.
- **DEK** — a random 256-bit key generated once at vault initialization.
  Stored encrypted (wrapped) by the KEK in the `vault_metadata` table.
- **Recovery KEK** — an independent Argon2id-derived key from the recovery
  phrase with a fixed domain-separation salt, used to wrap a second copy of
  the DEK for emergency access. Uses lighter KDF parameters (16 MiB, 2
  iterations) since the recovery key already has 128 bits of entropy.

This design means changing your password only re-wraps the DEK with a new
KEK. The DEK itself (and all data encrypted by it) stays the same, so
password changes are fast regardless of how much data is encrypted.

## Vault States

The vault has three states:

| State | Meaning |
|-------|---------|
| **Uninitialized** | No vault metadata exists. The vault hasn't been set up yet. |
| **Sealed** | Metadata exists but the DEK is not in memory. Data cannot be read or written. |
| **Unsealed** | The DEK is in memory. Encryption and decryption are active. |

```
                 set password
Uninitialized ──────────────► Unsealed
                                │  ▲
                     restart    │  │  login / unlock
                                ▼  │
                              Sealed
```

After a server restart, the vault is normally in the **Sealed** state until
the user logs in (which provides the password needed to derive the KEK and
unwrap the DEK). For unattended deployments, Antre can also auto-unseal at
startup from an explicitly configured recovery key.

## Lifecycle Integration

The vault integrates transparently with the authentication flow:

### First password set (`POST /api/auth/setup` or first `POST /api/auth/password/change`)

When the first password is set (during onboarding or later in Settings):

1. `vault.initialize(password)` generates a random DEK and recovery key
2. The DEK is wrapped with a KEK derived from the password
3. A second copy of the DEK is wrapped with the recovery KEK
4. The response includes a `recovery_key` field (shown once, then not returned again)
5. Any existing plaintext env vars are migrated to encrypted

### Login (`POST /api/auth/login`)

After successful password verification:

1. `vault.unseal(password)` derives the KEK and unwraps the DEK into memory
2. Unencrypted env vars are migrated to encrypted (if any remain)

### Password change after initialization (`POST /api/auth/password/change`)

When a password already exists and is rotated:

1. `vault.change_password(old, new)` re-wraps the DEK with a new KEK
   derived from the new password

No new recovery key is generated during normal password rotation.

### Server restart

The vault starts in **Sealed** state unless unattended auto-unseal is
configured. All encrypted data is unreadable until the user logs in or the
configured auto-unseal recovery key is accepted.

### Unattended auto-unseal

For servers that need to recover fully after a reboot or `/update`, set one
of these environment variables:

| Variable | Purpose |
|----------|---------|
| `ANTRE_VAULT_AUTO_UNSEAL_KEY_FILE` | Path to a file containing the vault recovery key. Preferred for Docker/Kubernetes secrets. |
| `ANTRE_VAULT_AUTO_UNSEAL_KEY` | Vault recovery key value directly in the process environment. |

If both are set, Antre logs a warning and uses
`ANTRE_VAULT_AUTO_UNSEAL_KEY_FILE`.

Auto-unseal runs immediately after the vault is opened from SQLite and before
Antre loads provider accounts, persisted environment variables, MCP server configuration, cron
runtime environment, and stored channel accounts. That means encrypted env vars
and channel credentials are available during normal startup rather than only
after a manual browser unlock.

```admonish warning
Auto-unseal trades manual recovery for unattended availability. If an attacker
can read both the Antre database and the configured recovery-key env/file, they
can decrypt vault-protected secrets. Prefer a Docker/Kubernetes secret file over
a plain env var, restrict file permissions, and keep the recovery key out of
`antre.toml`.
```

## Recovery Key

At vault initialization, a human-readable recovery key is generated and
returned in the API response that performed initialization. It looks like:

```
ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789
```

The alphabet excludes ambiguous characters (`I`, `O`, `0`, `1`) to avoid
transcription errors. The key is case-insensitive.

```admonish warning
The recovery key is shown **exactly once** when the vault is initialized.
Store it in a safe place (password manager, printed copy in a safe, etc.).
If you lose both your password and recovery key, encrypted data cannot be
recovered.
```

Use the recovery key to unseal the vault when you've forgotten your
password:

```bash
# Requires an authenticated session (or API key); log in first.
curl -X POST http://localhost:18789/api/auth/vault/recovery \
  -H "Content-Type: application/json" \
  -H "Cookie: antre_session=$ANTRE_SESSION" \
  -d '{"recovery_key": "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789"}'
```

## What Gets Encrypted

Currently encrypted:

| Data | Storage | AAD |
|------|---------|-----|
| Environment variables (`env_variables` table) | SQLite | `env:{key}` |
| Managed SSH private keys (`ssh_keys` table) | SQLite | `ssh-key:{name}` |
| Channel account secrets, including Discord bot tokens | SQLite | `channel:{type}:{account_id}:{field}` |
| Webhook auth/source secrets | SQLite | `webhook:config:{field}` |
| LLM keys and logins added in Antre, depending on `auth.vault_provider_keys` | SQLite | `provider-account:{id}` |
| Voice and phone keys (`provider_keys.json.enc`) | File | `provider_keys` |

The `encrypted` column in `env_variables` and `ssh_keys` tracks whether each
row is encrypted (1) or plaintext (0). When the vault is unsealed, new env vars
and managed SSH private keys are written encrypted. Imported passphrase-protected
SSH keys are decrypted during import and then stored under the vault-managed
key hierarchy. When sealed or
uninitialized, they are written as plaintext.

On the first successful vault unseal after enabling the feature, Antre also
migrates any previously stored plaintext env vars and managed SSH private keys
to encrypted storage in-place. Voice and phone keys (`provider_keys.json`) are
encrypted to a `.enc` copy alongside the original, and the plaintext file is
kept.

### LLM keys and logins

A key that only the vault can open is not available after a restart until
someone logs in: scheduled tasks and channels would stop answering. So
`auth.vault_provider_keys` decides:

| Value | Behaviour |
|-------|-----------|
| `auto` (default) | Encrypted when the server [unseals its vault by itself](#unattended-auto-unseal), readable in `antre.db` otherwise |
| `always` | Encrypted. After a restart these accounts are locked until the vault is unsealed |
| `never` | Readable in `antre.db` |

Accounts declared in `antre.toml` or by a variable of the server's environment are
never locked: Antre does not store their key. Variables saved in the settings are
always encrypted, so accounts that read one are missing until the vault is
unsealed: see
[Variables saved in the settings](provider-accounts.md#variables-saved-in-the-settings). Unsealing the vault encrypts what the
setting asks for, and disabling the vault decrypts it again. See
[Provider Accounts](provider-accounts.md#encryption).

## Vault Guard Middleware

When the vault is in the **Sealed** state, a middleware layer blocks
vault-protected API requests with `423 Locked`:

```json
{"error": "vault is sealed", "status": "sealed"}
```

This prevents the application from serving unreadable encrypted data while
still allowing access to session history and bootstrap payloads that are not
yet stored in the vault.

The guard does **not** block when the vault is **Uninitialized** — there's
nothing to protect yet, and the application needs to function normally for
initial setup. It does not block after the vault was disabled either: the
secrets are already decrypted while Antre waits for its restart.

Allowed through regardless of vault state:

- `/api/auth/*` — authentication endpoints (including vault unlock)
- `/api/bootstrap` — UI bootstrap payload
- `/api/sessions*` — session history and media endpoints
- `/api/gon` — server-injected bootstrap data
- Non-API routes — static assets, HTML pages, health check

## API Endpoints

Vault unlock endpoints are under `/api/auth/vault/`. Every endpoint that can
change vault state — unlock, recovery, initialize, disable — requires an
authenticated session, because unsealing decrypts all stored secrets. Only
`status` is readable without a session. Logging in already unseals the vault
with your password, so the unlock endpoints are only needed when the vault
password differs from the login password or when recovering with the key.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/auth/vault/status` | Returns `{"status": "uninitialized"\|"sealed"\|"unsealed"\|"disabled"\|"error", "restart_required": false}`. `restart_required` is true after a disable, until the restart. |
| `POST` | `/api/auth/vault/initialize` | Initialize the vault for the current login password (session required) |
| `POST` | `/api/auth/vault/unlock` | Unseal with password: `{"password": "..."}` (session required) |
| `POST` | `/api/auth/vault/recovery` | Unseal with recovery key: `{"recovery_key": "..."}` (session required) |
| `POST` | `/api/auth/vault/disable` | Decrypt stored secrets and set `auth.vault_enabled = false`; accepts `{"password":"..."}` when sealed. |

## Disabling The Vault

Use **Settings > Encryption > Disable encryption at rest** to opt out of the
vault while keeping password login. The page asks you to confirm first: your
secrets go back to plaintext on disk. Antre decrypts all known vault-backed data
before writing `auth.vault_enabled = false`; if any decrypt step fails, the flag
is not changed.

After disabling, restart Antre so startup no longer wires the vault into auth,
channel, webhook, env-var, and SSH secret storage. The running process also
stops encrypting new secret writes immediately after a successful disable, and a
sign-in or a password change no longer encrypts the stored ones, so every secret
remains readable in no-vault mode. Until then
**Settings > Encryption** and the banner of every page ask for the restart, with
a button that does it. Local secrets
remain on disk as plaintext, so only use this mode on trusted machines with
appropriate file and disk protections.

Error responses:

| Status | Meaning |
|--------|---------|
| `200` | Success |
| `423 Locked` | Bad password or recovery key |
| `404` | Vault not available (feature disabled) |
| `500` | Internal error |

## Frontend Integration

The vault status is included in the gon data (`window.__ANTRE__`) on
every page load:

```js
import * as gon from "./gon.js";
const vaultStatus = gon.get("vault_status");
// "uninitialized" | "sealed" | "unsealed" | "disabled" | "disabled_until_restart" | "error"
```

Live updates are available via `gon.onChange("vault_status", callback)`.

### Vault banners

When `vault_status` is `sealed`, the UI shows an info banner:

- In the main app shell (`index.html`): a banner linking to
  **Settings > Encryption** for manual unlock.
- On the login page (`/login`): a banner that explains the vault is locked
  and will unlock after successful sign-in.

When it is `disabled_until_restart`, the banner of the main app shell asks for the
restart that finishes the disable, and links to **Settings > Encryption**.

The chat/session UI remains visible while sealed because chat history is not
yet encrypted by the vault.

### Onboarding and localhost

The onboarding wizard's Security step explains that setting a password
also enables the encryption vault for stored secrets. The password
selection card explicitly says: "Set a password and enable the encryption
vault for stored secrets."

On localhost, where authentication is optional, the subtitle mentions
that setting a password enables the vault — giving users a reason to
set one even when network security is not a concern.

When a password is set during first-time setup, the server returns a
`recovery_key` field in the JSON response. The onboarding wizard shows an
interstitial screen with:

- A success message ("Password set and vault initialized")
- The recovery key in a monospace block, whole, whatever the width of the
  screen
- A button that copies it, using the Clipboard API
- A warning that the key will not be shown again
- A **Continue** button to proceed to the next onboarding step

In **Settings > Authentication**, setting a password for the first time
also returns a `recovery_key`. The page keeps the user on Settings long
enough to copy it, then shows a **Continue to sign in** action when the
new password makes authentication mandatory.

If password authentication already exists but the vault is still
uninitialized, **Settings > Encryption** shows an **Initialize vault** form
instead of sending the user back to Authentication. Submitting the current
password initializes the vault, migrates plaintext secrets into encrypted
storage, and returns the one-time recovery key.

Passkey-only setup does not trigger vault initialization (no password to
derive a KEK from), so the recovery key screen is never shown in that flow.

### Vault status in Settings > Encryption

When the vault feature is compiled in, an **Encryption** tab appears in
Settings (under the Security group). It tells the user their API keys
and secrets are encrypted before being stored, and that the vault locks
on restart and unlocks on login.

| Vault state | Badge | What it means |
|-------------|-------|---------------|
| **Unsealed** | Green ("Unlocked") | Your API keys and secrets are encrypted in the database. Everything is working. |
| **Sealed** | Amber ("Locked") | Log in or unlock below to access your encrypted keys. |
| **Uninitialized** | Gray ("Off") | Set a password, or initialize the vault if password authentication already exists. |

When the vault is **sealed**, the page asks for the password. The form for the
recovery key is folded under **Unlock with recovery key**. Submitting calls
`POST /api/auth/vault/unlock` or `POST /api/auth/vault/recovery`, then
refreshes gon data to update the status badge.

### Encrypted badges on environment variables

Each environment variable in **Settings > Environment variables** shows a badge
indicating its encryption status:

| Badge | Style | Meaning |
|-------|-------|---------|
| **Encrypted** | Green | Value is encrypted at rest by the vault |
| **Plaintext** | Gray | Value is stored in cleartext |

A status note at the top of the section explains the current vault state:

- **Unlocked**: "Your keys are stored encrypted."
- **Locked**: "Encrypted keys can't be read — sandbox commands won't
  work." Links to Encryption settings to unlock.
- **Not set up**: "Set a password to encrypt your stored keys." Links
  to Authentication settings.

## Disabling the Vault

To compile without vault support, disable the `vault` feature:

```bash
cargo build --no-default-features --features "web-ui,tls"
```

When the feature is disabled, all vault code is compiled out via
`#[cfg(feature = "vault")]`. Environment variables are stored as plaintext,
and the vault API endpoints return 404.

## Cryptographic Details

| Parameter | Value |
|-----------|-------|
| AEAD cipher | XChaCha20-Poly1305 (192-bit nonce, 256-bit key) |
| KDF | Argon2id |
| Argon2id memory | 64 MiB |
| Argon2id iterations | 3 |
| Argon2id parallelism | 1 |
| DEK size | 256 bits |
| Nonce generation | Random per encryption (24 bytes) |
| AAD | Context string per data type (e.g. `env:MY_KEY`) |
| Key wrapping | XChaCha20-Poly1305 (KEK encrypts DEK) |
| Recovery key | 128-bit random, 32-char alphanumeric encoding (8 groups of 4) |

The nonce is prepended to the ciphertext and stored as base64. AAD
(Additional Authenticated Data) binds each ciphertext to its context,
preventing an attacker from swapping encrypted values between keys.

## Database Schema

The vault uses a single metadata table:

```sql
CREATE TABLE IF NOT EXISTS vault_metadata (
    id                   INTEGER PRIMARY KEY CHECK (id = 1),
    version              INTEGER NOT NULL DEFAULT 1,
    kdf_salt             TEXT    NOT NULL,
    kdf_params           TEXT    NOT NULL,
    wrapped_dek          TEXT    NOT NULL,
    recovery_wrapped_dek TEXT,
    recovery_key_hash    TEXT,
    created_at           TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at           TEXT    NOT NULL DEFAULT (datetime('now'))
);
```

The `CHECK (id = 1)` constraint ensures only one row exists — the vault
is a singleton per database.

The gateway migration adds the `encrypted` column to `env_variables`:

```sql
ALTER TABLE env_variables ADD COLUMN encrypted INTEGER NOT NULL DEFAULT 0;
```
