-- Face-offs: two friends race through the same puzzles for a fixed time. Most solved wins.
-- No semicolons in comments: src/db.ts splits statements on them.
CREATE TABLE IF NOT EXISTS faceoffs (
  id TEXT PRIMARY KEY,
  challenger TEXT NOT NULL,
  opponent TEXT NOT NULL,
  packs TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  -- open, declined, done or expired
  status TEXT NOT NULL DEFAULT 'open',
  -- the challenger's waiting screen keeps this in the future while they wait for a live race
  waiting_until INTEGER NOT NULL DEFAULT 0,
  live INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS faceoffs_challenger ON faceoffs(challenger, created_at);
CREATE INDEX IF NOT EXISTS faceoffs_opponent ON faceoffs(opponent, created_at);

-- One run per player per face-off. The current puzzle is faceoffItem(pool, seed, idx).
CREATE TABLE IF NOT EXISTS faceoff_runs (
  faceoff_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  idx INTEGER NOT NULL DEFAULT 0,
  stage INTEGER NOT NULL DEFAULT 0,
  locked TEXT NOT NULL DEFAULT '[]',
  solved INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  guesses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (faceoff_id, player_id)
);
