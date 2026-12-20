-- Puzzles live in D1, edited in the D1 console (#31). Rows: 0009_puzzles_seed.sql. Guards: 0010_puzzles_guards.sql
-- (created after the seed, which sets past Dailies). The Worker validates puzzles on load (src/content.ts).

-- A pack of puzzles. `category` groups the pack picker (core PACK_REGIONS); `sort_order` orders it.
CREATE TABLE packs (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 16 AND id NOT GLOB '*[^a-z]*'),
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  category TEXT NOT NULL CHECK (trim(category) <> ''),
  description TEXT NOT NULL CHECK (trim(description) <> ''),
  sort_order INTEGER NOT NULL UNIQUE
) STRICT;

-- One puzzle. `id` is '<pack>-<n>', permanent (saved Solo progress and Daily results name it).
-- `daily_date` is the UTC calendar date ('YYYY-MM-DD') it was or will be the Daily; NULL = not yet.
CREATE TABLE puzzles (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES packs(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Two or more words: a single word has no initials to play with.
  answer TEXT NOT NULL CHECK (trim(answer) <> '' AND instr(trim(answer), ' ') > 0),
  hint TEXT NOT NULL CHECK (trim(hint) <> ''),
  -- Other accepted answers: a JSON array of strings.
  aliases TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(aliases) AND json_type(aliases) = 'array'),
  -- Optional "About this" blurb (#92).
  about TEXT CHECK (about IS NULL OR trim(about) <> ''),
  daily_date TEXT UNIQUE CHECK (daily_date IS NULL OR (daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(daily_date) = daily_date)),
  CHECK (
    substr(id, 1, length(pack_id) + 1) = pack_id || '-'
    AND substr(id, length(pack_id) + 2) GLOB '[1-9]*'
    AND substr(id, length(pack_id) + 2) NOT GLOB '*[^0-9]*'
  )
) STRICT;
CREATE INDEX puzzles_pack_id ON puzzles(pack_id);

-- One row: bumped by triggers on every change to packs or puzzles (0010), so a Worker checks one row, not all
-- of them, to know its in-memory copy is current.
CREATE TABLE content_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL
) STRICT;
INSERT INTO content_version (id, version) VALUES (1, 1);
