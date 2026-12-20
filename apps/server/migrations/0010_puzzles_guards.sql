-- Guards on puzzles edited in the D1 console (#31). After the seed (0009), which sets the past Dailies.

-- Ids are permanent: saved Solo progress, rooms and Daily results name them. Puzzles are numbered within their pack.
CREATE TRIGGER packs_id_permanent BEFORE UPDATE OF id ON packs WHEN NEW.id IS NOT OLD.id
BEGIN SELECT RAISE(ABORT, 'packs.id is permanent'); END;

CREATE TRIGGER puzzles_id_permanent BEFORE UPDATE OF id, pack_id ON puzzles
WHEN NEW.id IS NOT OLD.id OR NEW.pack_id IS NOT OLD.pack_id
BEGIN SELECT RAISE(ABORT, 'puzzles.id and pack_id are permanent'); END;

-- Once a puzzle is a Daily, its date and answer are history (hint, aliases and about stay editable), and it stays.
CREATE TRIGGER puzzles_daily_locked BEFORE UPDATE OF daily_date, answer ON puzzles
WHEN OLD.daily_date IS NOT NULL AND (NEW.daily_date IS NOT OLD.daily_date OR NEW.answer IS NOT OLD.answer)
BEGIN SELECT RAISE(ABORT, 'a Daily keeps its daily_date and answer'); END;

CREATE TRIGGER puzzles_daily_kept BEFORE DELETE ON puzzles WHEN OLD.daily_date IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a Daily cannot be deleted'); END;

-- No backfill: a Daily is scheduled for today (UTC) or later.
CREATE TRIGGER puzzles_daily_not_past_insert BEFORE INSERT ON puzzles
WHEN NEW.daily_date IS NOT NULL AND NEW.daily_date < date('now')
BEGIN SELECT RAISE(ABORT, 'daily_date cannot be in the past'); END;

CREATE TRIGGER puzzles_daily_not_past_update BEFORE UPDATE OF daily_date ON puzzles
WHEN NEW.daily_date IS NOT NULL AND NEW.daily_date IS NOT OLD.daily_date AND NEW.daily_date < date('now')
BEGIN SELECT RAISE(ABORT, 'daily_date cannot be in the past'); END;

-- Any change to the content bumps the version, so Workers reload their copy (src/content.ts).
CREATE TRIGGER packs_bump_insert AFTER INSERT ON packs BEGIN UPDATE content_version SET version = version + 1; END;
CREATE TRIGGER packs_bump_update AFTER UPDATE ON packs BEGIN UPDATE content_version SET version = version + 1; END;
CREATE TRIGGER packs_bump_delete AFTER DELETE ON packs BEGIN UPDATE content_version SET version = version + 1; END;
CREATE TRIGGER puzzles_bump_insert AFTER INSERT ON puzzles BEGIN UPDATE content_version SET version = version + 1; END;
CREATE TRIGGER puzzles_bump_update AFTER UPDATE ON puzzles BEGIN UPDATE content_version SET version = version + 1; END;
CREATE TRIGGER puzzles_bump_delete AFTER DELETE ON puzzles BEGIN UPDATE content_version SET version = version + 1; END;
