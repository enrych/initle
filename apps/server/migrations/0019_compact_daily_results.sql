-- #107: games older than COMPACT_AFTER_DAYS (wrangler.jsonc) keep their attempt count, outcome and times, not the
-- guesses typed (src/compact.ts). The hourly job walks daily_results in rowid order (rowid follows started_at: a row
-- is inserted when its game starts) and keeps its place here, so each run reads only the next few rows: no scan, no
-- extra index. One row per job.
CREATE TABLE job_cursors (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
) STRICT;
INSERT INTO job_cursors (name, value) VALUES ('compact_daily_results', 0);
