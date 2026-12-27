-- What the reveal shows of a name (#189): each spelling as written ("Senator Amidala"), and the name's short
-- description from English Wikipedia ("Bishop and theologian (354–430)").
-- Expand-only: two nullable columns that the running Worker never names, written by the next import. Null means the
-- import hasn't written one (rows from before it), or Wikipedia has no short description.
ALTER TABLE name_spellings ADD COLUMN spelling TEXT;
ALTER TABLE names ADD COLUMN description TEXT;
