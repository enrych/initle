-- What the reveal shows of a name (#189): each spelling as written ("Senator Amidala"), and of the name its short
-- description from English Wikipedia ("Bishop and theologian (354–430)"), its kind ("film", the importer's
-- name-kinds.ts owns the set), a year (negative before the common era), a country (ISO 3166-1 alpha-2) and its free
-- lead image (a Wikimedia Commons file name, "Barack_Obama.jpg").
-- Expand-only: nullable columns that the running Worker never names, written by the next import. Null means the
-- import hasn't written one (rows from before it), or the sources have none.
ALTER TABLE name_spellings ADD COLUMN spelling TEXT;
ALTER TABLE names ADD COLUMN description TEXT;
ALTER TABLE names ADD COLUMN kind TEXT;
ALTER TABLE names ADD COLUMN year INTEGER;
ALTER TABLE names ADD COLUMN country TEXT CHECK (country GLOB '[A-Z][A-Z]');
ALTER TABLE names ADD COLUMN image TEXT;
