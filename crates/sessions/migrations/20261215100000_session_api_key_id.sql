-- API key that created the session through the OpenAI-compatible API (`/v1`),
-- so the web UI can group those sessions under their key.
-- Owned by: antre-sessions crate

ALTER TABLE sessions ADD COLUMN api_key_id INTEGER;

-- Sessions created before this column carry the key id in their key,
-- `openai:<key id>:<session id>`.
UPDATE sessions
SET api_key_id = CAST(substr(substr(key, 8), 1, instr(substr(key, 8), ':') - 1) AS INTEGER)
WHERE api_key_id IS NULL
  AND key LIKE 'openai:%:%'
  AND substr(substr(key, 8), 1, instr(substr(key, 8), ':') - 1) GLOB '[0-9]*'
  AND substr(substr(key, 8), 1, instr(substr(key, 8), ':') - 1) NOT GLOB '*[^0-9]*';
