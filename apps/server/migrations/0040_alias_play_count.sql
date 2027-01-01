-- #343: how often players found an entity through each alias, once per player per game. Added in place: SQLite writes
-- no row of entity_aliases (7.65M in production), but reads each once, as it does for any column added to a STRICT
-- table with CHECKs (2.4 s locally at that size). No index, which would write every row. The trigram triggers fire only
-- on id and match_key, so counting a find touches no FTS.
ALTER TABLE entity_aliases ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0;

-- The view lists its columns, so it is made again with the count. Views only: the Worker still running during the
-- deploy names every column it reads.
DROP VIEW live_entity_aliases;
CREATE VIEW live_entity_aliases AS
SELECT entity_aliases.id, entity_aliases.entity_id, entity_aliases.alias, entity_aliases.initials_id, entity_aliases.match_key, entity_aliases.source, entity_aliases.play_count
FROM entity_aliases JOIN live_entities ON live_entities.id = entity_aliases.entity_id
WHERE entity_aliases.deleted_at IS NULL;

-- The Dailies played so far: daily_answers holds an entity once per game, with the alias it was found by. Solo and
-- rooms kept no finds before this. Writes only the aliases found, each looked up by its id.
UPDATE entity_aliases SET play_count = found.games
FROM (SELECT alias_id, COUNT(*) AS games FROM daily_answers GROUP BY alias_id) AS found
WHERE entity_aliases.id = found.alias_id;
