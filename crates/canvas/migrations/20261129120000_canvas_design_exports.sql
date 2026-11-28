-- Exports made from a design, so the web UI can list them again. The file
-- itself is not kept: re-downloading regenerates it from the same version.
CREATE TABLE IF NOT EXISTS canvas_design_exports (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    design_id   TEXT    NOT NULL REFERENCES canvas_designs (id) ON DELETE CASCADE,
    version     INTEGER NOT NULL,
    format      TEXT    NOT NULL,
    created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_canvas_design_exports_design
    ON canvas_design_exports (design_id, id DESC);
