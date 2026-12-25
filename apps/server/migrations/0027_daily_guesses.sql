-- #183: a Daily game's guesses, one row each, instead of the JSON array daily_results.attempts. The game keeps the
-- count, the one the rankings read.
--
-- Expand only: the Worker still running during the deploy reads and writes attempts. The triggers below keep attempts
-- and the rows in step, both ways, until a later migration (#156) drops attempts, its CHECK, the indexes on it and
-- these triggers.

-- The guesses made, 0 to 5: the rankings' "fewest guesses".
ALTER TABLE daily_results ADD COLUMN guesses INTEGER NOT NULL DEFAULT 0 CHECK (guesses BETWEEN 0 AND 5);

-- A date's games in ranking order: solved first, fewest guesses, fastest (src/daily/ranking.ts RANK spells the same
-- expressions, so a board reads ~50 index entries in order). It replaces the one on json_array_length(attempts), which
-- the planner would otherwise pick for this release's stats. Dropping it changes no query's result: the previous
-- Worker's boards, for the minutes it still serves, sort a date's games from this index instead.
CREATE INDEX daily_results_date_ranking ON daily_results(daily_date, solved_at IS NULL, guesses, COALESCE(solved_at, failed_at) - started_at);
DROP INDEX daily_results_date_rank;

CREATE TABLE daily_guesses (
  player_id INTEGER NOT NULL,
  daily_date TEXT NOT NULL,
  guess_number INTEGER NOT NULL CHECK (guess_number BETWEEN 1 AND 5),
  -- What the player typed (at most CONFIG.GUESS_MAX characters). NULL only for a game whose text was never kept:
  -- compacted (#107) or played before the server kept guesses.
  guess TEXT CHECK (guess IS NULL OR length(guess) BETWEEN 1 AND 120),
  words_found INTEGER NOT NULL CHECK (words_found >= 0),
  PRIMARY KEY (player_id, daily_date, guess_number),
  FOREIGN KEY (player_id, daily_date) REFERENCES daily_results(player_id, daily_date) ON DELETE CASCADE
) STRICT;

-- A guess the previous Worker saves (attempts grows by one): its row, and the count. Entries are
-- {"guess": "…", "newlyLocked": n}, a bare n once compacted (#107), or a blank guess from before the server kept them.
CREATE TRIGGER daily_guesses_from_attempts AFTER UPDATE OF attempts ON daily_results
WHEN json_array_length(NEW.attempts) > NEW.guesses
BEGIN
  INSERT INTO daily_guesses (player_id, daily_date, guess_number, guess, words_found)
  SELECT NEW.player_id, NEW.daily_date, a.key + 1,
    CASE WHEN a.type = 'object' THEN NULLIF(json_extract(a.value, '$.guess'), '') END,
    CASE WHEN a.type = 'object' THEN COALESCE(json_extract(a.value, '$.newlyLocked'), 0) ELSE a.value END
  FROM json_each(NEW.attempts) a
  WHERE a.key >= NEW.guesses;
  UPDATE daily_results SET guesses = json_array_length(NEW.attempts) WHERE rowid = NEW.rowid;
END;

-- A guess this release saves (a row, after the count): the previous Worker reads it in attempts.
CREATE TRIGGER daily_guesses_to_attempts AFTER INSERT ON daily_guesses
WHEN NEW.guess_number > (SELECT json_array_length(r.attempts) FROM daily_results r WHERE r.player_id = NEW.player_id AND r.daily_date = NEW.daily_date)
BEGIN
  UPDATE daily_results SET attempts = json_insert(attempts, '$[#]', json_object('guess', COALESCE(NEW.guess, ''), 'newlyLocked', NEW.words_found))
  WHERE player_id = NEW.player_id AND daily_date = NEW.daily_date;
END;

-- Every game so far: the first trigger writes its rows and count.
UPDATE daily_results SET attempts = attempts WHERE json_array_length(attempts) > guesses;

-- Asserts: a row per attempt, and every count right. A failure names itself and aborts the whole file.
CREATE TABLE m27_asserts (
  every_guess INTEGER CHECK (every_guess = 1),
  every_count INTEGER CHECK (every_count = 1)
) STRICT;
INSERT INTO m27_asserts VALUES (
  (SELECT COUNT(*) FROM daily_guesses) = (SELECT COALESCE(SUM(json_array_length(attempts)), 0) FROM daily_results),
  (SELECT COUNT(*) FROM daily_results WHERE guesses <> json_array_length(attempts)) = 0
);
DROP TABLE m27_asserts;
