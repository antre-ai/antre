-- Sites a session allowed "always" for its sandbox, outside the trusted list.
CREATE TABLE IF NOT EXISTS sandbox_trusted_sites (
    session_key TEXT    NOT NULL,
    domain      TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (session_key, domain)
);
