-- Provider account chosen for a session or a delegated task; NULL is Automatic.
-- antre-accounts must migrate first: SQLite refuses writes to a table whose
-- foreign key names a missing one.
-- Owned by: antre-sessions crate

ALTER TABLE sessions ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_account
    ON sessions(account_id) WHERE account_id IS NOT NULL;
ALTER TABLE delegated_tasks ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_delegated_tasks_account
    ON delegated_tasks(account_id) WHERE account_id IS NOT NULL;
