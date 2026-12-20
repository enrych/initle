-- #91 (#82 D16): the Daily resets at each player's local midnight, and a push reminds players before a streak breaks.
-- players.time_zone (IANA, from 0011) is now filled in from the browser and decides the player's today.

-- The settings opt-out for the streak reminder (on by default: it still needs notifications allowed on a device).
ALTER TABLE players ADD COLUMN streak_reminders INTEGER NOT NULL DEFAULT 1 CHECK (streak_reminders IN (0, 1));
-- When the last reminder went out (UTC ms): at most one a day (src/reminders.ts).
ALTER TABLE players ADD COLUMN streak_reminded_at INTEGER;

-- The hourly reminder job reads the players whose streak runs from yesterday's Daily, one zone at a time, in id order
-- (rowid ends every index): a range of this index per zone, never a scan. It also serves the last_solved_puzzle_id
-- foreign key, so it replaces that index.
CREATE INDEX players_streak_due ON players(last_solved_puzzle_id, time_zone);
DROP INDEX players_last_solved_puzzle_id;
