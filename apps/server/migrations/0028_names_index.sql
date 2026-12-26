-- Initle 2.0's names index (#189, #135's technical design): every proper name a player may give, with how to type it.
-- The yearly import (tools/import) writes both tables; the live game doesn't read them yet.
--
-- Expand only: new tables the running Worker never names.

-- One specific thing: a person, place, work, brand or product, organisation, team, event or character.
CREATE TABLE names (
  id INTEGER PRIMARY KEY,
  -- Its Wikidata item: the import's key, so a yearly refresh updates the same row and keeps its id.
  wikidata_id TEXT NOT NULL UNIQUE CHECK (wikidata_id GLOB 'Q[1-9]*' AND substr(wikidata_id, 2) NOT GLOB '*[^0-9]*'),
  -- As shown: the English Wikipedia title without its disambiguation ("Thriller", not "Thriller (album)").
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  -- English Wikipedia views in the year before the import.
  fame INTEGER NOT NULL DEFAULT 0 CHECK (fame >= 0)
) STRICT;

-- One accepted way to type a name under one initials reading, made by core nameSpellings(): a hyphenated name has a
-- row per reading (Spider-Man: S and SM), and each alternate name (a Wikipedia redirect) has its own rows.
CREATE TABLE name_spellings (
  -- A stable row id, for an index over the spellings to point back to.
  id INTEGER PRIMARY KEY,
  -- Capital letters only ("SRK"): names with digits are left out, and '&' reads as A.
  initials TEXT NOT NULL CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  -- core matchKey(): lowercase letters only, so spacing and dots never change it ("jkrowling").
  match_key TEXT NOT NULL CHECK (length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'),
  name_id INTEGER NOT NULL REFERENCES names(id) ON DELETE CASCADE,
  -- core soundKey() of match_key: the sound-alike candidates of a misspelling.
  sound_key TEXT NOT NULL
) STRICT;
-- Exact match within the round's initials, and each spelling once per name.
CREATE UNIQUE INDEX name_spellings_spelling ON name_spellings(initials, match_key, name_id);
-- Sound-alike candidates within the round's initials.
CREATE INDEX name_spellings_sound ON name_spellings(initials, sound_key);
-- A name's spellings: the cascade, and the import replacing them.
CREATE INDEX name_spellings_name_id ON name_spellings(name_id);
