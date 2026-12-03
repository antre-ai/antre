-- Per-day request and token counters for API keys (OpenAI-compatible API).
CREATE TABLE IF NOT EXISTS api_key_usage (
    key_id        INTEGER NOT NULL,
    day           TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    requests      INTEGER NOT NULL DEFAULT 0,
    errors        INTEGER NOT NULL DEFAULT 0,
    input_tokens  INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key_id, day, model)
);
