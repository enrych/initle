-- Initle 2.0's game on the names data (#82, #272): the owner's settings, the review queue of players' reports, each
-- date's Daily, and each player's Daily games with the entities they named.
--
-- New tables, one new index, the live views, and initials made again without daily_date. The Worker still running
-- during the deploy names none of them, initials included, and this release never writes the old streak columns of
-- players (#156 drops them): streaks are counted from daily_games.

-- initials loses daily_date: a date's Daily is a row of dailies, so initials can be the Daily more than once. SQLite
-- can't drop a UNIQUE column, so the table is made again, every id kept (entity_aliases.initials_id references them).
-- Dropping the old table counts each alias under it as a broken reference, deferred to the commit; putting its rows back
-- into the new initials clears those counts, which copying them in before the drop would not, so the rows wait in
-- initials_kept meanwhile. The index on entity_aliases(initials_id) serves only the drop and the copy back, which look up
-- each initials' aliases: without it each of the 664k initials would scan all 7.65M aliases.
PRAGMA defer_foreign_keys = true;
CREATE INDEX entity_aliases_initials_id ON entity_aliases(initials_id);
CREATE TABLE initials_kept (id INTEGER PRIMARY KEY, initials TEXT NOT NULL, daily_date TEXT) STRICT;
INSERT INTO initials_kept (id, initials, daily_date) SELECT id, initials, daily_date FROM initials;
DROP TABLE initials;
CREATE TABLE initials (
  id INTEGER PRIMARY KEY,
  -- Capital letters only ("SRK"), as core's initialsReadings() makes them.
  initials TEXT NOT NULL UNIQUE CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*')
) STRICT;
INSERT INTO initials (id, initials) SELECT id, initials FROM initials_kept;

-- The Daily of each date: drawn by the date's first request from playable initials never a Daily, else any playable
-- (names/initials-draw.ts), or written ahead by the owner (tools/import, "dailies"). Initials may be the Daily of
-- several dates.
CREATE TABLE dailies (
  daily_date TEXT NOT NULL PRIMARY KEY CHECK (daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  initials_id INTEGER NOT NULL REFERENCES initials(id) ON DELETE RESTRICT
) STRICT, WITHOUT ROWID;
-- The draw's "never a Daily", and a Daily's initials kept from being drawn for a room or Solo.
CREATE INDEX dailies_initials_id ON dailies(initials_id, daily_date);
INSERT INTO dailies (daily_date, initials_id) SELECT daily_date, id FROM initials_kept WHERE daily_date IS NOT NULL;
DROP TABLE initials_kept;
DROP INDEX entity_aliases_initials_id;

-- The owner's settings, one row each, edited in the D1 console. The Worker declares every setting with its type and
-- limits (names/game-settings.ts) and refuses a value outside them.
CREATE TABLE settings (
  name TEXT PRIMARY KEY CHECK (trim(name) <> ''),
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;
-- An entity is well known from this many English Wikipedia views a year.
INSERT INTO settings (name, value) VALUES ('well_known_min_views', '100000');
-- Initials are drawn for a game only when at least this many well-known entities have an alias under them.
INSERT INTO settings (name, value) VALUES ('playable_min_well_known', '15');
-- Whether an entry that names nothing may be offered a correction ("did you mean"). Off at launch: each such entry reads
-- a few hundred thousand rows of the trigram index.
INSERT INTO settings (name, value) VALUES ('typo_suggestions_enabled', 'false');

-- Players' reports from a reveal: an entry that should have counted, or an entity credited that shouldn't have. No
-- player column: it outlives every account. A repeat of the same report adds to occurrences.
CREATE TABLE entry_reviews (
  id INTEGER PRIMARY KEY,
  initials TEXT NOT NULL CHECK (length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'),
  -- As typed, trimmed, spaces collapsed and A-Z lowercased, so the same text adds to one row. At most core's
  -- ENTRY_MAX_LENGTH.
  entry TEXT NOT NULL CHECK (length(entry) BETWEEN 1 AND 80),
  reason TEXT NOT NULL CHECK (reason IN ('should_count', 'should_not_count')),
  -- The entity the entry was credited as: what a should_not_count is about.
  entity_id INTEGER REFERENCES entities(id) ON DELETE RESTRICT,
  occurrences INTEGER NOT NULL CHECK (occurrences >= 1),
  decision TEXT CHECK (decision IN ('accepted', 'rejected')),
  -- When the owner decided (ms).
  reviewed_at INTEGER,
  CHECK ((reason = 'should_not_count') = (entity_id IS NOT NULL)),
  CHECK ((decision IS NULL) = (reviewed_at IS NULL))
) STRICT;
-- One row per report: SQLite's UNIQUE counts NULLs as distinct, so a should_count (no entity) is keyed on 0.
CREATE UNIQUE INDEX entry_reviews_report ON entry_reviews(initials, entry, reason, ifnull(entity_id, 0));
-- The review screen: the undecided reports, the most reported first.
CREATE INDEX entry_reviews_undecided ON entry_reviews(occurrences DESC) WHERE decision IS NULL;

-- One player's game of one Daily: one attempt per player per date, so the key is the game. It counts towards the
-- player's streak from the moment it starts; its entries count until started_at plus the Daily's length (the server's
-- clock).
CREATE TABLE daily_games (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  daily_date TEXT NOT NULL REFERENCES dailies(daily_date) ON DELETE RESTRICT,
  started_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, daily_date)
) STRICT, WITHOUT ROWID;
-- A date's games: its board, and the players a streak reminder may be due to.
CREATE INDEX daily_games_daily_date ON daily_games(daily_date, player_id);

-- An entity named in a game: the key counts each entity once per game, and a game's score is its count of rows.
CREATE TABLE daily_answers (
  player_id INTEGER NOT NULL,
  daily_date TEXT NOT NULL,
  entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE RESTRICT,
  -- The alias the entry matched, which belongs to entity_id (the foreign key below holds the pair together).
  alias_id INTEGER NOT NULL,
  -- As the player typed it: what a report of the answer names.
  entry TEXT NOT NULL CHECK (length(entry) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, daily_date, entity_id),
  FOREIGN KEY (player_id, daily_date) REFERENCES daily_games(player_id, daily_date) ON DELETE CASCADE,
  FOREIGN KEY (alias_id, entity_id) REFERENCES entity_aliases(id, entity_id) ON DELETE RESTRICT
) STRICT, WITHOUT ROWID;

-- The one definition of an entity that counts: not removed. live_entity_aliases (0030) is made again on it, so an
-- alias counts only while it and its entity are live, and the rule is written once. Views only: the Worker still
-- running during the deploy reads neither.
CREATE VIEW live_entities AS
SELECT id, source, wikidata_id, label, description, class_id, wikipedia_views FROM entities WHERE deleted_at IS NULL;
DROP VIEW live_entity_aliases;
CREATE VIEW live_entity_aliases AS
SELECT entity_aliases.id, entity_aliases.entity_id, entity_aliases.alias, entity_aliases.initials_id, entity_aliases.match_key, entity_aliases.source
FROM entity_aliases JOIN live_entities ON live_entities.id = entity_aliases.entity_id
WHERE entity_aliases.deleted_at IS NULL;

-- "Famous ones you missed": the best-known entities of some initials are found by walking entities from the most
-- viewed down (names/entity-queries.ts).
CREATE INDEX entities_wikipedia_views ON entities(wikipedia_views);
