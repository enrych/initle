-- The catalogue at scale (#103, #82 D18): puzzles are read from D1 on demand by indexed queries, never loaded whole.
-- Solo keeps each player's place in each pack here (solo_progress) instead of a seen-list from the browser.
-- Expand/contract: content_version and its bump triggers stay for now (the code no longer reads them, but the version
-- before this one does while it rolls out); a later migration drops them once this has deployed.

-- A puzzle's number within its pack, 1, 2, 3, … in the order added: what a random pick or a Solo shuffle draws.
-- Given on insert from packs.next_seq (puzzles_seq_assign), permanent and never reused: a deleted puzzle leaves a gap,
-- which readers skip.
ALTER TABLE puzzles ADD COLUMN seq INTEGER CHECK (seq IS NULL OR seq >= 1);
UPDATE puzzles SET seq = n.seq
  FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY pack_id ORDER BY CAST(substr(id, length(pack_id) + 2) AS INTEGER)) AS seq FROM puzzles) AS n
 WHERE n.id = puzzles.id;
-- Every pick by pack and number; also the pack foreign key's index (it replaces puzzles_pack_id).
CREATE UNIQUE INDEX puzzles_pack_seq ON puzzles(pack_id, seq);
DROP INDEX puzzles_pack_id;
-- The puzzles not yet a Daily, by pack and number: the Daily pick seeks a random place in it.
CREATE INDEX puzzles_unused ON puzzles(pack_id, seq) WHERE daily_date IS NULL;

-- How many puzzles a pack has (the pack picker shows it), and the number its next puzzle gets (so its numbers run
-- 1..next_seq - 1). Both kept by the triggers below.
ALTER TABLE packs ADD COLUMN puzzle_count INTEGER NOT NULL DEFAULT 0 CHECK (puzzle_count >= 0);
ALTER TABLE packs ADD COLUMN next_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_seq >= 1);
UPDATE packs SET puzzle_count = (SELECT COUNT(*) FROM puzzles WHERE pack_id = packs.id),
                 next_seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM puzzles WHERE pack_id = packs.id);

CREATE TRIGGER puzzles_seq_given BEFORE INSERT ON puzzles WHEN NEW.seq IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'puzzles.seq is given automatically: leave it out'); END;

CREATE TRIGGER puzzles_seq_assign AFTER INSERT ON puzzles
BEGIN
  UPDATE puzzles SET seq = (SELECT next_seq FROM packs WHERE id = NEW.pack_id) WHERE id = NEW.id;
  UPDATE packs SET next_seq = next_seq + 1, puzzle_count = puzzle_count + 1 WHERE id = NEW.pack_id;
END;

-- The numbers given only grow.
CREATE TRIGGER packs_next_seq_grows BEFORE UPDATE OF next_seq ON packs WHEN NEW.next_seq < OLD.next_seq
BEGIN SELECT RAISE(ABORT, 'packs.next_seq only grows'); END;

CREATE TRIGGER puzzles_seq_permanent BEFORE UPDATE OF seq ON puzzles WHEN OLD.seq IS NOT NULL AND NEW.seq IS NOT OLD.seq
BEGIN SELECT RAISE(ABORT, 'puzzles.seq is permanent'); END;

CREATE TRIGGER puzzles_count_delete AFTER DELETE ON puzzles
BEGIN UPDATE packs SET puzzle_count = puzzle_count - 1 WHERE id = OLD.pack_id; END;

-- One player's place in one pack's Solo shuffle (src/content.ts soloNext). Cycle `cycle` walks positions 0, 1, … in
-- a shuffled order of the numbers 1..cycle_size (the pack's highest seq when the cycle began, keyed by player, pack
-- and cycle), then the numbers added since, in order. `position` is the next one to play; `played` counts the
-- puzzles served this cycle (what's left = the pack's puzzle_count - played).
CREATE TABLE solo_progress (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  pack_id TEXT NOT NULL REFERENCES packs(id) ON UPDATE RESTRICT ON DELETE CASCADE,
  cycle INTEGER NOT NULL CHECK (cycle >= 0),
  cycle_size INTEGER NOT NULL CHECK (cycle_size >= 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  played INTEGER NOT NULL CHECK (played >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, pack_id)
) STRICT;
-- Deleting a pack finds its rows.
CREATE INDEX solo_progress_pack_id ON solo_progress(pack_id);
