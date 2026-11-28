-- Name browser sessions so they can be listed and revoked one by one.
-- `id` is a public handle: the token itself is never sent back to clients.
ALTER TABLE auth_sessions ADD COLUMN id TEXT;
ALTER TABLE auth_sessions ADD COLUMN device_name TEXT;
ALTER TABLE auth_sessions ADD COLUMN device_kind TEXT;
ALTER TABLE auth_sessions ADD COLUMN last_seen_at TEXT;

UPDATE auth_sessions SET id = lower(hex(randomblob(8))) WHERE id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_sessions_id ON auth_sessions (id);
