-- #156 part 1: the game before 2.0, gone from the Worker one release earlier, leaves the database. Nothing here reads
-- or rewrites entities, entity_aliases or initials. The ALTERs rewrite players' rows, one pass each.
--
-- devices goes too (#259): a device still holding a token from before signed tokens starts again as a new player.

-- SQLite refuses to drop a column that a trigger or an index names, and the triggers name daily_results and puzzles.
DROP TRIGGER players_last_played_date_mirrors_solved;
DROP TRIGGER players_last_solved_date_follows;
DROP TRIGGER players_last_solved_date_mirrors_played;
DROP TRIGGER players_streak_continues_on_fail;

DROP INDEX players_streak;
DROP INDEX players_streak_due;
DROP INDEX players_streak_due_by_date;
DROP INDEX players_streak_due_by_last_played;

-- First: it references puzzles, which can't be dropped while a foreign key points at it.
ALTER TABLE players DROP COLUMN last_solved_puzzle_id;
ALTER TABLE players DROP COLUMN last_solved_date;
ALTER TABLE players DROP COLUMN last_played_date;
ALTER TABLE players DROP COLUMN cur_streak;
ALTER TABLE players DROP COLUMN best_streak;
ALTER TABLE players DROP COLUMN avatar;
ALTER TABLE players DROP COLUMN show_on_leaderboard;
ALTER TABLE players DROP COLUMN streak_reminders;
ALTER TABLE players DROP COLUMN streak_reminded_at;

-- Children before parents: a table no foreign key points at drops without the row-by-row DELETE that SQLite runs
-- first on a parent while foreign keys are on (puzzles holds 120,000 rows).
DROP TABLE daily_results;
DROP TABLE solo_progress;
DROP TABLE puzzles;
DROP TABLE packs;
DROP TABLE job_cursors;
DROP TABLE room_invites;
DROP TABLE feedback;
DROP TABLE devices;
