-- #322: a Daily game's length, live from the settings: the seconds of its day's difficulty when the game starts, kept on
-- the game so a change applies to games started afterwards and never to one under way. Additive only: settings rows,
-- and a column whose default is the length every game had before (90 s), so games already played and those the
-- Worker still running during the deploy starts keep theirs.
INSERT INTO settings (name, value) VALUES ('daily_easy_seconds', '90');
INSERT INTO settings (name, value) VALUES ('daily_hard_seconds', '120');
ALTER TABLE daily_games ADD COLUMN seconds INTEGER NOT NULL DEFAULT 90 CHECK (seconds BETWEEN 30 AND 600);
