-- #103 (D18), contract step: nothing reads content_version since 0014's release (puzzles are read on demand), so its
-- bump triggers and the table go. Kept through 0014 so old isolates still running during that deploy never failed.
DROP TRIGGER IF EXISTS packs_bump_insert;
DROP TRIGGER IF EXISTS packs_bump_update;
DROP TRIGGER IF EXISTS packs_bump_delete;
DROP TRIGGER IF EXISTS puzzles_bump_insert;
DROP TRIGGER IF EXISTS puzzles_bump_update;
DROP TRIGGER IF EXISTS puzzles_bump_delete;
DROP TABLE IF EXISTS content_version;
