-- A Daily's accepted answers are locked with its answer (#94): the words a game has found are recomputed by replaying
-- its guesses (src/daily.ts foundWords), so changing the aliases of a Daily of today, tomorrow (UTC) or before would
-- change games already played or in progress. Hint and about stay editable. Same window as puzzles_daily_locked (0010).
CREATE TRIGGER puzzles_daily_aliases_locked BEFORE UPDATE OF aliases ON puzzles
WHEN OLD.daily_date <= date('now', '+1 day') AND NEW.aliases IS NOT OLD.aliases
BEGIN SELECT RAISE(ABORT, 'a Daily of today, tomorrow or before keeps its aliases'); END;
