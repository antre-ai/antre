-- Earlier versions of a conversation kept when a message is edited or a reply
-- regenerated. `anchor` is the history index where the versions diverge; the
-- row whose `branch` is NULL is the version currently in the history file.
-- `branch` holds the other versions' messages from the anchor on, with the
-- versions nested inside them.
CREATE TABLE IF NOT EXISTS session_versions (
    session_key TEXT    NOT NULL,
    anchor      INTEGER NOT NULL,
    position    INTEGER NOT NULL,
    prefix_hash TEXT    NOT NULL,
    branch      TEXT,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (session_key, anchor, position)
);
