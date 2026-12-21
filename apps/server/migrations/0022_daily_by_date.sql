-- A Daily game belongs to its date, not to its puzzle: when the unused puzzles run out, a date repeats the puzzle of a
-- year before, and that date's games, stats, boards and streaks must be its own.
--
-- Expand only: the Worker still running during the deploy writes daily_results by (player_id, puzzle_id) and sets
-- players.last_solved_puzzle_id alone. The triggers below fill the dates its writes leave out, and the indexes it reads
-- stay. A later migration drops what only it used (daily_results_rank, daily_results_player_puzzle and the triggers).

-- The date of the Daily a player last solved: their streak goes on while it is yesterday or later.
ALTER TABLE players ADD COLUMN last_solved_date TEXT CHECK (last_solved_date IS NULL OR last_solved_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
UPDATE players SET last_solved_date = (SELECT z.daily_date FROM puzzles z WHERE z.id = players.last_solved_puzzle_id) WHERE last_solved_puzzle_id IS NOT NULL;

-- A solve written by the previous Worker (the puzzle only): its date is the puzzle's.
CREATE TRIGGER players_last_solved_date_follows AFTER UPDATE OF last_solved_puzzle_id ON players
WHEN NEW.last_solved_puzzle_id IS NOT OLD.last_solved_puzzle_id AND NEW.last_solved_date IS OLD.last_solved_date
BEGIN UPDATE players SET last_solved_date = (SELECT z.daily_date FROM puzzles z WHERE z.id = NEW.last_solved_puzzle_id) WHERE id = NEW.id; END;

-- The hourly reminder job reads the players whose streak runs from yesterday's date, one zone at a time, in id order.
CREATE INDEX players_streak_due_by_date ON players(last_solved_date, time_zone);

-- daily_results, rebuilt: one game per player and date. A table's primary key can't change in place. The rowids are
-- kept, so the compaction cursor (job_cursors) stays valid.
CREATE TABLE daily_results_new (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL REFERENCES puzzles(id),
  -- The Daily's date. NULL only for an instant: a row the previous Worker inserts gets it from its puzzle (trigger below).
  daily_date TEXT CHECK (daily_date IS NULL OR daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- [{ "guess": "...", "newlyLocked": n }, ...], one per guess the server took (compacted: [n, ...]).
  attempts TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attempts) AND json_type(attempts) = 'array' AND json_array_length(attempts) <= 5),
  started_at INTEGER NOT NULL,
  solved_at INTEGER,
  failed_at INTEGER,
  CHECK (solved_at IS NULL OR failed_at IS NULL)
) STRICT;
INSERT INTO daily_results_new (rowid, player_id, puzzle_id, daily_date, attempts, started_at, solved_at, failed_at)
SELECT r.rowid, r.player_id, r.puzzle_id, z.daily_date, r.attempts, r.started_at, r.solved_at, r.failed_at
  FROM daily_results r LEFT JOIN puzzles z ON z.id = r.puzzle_id;

-- Asserts: every row copied, every one with its date. A failure names itself and aborts the whole file.
CREATE TABLE m22_asserts (
  copied INTEGER CHECK (copied = 1),
  dated INTEGER CHECK (dated = 1)
) STRICT;
INSERT INTO m22_asserts VALUES (
  (SELECT COUNT(*) FROM daily_results_new) = (SELECT COUNT(*) FROM daily_results),
  (SELECT COUNT(*) FROM daily_results_new WHERE daily_date IS NULL) = 0
);
DROP TABLE m22_asserts;

DROP TABLE daily_results;
ALTER TABLE daily_results_new RENAME TO daily_results;

-- One game per player and date.
CREATE UNIQUE INDEX daily_results_player_date ON daily_results(player_id, daily_date);
-- A date's board in its order: solved first, fewest attempts, fastest (src/daily/ranking.ts RANK spells the same
-- expressions, so the board reads ~50 index entries in order).
CREATE INDEX daily_results_date_rank ON daily_results(daily_date, solved_at IS NULL, json_array_length(attempts), COALESCE(solved_at, failed_at) - started_at);
-- The previous Worker's board and stats (by puzzle), and the puzzle foreign key's index. Dropped later but for the
-- foreign key's own index.
CREATE INDEX daily_results_rank ON daily_results(puzzle_id, solved_at IS NULL, json_array_length(attempts), COALESCE(solved_at, failed_at) - started_at);
-- The previous Worker's reads and writes of one game.
CREATE INDEX daily_results_player_puzzle ON daily_results(player_id, puzzle_id);

-- A row the previous Worker inserts (no date) takes its puzzle's date. Its INSERT OR IGNORE relied on a key of
-- (player, puzzle): a second row for the same player and date is removed again, as that insert would have ignored it.
CREATE TRIGGER daily_results_date_from_puzzle AFTER INSERT ON daily_results WHEN NEW.daily_date IS NULL
BEGIN
  UPDATE OR IGNORE daily_results SET daily_date = (SELECT z.daily_date FROM puzzles z WHERE z.id = NEW.puzzle_id) WHERE rowid = NEW.rowid;
  DELETE FROM daily_results WHERE rowid = NEW.rowid AND daily_date IS NULL
    AND EXISTS (SELECT 1 FROM daily_results d WHERE d.player_id = NEW.player_id AND d.daily_date = (SELECT z.daily_date FROM puzzles z WHERE z.id = NEW.puzzle_id));
END;
