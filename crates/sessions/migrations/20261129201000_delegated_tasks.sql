-- Background sub-agent tasks, kept across restarts.
-- Owned by: antre-sessions crate

CREATE TABLE IF NOT EXISTS delegated_tasks (
    id                 TEXT    PRIMARY KEY,
    parent_session_key TEXT,
    task               TEXT    NOT NULL,
    model              TEXT    NOT NULL,
    preset             TEXT,
    status             TEXT    NOT NULL,
    spec               TEXT,
    attempts           INTEGER NOT NULL DEFAULT 1,
    started_at         INTEGER NOT NULL,
    finished_at        INTEGER,
    result_text        TEXT,
    iterations         INTEGER NOT NULL DEFAULT 0,
    tool_calls_made    INTEGER NOT NULL DEFAULT 0,
    error              TEXT,
    delivered          INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_delegated_tasks_parent ON delegated_tasks(parent_session_key);
CREATE INDEX IF NOT EXISTS idx_delegated_tasks_status ON delegated_tasks(status);

CREATE TABLE IF NOT EXISTS delegated_task_events (
    task_id TEXT    NOT NULL REFERENCES delegated_tasks(id) ON DELETE CASCADE,
    seq     INTEGER NOT NULL,
    at      INTEGER NOT NULL,
    entry   TEXT    NOT NULL,
    PRIMARY KEY (task_id, seq)
);
