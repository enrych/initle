-- M2 (#94, decisions D6, D10-D12, D14, D17 in #82): players get an internal integer key, every player link becomes a
-- real foreign key, every table is STRICT, renames. Runs once, on a fresh copy of the live database in APAC (see
-- scripts/m2-release.sh); the old database is never changed, so it stays the rollback.
--
-- The whole file is one transaction (D1 runs a migration file atomically): the row-count asserts near the end abort
-- it, and then nothing here happened. Method: build `*_new` tables from the old ones, assert, drop the old tables
-- (children before parents), rename. Renaming players_new rewrites the children's foreign keys to `players`.
-- `games` stays until M3 (#95).

-- Foreign keys are checked at COMMIT, once every table has its final name.
PRAGMA defer_foreign_keys = true;

-- One person, guest or signed in. `id` is internal (never leaves the server); `account_id` (UUIDv7) is the private
-- permanent id (rooms, analytics, rate limits); `friend_code` is the public handle and stored nowhere else.
CREATE TABLE players_new (
  id INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE CHECK (length(account_id) = 36),
  friend_code TEXT NOT NULL UNIQUE CHECK (length(friend_code) BETWEEN 6 AND 7 AND friend_code NOT GLOB '*[^A-HJ-NP-Z2-9]*'),
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  show_on_leaderboard INTEGER NOT NULL DEFAULT 1 CHECK (show_on_leaderboard IN (0, 1)),
  cur_streak INTEGER NOT NULL DEFAULT 0 CHECK (cur_streak >= 0),
  best_streak INTEGER NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
  -- The streak goes on if this puzzle's daily_date is yesterday.
  last_solved_puzzle_id TEXT REFERENCES puzzles(id),
  -- IANA zone (e.g. 'Asia/Kolkata'). Unused until #91: the Daily follows the UTC date for now.
  time_zone TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
) STRICT;

-- The day number (1 = 2026-11-01, core DAILY_EPOCH) as the puzzle that was that day's Daily.
-- rowid keeps the order players were made in (and MAX(id) still counts every player made, for friend-code length).
INSERT INTO players_new (id, account_id, friend_code, name, avatar, show_on_leaderboard, cur_streak, best_streak, last_solved_puzzle_id, created_at, last_seen_at)
SELECT p.rowid, p.account_id, p.id, p.name, p.avatar, 1 - p.hidden, p.cur_streak, p.best_streak,
       CASE WHEN p.last_solved_day > 0 THEN (SELECT z.id FROM puzzles z WHERE z.daily_date = date('2026-11-01', '+' || (p.last_solved_day - 1) || ' days')) END,
       p.created_at, p.last_seen
  FROM players p;

-- A browser or device signed in as a player: only the hash of its secret token.
CREATE TABLE devices (
  token_hash TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
) STRICT;
INSERT INTO devices (token_hash, player_id, created_at)
SELECT t.token_hash, n.id, t.created_at FROM player_tokens t JOIN players_new n ON n.friend_code = t.player_id;

CREATE TABLE identities_new (
  provider TEXT NOT NULL CHECK (provider IN ('google')),
  subject TEXT NOT NULL,
  player_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
) STRICT;
INSERT INTO identities_new (provider, subject, player_id, created_at)
SELECT i.provider, i.subject, n.id, i.created_at FROM identities i JOIN players_new n ON n.friend_code = i.player_id;

-- Stored both ways.
CREATE TABLE friends_new (
  player_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, friend_id),
  CHECK (player_id <> friend_id)
) STRICT;
INSERT INTO friends_new (player_id, friend_id, created_at)
SELECT a.id, b.id, f.created_at FROM friends f JOIN players_new a ON a.friend_code = f.player_id JOIN players_new b ON b.friend_code = f.friend_id;

-- One player's game of one Daily. Playing: neither solved_at nor failed_at. Found words are recomputed from attempts.
CREATE TABLE daily_results_new (
  player_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL REFERENCES puzzles(id),
  -- [{ "guess": "...", "newlyLocked": n }, ...], one per guess the server took.
  attempts TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attempts) AND json_type(attempts) = 'array' AND json_array_length(attempts) <= 5),
  started_at INTEGER NOT NULL,
  solved_at INTEGER,
  failed_at INTEGER,
  PRIMARY KEY (player_id, puzzle_id),
  CHECK (solved_at IS NULL OR failed_at IS NULL)
) STRICT;
-- Games from before the server kept the guesses (#50) have no attempts: the right number of blank ones stands in,
-- so the attempt count (leaderboard, histogram) stays what it was. Such a game is long over, so nothing replays them.
INSERT INTO daily_results_new (player_id, puzzle_id, attempts, started_at, solved_at, failed_at)
SELECT n.id, z.id,
       COALESCE(r.attempts, (SELECT json_group_array(json('{"guess":"","newlyLocked":0}')) FROM json_each('[1,2,3,4,5]') WHERE key < r.guesses)),
       r.started_at,
       CASE WHEN r.done = 1 AND r.solved = 1 THEN r.finished_at END,
       CASE WHEN r.done = 1 AND r.solved = 0 THEN r.finished_at END
  FROM daily_results r
  JOIN players_new n ON n.friend_code = r.player_id
  JOIN puzzles z ON z.daily_date = date('2026-11-01', '+' || (r.day - 1) || ' days');

CREATE TABLE push_subscriptions_new (
  endpoint TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO push_subscriptions_new (endpoint, player_id, p256dh, auth, updated_at)
SELECT s.endpoint, n.id, s.p256dh, s.auth, s.created_at FROM push_subscriptions s JOIN players_new n ON n.friend_code = s.player_id;

-- The invitee's invite inbox; purged after 24 h (src/invites.ts).
CREATE TABLE room_invites_new (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  inviter_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  invitee_id INTEGER NOT NULL REFERENCES players_new(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined')),
  created_at INTEGER NOT NULL
) STRICT;
INSERT INTO room_invites_new (id, room_code, inviter_id, invitee_id, status, created_at)
SELECT i.id, i.room, a.id, b.id, i.status, i.created_at FROM room_invites i JOIN players_new a ON a.friend_code = i.inviter JOIN players_new b ON b.friend_code = i.invitee;

-- Row-count asserts: one column each, so a failure names itself ("CHECK constraint failed: friends = 1") and aborts
-- the whole file. A row the joins above dropped (an orphan, a day without its puzzle) fails its table's count.
CREATE TABLE m2_asserts (
  players INTEGER CHECK (players = 1),
  last_solved INTEGER CHECK (last_solved = 1),
  devices INTEGER CHECK (devices = 1),
  identities INTEGER CHECK (identities = 1),
  friends INTEGER CHECK (friends = 1),
  daily_results INTEGER CHECK (daily_results = 1),
  attempts INTEGER CHECK (attempts = 1),
  finished INTEGER CHECK (finished = 1),
  push_subscriptions INTEGER CHECK (push_subscriptions = 1),
  room_invites INTEGER CHECK (room_invites = 1)
) STRICT;
INSERT INTO m2_asserts VALUES (
  (SELECT COUNT(*) FROM players_new) = (SELECT COUNT(*) FROM players),
  (SELECT COUNT(*) FROM players_new WHERE last_solved_puzzle_id IS NOT NULL) = (SELECT COUNT(*) FROM players WHERE last_solved_day > 0),
  (SELECT COUNT(*) FROM devices) = (SELECT COUNT(*) FROM player_tokens),
  (SELECT COUNT(*) FROM identities_new) = (SELECT COUNT(*) FROM identities),
  (SELECT COUNT(*) FROM friends_new) = (SELECT COUNT(*) FROM friends),
  (SELECT COUNT(*) FROM daily_results_new) = (SELECT COUNT(*) FROM daily_results),
  (SELECT COALESCE(SUM(json_array_length(attempts)), 0) FROM daily_results_new) = (SELECT COALESCE(SUM(guesses), 0) FROM daily_results),
  (SELECT COUNT(solved_at) || '/' || COUNT(failed_at) FROM daily_results_new) = (SELECT COUNT(CASE WHEN done = 1 AND solved = 1 THEN 1 END) || '/' || COUNT(CASE WHEN done = 1 AND solved = 0 THEN 1 END) FROM daily_results),
  (SELECT COUNT(*) FROM push_subscriptions_new) = (SELECT COUNT(*) FROM push_subscriptions),
  (SELECT COUNT(*) FROM room_invites_new) = (SELECT COUNT(*) FROM room_invites)
);
DROP TABLE m2_asserts;

-- Children before parents. daily_stats (D10) and auth_challenges (D11) are gone for good.
DROP TABLE player_tokens;
DROP TABLE identities;
DROP TABLE friends;
DROP TABLE daily_results;
DROP TABLE push_subscriptions;
DROP TABLE room_invites;
DROP TABLE daily_stats;
DROP TABLE auth_challenges;
DROP TABLE players;

ALTER TABLE players_new RENAME TO players;
ALTER TABLE identities_new RENAME TO identities;
ALTER TABLE friends_new RENAME TO friends;
ALTER TABLE daily_results_new RENAME TO daily_results;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;
ALTER TABLE room_invites_new RENAME TO room_invites;

-- Every player link is indexed (cascading deletes and lookups by player).
CREATE INDEX devices_player_id ON devices(player_id);
CREATE INDEX identities_player_id ON identities(player_id);
CREATE INDEX friends_friend_id ON friends(friend_id);
CREATE INDEX push_subscriptions_player_id ON push_subscriptions(player_id);
CREATE INDEX room_invites_invitee_id ON room_invites(invitee_id, created_at);
CREATE INDEX room_invites_inviter_id ON room_invites(inviter_id, created_at);
CREATE INDEX room_invites_created_at ON room_invites(created_at);
CREATE INDEX players_last_solved_puzzle_id ON players(last_solved_puzzle_id);
-- Longest streaks board: shown players by streak.
CREATE INDEX players_streak ON players(show_on_leaderboard, cur_streak);
-- A Daily's board in its order: solved first, fewest attempts, fastest. The expressions are the ones the queries use
-- (src/db.ts RANK_ORDER), so the board reads ~50 index entries in order instead of sorting every game of the day.
-- Expressions, not a stored attempt count: nothing to keep in step, and a dump of the table restores as is.
-- Also the index of puzzle_id (deleting a puzzle checks it has no games).
CREATE INDEX daily_results_rank ON daily_results(puzzle_id, solved_at IS NULL, json_array_length(attempts), COALESCE(solved_at, failed_at) - started_at);

CREATE TRIGGER players_account_id_permanent BEFORE UPDATE OF account_id ON players WHEN NEW.account_id IS NOT OLD.account_id
BEGIN SELECT RAISE(ABORT, 'players.account_id is permanent'); END;
