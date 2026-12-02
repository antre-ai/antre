-- Sync deletes and reads chunks by file path, and deleting a file row
-- cascades to its chunks; without this index each one scans the table.
CREATE INDEX IF NOT EXISTS idx_chunks_path ON chunks(path);
