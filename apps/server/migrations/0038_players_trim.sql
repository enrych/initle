-- players holds only what the game uses (#270): cur_streak becomes current_streak and last_played_date becomes
-- last_daily_date (the date of the last Daily played). The avatar emoji, the photo and board switches, the pending time
-- zone and the reminder opt-out and marker are no longer read or written.
--
-- Expand only: the Worker still running during the deploy reads and writes cur_streak and last_played_date, and reads
-- the columns this release stops using. The triggers below keep the old and new streak columns equal whichever Worker
-- writes, and the old indexes stay for its queries. A later migration (#156) drops the old columns, their indexes and
-- these triggers.

ALTER TABLE players ADD COLUMN current_streak INTEGER NOT NULL DEFAULT 0 CHECK (current_streak >= 0);
ALTER TABLE players ADD COLUMN last_daily_date TEXT CHECK (last_daily_date IS NULL OR last_daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
UPDATE players SET current_streak = cur_streak, last_daily_date = last_played_date;

-- Each trigger copies the row as it now stands, never NEW's values: another trigger on the old columns (0024's) may
-- have changed them again within the same write. A copy leaves the pairs equal, so neither trigger fires on it again.
-- A write by the previous Worker.
CREATE TRIGGER players_current_streak_follows_old AFTER UPDATE OF cur_streak, last_played_date ON players
WHEN NEW.current_streak IS OLD.current_streak AND NEW.last_daily_date IS OLD.last_daily_date
  AND (NEW.current_streak IS NOT NEW.cur_streak OR NEW.last_daily_date IS NOT NEW.last_played_date)
BEGIN UPDATE players SET current_streak = cur_streak, last_daily_date = last_played_date WHERE id = NEW.id; END;

-- A write by this release.
CREATE TRIGGER players_old_streak_follows_current AFTER UPDATE OF current_streak, last_daily_date ON players
WHEN NEW.cur_streak IS OLD.cur_streak AND NEW.last_played_date IS OLD.last_played_date
  AND (NEW.cur_streak IS NOT NEW.current_streak OR NEW.last_played_date IS NOT NEW.last_daily_date)
BEGIN UPDATE players SET cur_streak = current_streak, last_played_date = last_daily_date WHERE id = NEW.id; END;

-- The streak board: the longest live streaks, everyone on it.
CREATE INDEX players_current_streak ON players(current_streak, last_daily_date);
-- The hourly reminder job reads the players whose streak runs from yesterday's date, one zone at a time, in id order.
CREATE INDEX players_streak_due_by_last_daily ON players(last_daily_date, time_zone);
