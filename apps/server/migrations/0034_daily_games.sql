-- Initle 2.0's Daily (#192): each player's one game of a date's Daily, and the names they found in it.
--
-- Expand only: new tables the running Worker never names. daily_results stays until #156 drops it.

-- One player's game of one Daily: one attempt per player per date, so the key is the game. Started when the player
-- asks; ended once, when its time is up (the page asks then, the player's next Daily start does, or the hourly job). Ending it
-- counts the date for the streak (players.last_played_date), in the same batch.
CREATE TABLE daily_games (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  daily_date TEXT NOT NULL REFERENCES dailies(daily_date) ON DELETE RESTRICT,
  -- The server's clock: entries count until started_at plus the Daily's length.
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  -- How many names the game found, set when it ends: the boards rank by it.
  names_found INTEGER CHECK (names_found >= 0),
  CHECK ((ended_at IS NULL) = (names_found IS NULL)),
  PRIMARY KEY (player_id, daily_date)
) STRICT, WITHOUT ROWID;
-- A date's board: its finished games, most names first, then who played first.
CREATE INDEX daily_games_board ON daily_games(daily_date, names_found DESC, started_at) WHERE names_found IS NOT NULL;
-- The games still running, or left running: the hourly job ends those whose clock ran out.
CREATE INDEX daily_games_unfinished ON daily_games(started_at) WHERE ended_at IS NULL;

-- A name found in a game: a name counts once per game, so the key refuses it twice.
CREATE TABLE daily_finds (
  player_id INTEGER NOT NULL,
  daily_date TEXT NOT NULL,
  -- RESTRICT: a player's found names stay with their game. No index on it: names are deleted only by hand, and the
  -- rare delete scans this table once, where an index would cost every find a second written row.
  name_id INTEGER NOT NULL REFERENCES names(id) ON DELETE RESTRICT,
  found_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, daily_date, name_id),
  FOREIGN KEY (player_id, daily_date) REFERENCES daily_games(player_id, daily_date) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
