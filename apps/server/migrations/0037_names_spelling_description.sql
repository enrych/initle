-- What a reveal shows of a name (#248): each spelling as written, so a name is shown the way it fits the initials
-- ("Saint Augustine" under SA, which its match key "saintaugustine" can't say), and what each name is, for the details
-- a player opens from the reveal: Wikipedia's short description, its kind, its year and its country. All are written
-- by the import (#223).
--
-- Expand only: nullable columns the running Worker never names. NULL on rows the import wrote before them, and where
-- the import found nothing: a spelling is then shown as its name, and a name's details leave that line out.
ALTER TABLE name_spellings ADD COLUMN spelling TEXT CHECK (spelling IS NULL OR trim(spelling) <> '');
ALTER TABLE names ADD COLUMN description TEXT CHECK (description IS NULL OR trim(description) <> '');
-- What kind of thing a name is, one row each, with the ids @initle/core's NAME_KINDS has (a test holds them equal):
-- a new kind is one INSERT in a new migration, and a line in core.
CREATE TABLE kinds (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE CHECK (trim(name) <> '')) STRICT;
INSERT INTO kinds (id, name) VALUES (1, 'person'), (2, 'character'), (3, 'film'), (4, 'tv series'), (5, 'song'), (6, 'album'), (7, 'video game'), (8, 'website'), (9, 'software'), (10, 'book'), (11, 'band'), (12, 'team'), (13, 'country'), (14, 'city'), (15, 'company'), (16, 'brand'), (17, 'product'), (18, 'building'), (19, 'ship'), (20, 'award'), (21, 'event'), (22, 'place'), (23, 'other');
ALTER TABLE names ADD COLUMN kind_id INTEGER REFERENCES kinds(id) ON DELETE RESTRICT;
-- The year it is of (born, released, founded), negative before the common era.
ALTER TABLE names ADD COLUMN year INTEGER;
-- ISO 3166-1 alpha-2.
ALTER TABLE names ADD COLUMN country TEXT CHECK (country IS NULL OR (length(country) = 2 AND country NOT GLOB '*[^A-Z]*'));
