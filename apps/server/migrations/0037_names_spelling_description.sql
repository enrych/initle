-- What a reveal shows of a name (#248): each spelling as written, so a name is shown the way it fits the initials
-- ("Saint Augustine" under SA, which its match key "saintaugustine" can't say), and what each name is, for the details
-- a player opens from the reveal: Wikipedia's short description, its kind, its year and its country. All are written
-- by the import (#223).
--
-- Expand only: nullable columns the running Worker never names. NULL on rows the import wrote before them, and where
-- the import found nothing: a spelling is then shown as its name, and a name's details leave that line out.
ALTER TABLE name_spellings ADD COLUMN spelling TEXT CHECK (spelling IS NULL OR trim(spelling) <> '');
ALTER TABLE names ADD COLUMN description TEXT CHECK (description IS NULL OR trim(description) <> '');
ALTER TABLE names ADD COLUMN kind TEXT CHECK (kind IS NULL OR kind IN ('person', 'character', 'film', 'tv series', 'song', 'album', 'book', 'video game', 'band', 'company', 'brand', 'product', 'software', 'website', 'city', 'country', 'place', 'building', 'event', 'team', 'ship', 'award', 'other'));
-- The year it is of (born, released, founded), negative before the common era.
ALTER TABLE names ADD COLUMN year INTEGER;
-- ISO 3166-1 alpha-2.
ALTER TABLE names ADD COLUMN country TEXT CHECK (country IS NULL OR (length(country) = 2 AND country NOT GLOB '*[^A-Z]*'));
