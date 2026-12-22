-- The Daily streak counts days played, not days solved (#168): a finish, solved or failed, continues it; only a missed
-- date breaks it. players.last_played_date replaces last_solved_date.
--
-- Expand only: the Worker still running during the deploy reads and writes last_solved_date, and resets the streak on
-- a failed finish. The triggers below keep the two dates equal and turn its reset into a continued streak. A later
-- migration (#156) drops last_solved_date, its index and these triggers.

-- The date of the Daily a player last finished: their streak goes on while it is yesterday or later.
ALTER TABLE players ADD COLUMN last_played_date TEXT CHECK (last_played_date IS NULL OR last_played_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');

-- Every player's streaks again, from their finished games: a run is consecutive dates played. A date minus its rank
-- among the player's dates is the same for every date of one run. The current streak is the run ending on the last
-- date played (whether it is still alive is decided when read). A best streak never goes down.
WITH played_days AS (
  SELECT player_id, daily_date, julianday(daily_date) - ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY daily_date) AS run
  FROM daily_results
  WHERE solved_at IS NOT NULL OR failed_at IS NOT NULL
),
runs AS (
  SELECT player_id, COUNT(*) AS days, MAX(daily_date) AS last_date FROM played_days GROUP BY player_id, run
),
streaks AS (
  SELECT player_id, MAX(last_date) AS last_played_date, MAX(days) AS best FROM runs GROUP BY player_id
)
UPDATE players SET
  cur_streak = (SELECT r.days FROM runs r WHERE r.player_id = players.id AND r.last_date = streaks.last_played_date),
  best_streak = MAX(players.best_streak, streaks.best),
  last_played_date = streaks.last_played_date,
  last_solved_date = streaks.last_played_date
FROM streaks
WHERE streaks.player_id = players.id;

-- The hourly reminder job reads the players whose streak runs from yesterday's date, one zone at a time, in id order.
CREATE INDEX players_streak_due_by_last_played ON players(last_played_date, time_zone);

-- A finish by this release sets last_played_date: the previous Worker reads it as last_solved_date.
CREATE TRIGGER players_last_solved_date_mirrors_played AFTER UPDATE OF last_played_date ON players
WHEN NEW.last_solved_date IS NOT NEW.last_played_date
BEGIN UPDATE players SET last_solved_date = NEW.last_played_date WHERE id = NEW.id; END;

-- A solve by the previous Worker sets last_solved_date (and continued the streak from it, the last date played).
CREATE TRIGGER players_last_played_date_mirrors_solved AFTER UPDATE OF last_solved_date ON players
WHEN NEW.last_played_date IS NOT NEW.last_solved_date
BEGIN UPDATE players SET last_played_date = NEW.last_solved_date WHERE id = NEW.id; END;

-- A failed finish by the previous Worker sets the streak to 0 and leaves the dates: the date it failed continues the
-- streak instead, as this release counts it. Its update is guarded by a failed game on a date after the last played.
CREATE TRIGGER players_streak_continues_on_fail AFTER UPDATE OF cur_streak ON players
WHEN NEW.cur_streak = 0 AND NEW.last_played_date IS OLD.last_played_date
  AND (SELECT MAX(r.daily_date) FROM daily_results r WHERE r.player_id = NEW.id AND r.failed_at IS NOT NULL) > COALESCE(OLD.last_played_date, '')
BEGIN
  UPDATE players SET
    cur_streak = CASE
      WHEN OLD.last_played_date = date((SELECT MAX(r.daily_date) FROM daily_results r WHERE r.player_id = NEW.id AND r.failed_at IS NOT NULL), '-1 day')
      THEN OLD.cur_streak + 1 ELSE 1 END,
    last_played_date = (SELECT MAX(r.daily_date) FROM daily_results r WHERE r.player_id = NEW.id AND r.failed_at IS NOT NULL)
  WHERE id = NEW.id;
  UPDATE players SET best_streak = MAX(best_streak, cur_streak) WHERE id = NEW.id;
END;
