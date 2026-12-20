-- Why a goal stands where it does, as JSON (a code and its values), so that
-- clients write the sentence in their own language. NULL for free text.
-- Owned by: antre-sessions crate

ALTER TABLE session_goals ADD COLUMN last_reason_code TEXT;
