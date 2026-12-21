-- Titles at scale (#144, #82 D20): `puzzles` holds every imported title, curated or not. Solo, rooms and the Daily draw
-- only the titles at or above their pack's bar (popularity >= packs.min_popularity: one console edit moves it); Daily
-- 2.0 (#135) will look titles up by their initials.

-- How well known a title is: its Wikipedia sitelinks (the import sets it). The 2,110 titles before this get a
-- popularity no bar reaches, so they stay playable until the import matches them to Wikidata and sets the real one.
ALTER TABLE puzzles ADD COLUMN popularity INTEGER NOT NULL DEFAULT 0 CHECK (popularity >= 0);
UPDATE puzzles SET popularity = 1000000;
ALTER TABLE packs ADD COLUMN min_popularity INTEGER NOT NULL DEFAULT 0 CHECK (min_popularity >= 0);

-- The board's initials, exactly as the game shows them (core initials(): "T L O T R : T T T"). That rule (Unicode
-- diacritics, number words, '&', punctuation tiles) can't be written in SQL, so the Worker computes it: the import
-- writes it with the title; a row inserted without it (the console) or whose answer changes is left '' (below), and the
-- scheduled job fills every '' (content.ts fillInitials). Never type it by hand.
ALTER TABLE puzzles ADD COLUMN initials TEXT NOT NULL DEFAULT '';
CREATE TRIGGER puzzles_initials_stale AFTER UPDATE OF answer ON puzzles
WHEN NEW.answer IS NOT OLD.answer AND NEW.initials IS OLD.initials
BEGIN UPDATE puzzles SET initials = '' WHERE id = NEW.id; END;
-- Every answer has initials: at least one letter, digit or '&'. (SQLite can't add a CHECK to an existing column.)
CREATE TRIGGER puzzles_answer_has_initials_insert BEFORE INSERT ON puzzles
WHEN NEW.answer NOT GLOB '*[A-Za-z0-9&]*'
BEGIN SELECT RAISE(ABORT, 'puzzles.answer: needs a letter or digit (it has no initials)'); END;
CREATE TRIGGER puzzles_answer_has_initials_update BEFORE UPDATE OF answer ON puzzles
WHEN NEW.answer NOT GLOB '*[A-Za-z0-9&]*'
BEGIN SELECT RAISE(ABORT, 'puzzles.answer: needs a letter or digit (it has no initials)'); END;
-- Titles by initials, best known first (#135), and the ones still to fill ('').
CREATE INDEX puzzles_initials ON puzzles(initials, popularity);

-- seq is now a title's number among the pack's playable titles: given (from packs.next_seq, permanent, never reused,
-- as in 0014) when the title first reaches the pack's bar, NULL while it never has. So the draws, which pick random
-- numbers 1..next_seq - 1, hit playable titles, not the hundreds of thousands below the bar. A title that drops below
-- the bar keeps its number and is a gap the draws skip (as a deleted one). puzzle_count counts the playable titles
-- (numbered and at the bar), the count the pack picker shows.
--   - On insert, or when its own popularity rises to the bar: numbered at once (the triggers below).
--   - When the bar is lowered: the titles newly at it are numbered by the scheduled job, in random order (content.ts
--     numberAtBar), so a Solo cycle's tail isn't served in popularity order.
DROP TRIGGER puzzles_seq_assign;
CREATE TRIGGER puzzles_seq_assign AFTER INSERT ON puzzles
WHEN NEW.popularity >= (SELECT min_popularity FROM packs WHERE id = NEW.pack_id)
BEGIN
  UPDATE puzzles SET seq = (SELECT next_seq FROM packs WHERE id = NEW.pack_id) WHERE id = NEW.id;
  UPDATE packs SET next_seq = next_seq + 1, puzzle_count = puzzle_count + 1 WHERE id = NEW.pack_id;
END;

-- Reaches the bar: numbered if it never was, and counted.
CREATE TRIGGER puzzles_popularity_in AFTER UPDATE OF popularity ON puzzles
WHEN NEW.popularity >= (SELECT min_popularity FROM packs WHERE id = NEW.pack_id)
 AND (OLD.seq IS NULL OR OLD.popularity < (SELECT min_popularity FROM packs WHERE id = NEW.pack_id))
BEGIN
  UPDATE puzzles SET seq = (SELECT next_seq FROM packs WHERE id = NEW.pack_id) WHERE id = NEW.id AND seq IS NULL;
  -- NEW is the row as this update left it, before the line above: NEW.seq IS NULL (1) when a number was just given.
  UPDATE packs SET next_seq = next_seq + (NEW.seq IS NULL), puzzle_count = puzzle_count + 1 WHERE id = NEW.pack_id;
END;

-- Drops below it: no longer counted (its number stays, a gap). pack_id is permanent (0010): NEW's is OLD's.
CREATE TRIGGER puzzles_popularity_out AFTER UPDATE OF popularity ON puzzles
WHEN NEW.seq IS NOT NULL
 AND OLD.popularity >= (SELECT min_popularity FROM packs WHERE id = NEW.pack_id)
 AND NEW.popularity < (SELECT min_popularity FROM packs WHERE id = NEW.pack_id)
BEGIN UPDATE packs SET puzzle_count = puzzle_count - 1 WHERE id = NEW.pack_id; END;

DROP TRIGGER puzzles_count_delete;
CREATE TRIGGER puzzles_count_delete AFTER DELETE ON puzzles
WHEN OLD.seq IS NOT NULL AND OLD.popularity >= (SELECT min_popularity FROM packs WHERE id = OLD.pack_id)
BEGIN UPDATE packs SET puzzle_count = puzzle_count - 1 WHERE id = OLD.pack_id; END;

-- The bar moves (a console edit): the pack is counted again (its numbered titles at the new bar). Titles newly at it
-- that never had a number join the count when the scheduled job numbers them.
CREATE TRIGGER packs_min_popularity AFTER UPDATE OF min_popularity ON packs
WHEN NEW.min_popularity IS NOT OLD.min_popularity
BEGIN
  UPDATE packs SET puzzle_count = (SELECT COUNT(*) FROM puzzles WHERE pack_id = NEW.id AND seq IS NOT NULL AND popularity >= NEW.min_popularity)
   WHERE id = NEW.id;
END;

-- A pack's titles by popularity: what the bar triggers and the job's numbering seek and count.
CREATE INDEX puzzles_pack_popularity ON puzzles(pack_id, popularity, seq);
-- The unused puzzles index (0014) leaves out titles never playable (no number): the Daily pick and its count walk it.
DROP INDEX puzzles_unused;
CREATE INDEX puzzles_unused ON puzzles(pack_id, seq) WHERE daily_date IS NULL AND seq IS NOT NULL;

-- The bars of the packs an import fills (#104's thresholds), so an import never numbers everything it adds. The
-- curated-only packs (idioms, quotes, places, hindisongs) keep 0. Every title before this is above them (1000000).
UPDATE packs SET min_popularity = 40 WHERE id = 'movies';
UPDATE packs SET min_popularity = 10 WHERE id = 'bollywood';
UPDATE packs SET min_popularity = 30 WHERE id = 'tv';
UPDATE packs SET min_popularity = 20 WHERE id = 'songs';
UPDATE packs SET min_popularity = 30 WHERE id = 'books';
