-- Initle 2.0's answer checking (#190): the owner's settings and rulings over the names index, and the review queue
-- that feeds the rulings.
--
-- Expand only: new tables the running Worker never names.

-- The owner's settings for the names index: one row, edited in the D1 console.
CREATE TABLE name_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- A name is well known from this fame on (names.fame: English Wikipedia views a year). Only well-known names are
  -- offered as a correction or listed as famous names missed; any name counts when typed right.
  well_known_fame INTEGER NOT NULL CHECK (well_known_fame >= 0)
) STRICT;
INSERT INTO name_settings (id, well_known_fame) VALUES (1, 100000);

-- The owner's rulings, read before the index: a spelling that counts though the index lacks it (allow), or that
-- doesn't though the index has it (deny). Written by hand in the D1 console; the yearly import never writes here.
CREATE TABLE name_rulings (
  initials TEXT NOT NULL CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  match_key TEXT NOT NULL CHECK (length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'),
  ruling TEXT NOT NULL CHECK (ruling IN ('allow', 'deny')),
  -- The name an allowed spelling counts as, so a find is always a names row, counted once however it was typed.
  -- RESTRICT: a ruling outlives the imports, so a name can't be deleted from under one.
  name_id INTEGER REFERENCES names(id) ON DELETE RESTRICT,
  PRIMARY KEY (initials, match_key),
  CHECK ((ruling = 'allow') = (name_id IS NOT NULL))
) STRICT;
-- Deleting a name looks for the rulings that allow it.
CREATE INDEX name_rulings_name_id ON name_rulings(name_id) WHERE name_id IS NOT NULL;

-- The review queue: entries that may need a ruling, counted per kind, initials and text. It has no player column,
-- so it outlives every account: it is language data, not personal data.
CREATE TABLE entry_reviews (
  -- corrected: an entry the check offered a correction for. not_counted: one it found no name for.
  -- should_count, should_not_count: a player's report from the reveal.
  kind TEXT NOT NULL CHECK (kind IN ('corrected', 'not_counted', 'should_count', 'should_not_count')),
  initials TEXT NOT NULL CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  -- As typed, in lowercase with single spaces, so the same text adds to one row. At most core ENTRY_MAX_LENGTH.
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 80),
  -- The name a corrected entry was corrected to. The row goes with the name: without it there is nothing to review.
  corrected_name_id INTEGER REFERENCES names(id) ON DELETE CASCADE,
  count INTEGER NOT NULL CHECK (count >= 1),
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (kind, initials, text),
  CHECK ((kind = 'corrected') = (corrected_name_id IS NOT NULL))
-- Without a rowid the key is the table: a new entry writes one row, not a row and its key's index. Every entry that
-- isn't accepted writes here, and D1's free plan limits rows written a day.
) STRICT, WITHOUT ROWID;
-- Deleting a name looks for the entries corrected to it.
CREATE INDEX entry_reviews_corrected_name_id ON entry_reviews(corrected_name_id) WHERE corrected_name_id IS NOT NULL;
