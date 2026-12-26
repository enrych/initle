-- Initle 2.0's answer checking (#190): the owner's rulings over the names index, the review queue that feeds them,
-- and each spelling's fame beside its initials, so the best-known names for a round's initials are an index seek.
--
-- Expand only: new tables, and one new column with a default that the import and the running Worker never name.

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
) STRICT;
-- Deleting a name looks for the entries corrected to it.
CREATE INDEX entry_reviews_corrected_name_id ON entry_reviews(corrected_name_id) WHERE corrected_name_id IS NOT NULL;

-- A copy of names.fame on each spelling: an index can't span two tables, and the best-known names for a round's
-- initials must not read every spelling under them. The two triggers below are its only writers, so the import
-- keeps writing names and spellings as it does. No CHECK of its own: names.fame has it, and adding one would read
-- every spelling already imported.
ALTER TABLE name_spellings ADD COLUMN fame INTEGER NOT NULL DEFAULT 0;
UPDATE name_spellings SET fame = (SELECT fame FROM names WHERE names.id = name_spellings.name_id);

CREATE TRIGGER name_spellings_fame_insert AFTER INSERT ON name_spellings
BEGIN
  UPDATE name_spellings SET fame = (SELECT fame FROM names WHERE names.id = NEW.name_id) WHERE id = NEW.id;
END;

CREATE TRIGGER name_spellings_fame_follows AFTER UPDATE OF fame ON names WHEN NEW.fame <> OLD.fame
BEGIN
  UPDATE name_spellings SET fame = NEW.fame WHERE name_id = NEW.id;
END;

-- The best-known names for a round's initials, most famous first; a name's spellings under the same initials sit
-- together, so it is read once.
CREATE INDEX name_spellings_fame ON name_spellings(initials, fame DESC, name_id);
