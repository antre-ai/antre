-- Agent replies that arrived while nobody had the session open; the session
-- list shows the count. Reset when the session is seen.
-- Owned by: antre-sessions crate

ALTER TABLE sessions ADD COLUMN unread_replies INTEGER NOT NULL DEFAULT 0;
