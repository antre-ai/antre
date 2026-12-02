-- How the user organizes the session list: custom groups (sidebar sections)
-- and, per session, its group and whether it is pinned. Kept apart from
-- `sessions` so that organizing never rewrites session metadata.
-- Owned by: antre-sessions crate

CREATE TABLE IF NOT EXISTS session_groups (
    id         TEXT    PRIMARY KEY,
    name       TEXT    NOT NULL,
    position   INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_placements (
    session_key TEXT    PRIMARY KEY,
    group_id    TEXT,
    pinned      INTEGER NOT NULL DEFAULT 0
);
