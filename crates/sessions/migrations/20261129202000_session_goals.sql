-- /goal: one goal per session, pursued across turns.
-- Owned by: antre-sessions crate

CREATE TABLE IF NOT EXISTS session_goals (
    session_key  TEXT    PRIMARY KEY,
    objective    TEXT    NOT NULL,
    criteria     TEXT,
    status       TEXT    NOT NULL,
    max_turns    INTEGER NOT NULL,
    turns_used   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    last_reason  TEXT
);
