-- Initle 2.0's playable initials and the Daily's schedule (#191): which initials are served, and which one each date.
--
-- Expand only: new tables the running Worker never names.

-- What makes initials playable: one row, edited by the owner in the D1 console.
CREATE TABLE playable_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- A name is well known from this fame on (names.fame: English Wikipedia views a year).
  well_known_fame INTEGER NOT NULL CHECK (well_known_fame >= 0),
  -- Initials are served when at least this many well-known names fit them.
  min_well_known INTEGER NOT NULL CHECK (min_well_known >= 1),
  -- When playable_initials was last rebuilt from the index. NULL asks for a rebuild at the next hourly run: a new
  -- database starts that way, the import sets it when it finishes, and the trigger below does for a changed setting.
  -- Nothing rebuilds otherwise: the index doesn't change between imports.
  rebuilt_at INTEGER
) STRICT;
INSERT INTO playable_settings (id, well_known_fame, min_well_known) VALUES (1, 100000, 15);

-- A changed setting asks for a rebuild, so it takes effect at the next hourly run.
CREATE TRIGGER playable_settings_changed AFTER UPDATE OF well_known_fame, min_well_known ON playable_settings
WHEN NEW.well_known_fame <> OLD.well_known_fame OR NEW.min_well_known <> OLD.min_well_known
BEGIN
  UPDATE playable_settings SET rebuilt_at = NULL;
END;

-- The initials good enough to serve, of any length: derived from the index when a rebuild is asked for, replaced whole.
CREATE TABLE playable_initials (
  initials TEXT PRIMARY KEY CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  -- Names that fit them: those at or above the fame bar, and all of them.
  well_known INTEGER NOT NULL CHECK (well_known >= 1),
  total INTEGER NOT NULL CHECK (total >= well_known),
  -- 1 to the number of rows with no gaps, so a draw picks random numbers and reads only their rows.
  draw_number INTEGER NOT NULL UNIQUE CHECK (draw_number >= 1)
) STRICT;

-- The Daily's initials per calendar date, picked ahead by the hourly job. No foreign key: initials that stop
-- being playable stay the Daily they were.
CREATE TABLE dailies (
  daily_date TEXT PRIMARY KEY CHECK (daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(daily_date) = daily_date),
  initials TEXT NOT NULL CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*')
) STRICT;
-- When initials were last the Daily: a pick doesn't repeat them for a year.
CREATE INDEX dailies_initials ON dailies(initials, daily_date);
