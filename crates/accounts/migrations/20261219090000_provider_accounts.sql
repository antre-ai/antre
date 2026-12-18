-- Provider accounts: the only place Antre keeps an LLM provider credential.
-- See docs/src/providers.md. Times are Unix milliseconds.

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
