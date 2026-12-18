-- Provider account chosen for a webhook's runs; NULL is Automatic.
-- antre-accounts must migrate first: SQLite refuses writes to a table whose
-- foreign key names a missing one.
-- Owned by: antre-webhooks crate

ALTER TABLE webhooks ADD COLUMN account_id TEXT
    REFERENCES provider_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_webhooks_account
    ON webhooks(account_id) WHERE account_id IS NOT NULL;
