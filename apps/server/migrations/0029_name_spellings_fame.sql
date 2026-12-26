-- Each spelling's fame beside its initials (#190), so the best-known names for a round's initials are an index seek:
-- an index can't span names and name_spellings, and those names must not cost a read of every spelling under them.
--
-- A file of its own because it must be applied before the production import: the import writes the column, and
-- the indexes are built as it loads.
-- One new column with a default, which the running Worker never names, and indexes on a table it never reads.

-- A copy of names.fame, written by the import with the spelling: the import is the only writer of both tables, and
-- owns keeping the two equal (it replaces a name's spellings whenever it writes the name).
ALTER TABLE name_spellings ADD COLUMN fame INTEGER NOT NULL DEFAULT 0 CHECK (fame >= 0);

-- The best-known names for a round's initials, most famous first; a name's spellings under the same initials sit
-- together, so it is read once.
CREATE INDEX name_spellings_fame ON name_spellings(initials, fame DESC, name_id);

-- Sound-alike candidates within the round's initials, the best known first with their spelling: the sound-alikes of a
-- misspelling are read from this index alone, and stop at the fame bar. It replaces 0028's (initials, sound_key),
-- which nothing deployed has read: the names tables have had no reader until now.
DROP INDEX name_spellings_sound;
CREATE INDEX name_spellings_sound ON name_spellings(initials, sound_key, fame DESC, match_key);
