-- /goal --check: a command that must pass before a goal counts as done.
-- Owned by: antre-sessions crate

ALTER TABLE session_goals ADD COLUMN check_command TEXT;
