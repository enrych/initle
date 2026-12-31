-- Initle 2.0's names data, as the owner approved it (#82, #272): what can be named (entities), every way to type one
-- (entity_aliases), and every initials set an alias has (initials). The import (tools/import) writes the rows of
-- source 'wikidata'; the review tool writes 'manual' rows and deleted_at.
--
-- Replaces 0028/0029's names and name_spellings: empty in production, and never read by the running Worker.
DROP TABLE name_spellings;
DROP TABLE names;

-- Our own broad groups (person, film, city…), inspired by Wikidata's classes but not them.
CREATE TABLE entity_classes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (trim(name) <> '')
) STRICT;

CREATE TABLE entities (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('wikidata', 'manual')),
  -- Its Wikidata item's number (Q42 is 42), the import's key.
  wikidata_id INTEGER UNIQUE CHECK (wikidata_id > 0),
  -- The English Wikipedia title as shown, without its disambiguation ("Thriller", not "Thriller (album)").
  label TEXT NOT NULL CHECK (trim(label) <> ''),
  -- Wikipedia's short description.
  description TEXT CHECK (description IS NULL OR trim(description) <> ''),
  class_id INTEGER NOT NULL REFERENCES entity_classes(id) ON DELETE RESTRICT,
  -- English Wikipedia views in the 12 months before the import.
  wikipedia_views INTEGER CHECK (wikipedia_views >= 0),
  -- When it was taken out (ms): none of its aliases count any more. NULL while it is live.
  deleted_at INTEGER,
  CHECK ((source = 'wikidata') = (wikidata_id IS NOT NULL)),
  CHECK ((source = 'wikidata') = (wikipedia_views IS NOT NULL))
) STRICT;

CREATE TABLE initials (
  id INTEGER PRIMARY KEY,
  -- Capital letters only ("SRK"), as core's initialsReadings() makes them.
  initials TEXT NOT NULL UNIQUE CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  -- The Daily these initials were drawn for; NULL while never the Daily.
  daily_date TEXT UNIQUE CHECK (daily_date IS NULL OR daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
) STRICT;

-- One way to type an entity under one initials reading: its label and each of its alternate names is a row per
-- reading ("Spider-Man" under S and SM).
CREATE TABLE entity_aliases (
  id INTEGER PRIMARY KEY,
  entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE RESTRICT,
  -- As written ("Saint Augustine"), for the reveal.
  alias TEXT NOT NULL CHECK (trim(alias) <> ''),
  initials_id INTEGER NOT NULL REFERENCES initials(id) ON DELETE RESTRICT,
  -- core matchKey(): lowercase letters only, so spacing, case, accents and dots never change it.
  match_key TEXT NOT NULL CHECK (length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'),
  source TEXT NOT NULL CHECK (source IN ('wikidata', 'manual')),
  -- When it was removed (ms). The import never revives it. NULL while it is live.
  deleted_at INTEGER
) STRICT;
-- The target of a reference that names both the alias and its entity, so the two always agree.
CREATE UNIQUE INDEX entity_aliases_id_entity_id ON entity_aliases(id, entity_id);
-- Each spelling once per entity, removed ones included: the import's upsert key, and an entity's aliases.
CREATE UNIQUE INDEX entity_aliases_entity_spelling ON entity_aliases(entity_id, initials_id, match_key);
-- The exact check of an entry within a round's initials, over live aliases only.
CREATE INDEX entity_aliases_live_match ON entity_aliases(initials_id, match_key) WHERE deleted_at IS NULL;

-- Typo suggestions: a trigram index of every alias's match key, rowid = entity_aliases.id. External content, so the
-- keys aren't stored twice; the triggers keep it in step with entity_aliases whoever writes it. Removed aliases stay
-- indexed (deleted_at changes no key): a suggestion is read through live_entity_aliases.
CREATE VIRTUAL TABLE entity_aliases_trigram USING fts5(match_key, content = 'entity_aliases', content_rowid = 'id', tokenize = 'trigram');
CREATE TRIGGER entity_aliases_trigram_insert AFTER INSERT ON entity_aliases BEGIN
  INSERT INTO entity_aliases_trigram (rowid, match_key) VALUES (new.id, new.match_key);
END;
CREATE TRIGGER entity_aliases_trigram_delete AFTER DELETE ON entity_aliases BEGIN
  INSERT INTO entity_aliases_trigram (entity_aliases_trigram, rowid, match_key) VALUES ('delete', old.id, old.match_key);
END;
CREATE TRIGGER entity_aliases_trigram_update AFTER UPDATE OF id, match_key ON entity_aliases BEGIN
  INSERT INTO entity_aliases_trigram (entity_aliases_trigram, rowid, match_key) VALUES ('delete', old.id, old.match_key);
  INSERT INTO entity_aliases_trigram (rowid, match_key) VALUES (new.id, new.match_key);
END;

-- The one definition of an alias that counts: neither it nor its entity removed. Every game read goes through it. An
-- index can't see the entity's deleted_at; the partial index above serves the alias's half, and the join the rest.
CREATE VIEW live_entity_aliases AS
SELECT entity_aliases.id, entity_aliases.entity_id, entity_aliases.alias, entity_aliases.initials_id, entity_aliases.match_key, entity_aliases.source
FROM entity_aliases JOIN entities ON entities.id = entity_aliases.entity_id
WHERE entity_aliases.deleted_at IS NULL AND entities.deleted_at IS NULL;
