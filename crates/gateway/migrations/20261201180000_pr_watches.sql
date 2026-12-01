-- Pull requests opened from a session, watched for checks, conflicts,
-- review comments and their end (merged or closed).
CREATE TABLE IF NOT EXISTS pr_watches (
    session_key           TEXT PRIMARY KEY NOT NULL,
    host                  TEXT NOT NULL,
    owner                 TEXT NOT NULL,
    repo                  TEXT NOT NULL,
    number                INTEGER NOT NULL,
    url                   TEXT NOT NULL DEFAULT '',
    autofix               INTEGER NOT NULL DEFAULT 0,
    status                TEXT NOT NULL DEFAULT 'open',
    last_inline_id        INTEGER NOT NULL DEFAULT 0,
    last_conversation_id  INTEGER NOT NULL DEFAULT 0,
    last_review_id        INTEGER NOT NULL DEFAULT 0,
    reported_failure      TEXT,
    reported_conflict     TEXT,
    wakes                 INTEGER NOT NULL DEFAULT 0,
    updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
