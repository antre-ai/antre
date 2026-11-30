-- Messages waiting behind a session's active run, kept so a restart does
-- not lose them.
-- Owned by: antre-sessions crate

CREATE TABLE IF NOT EXISTS queued_turns (
    session_key  TEXT    NOT NULL,
    position     INTEGER NOT NULL,
    params       TEXT    NOT NULL,
    steering     INTEGER NOT NULL DEFAULT 0,
    queued_at    INTEGER NOT NULL,
    PRIMARY KEY (session_key, position)
);
