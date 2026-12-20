-- #92: the "About this" blurb (puzzles.about, 0008) shows under the answer once a puzzle ends. Short and in our own
-- words: at most 200 characters. SQLite can't add a CHECK to an existing column, so triggers guard it instead.
CREATE TRIGGER puzzles_about_short_insert BEFORE INSERT ON puzzles
WHEN length(NEW.about) > 200
BEGIN SELECT RAISE(ABORT, 'puzzles.about: at most 200 characters'); END;

CREATE TRIGGER puzzles_about_short_update BEFORE UPDATE OF about ON puzzles
WHEN length(NEW.about) > 200
BEGIN SELECT RAISE(ABORT, 'puzzles.about: at most 200 characters'); END;
