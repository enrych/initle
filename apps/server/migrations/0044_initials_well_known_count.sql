-- #359: how many well-known entities each initials has, stored so the draw reads it instead of counting aliases live
-- (about 111k rows a start). Added in place: no row is written. Left at 0 here: `initials recount` (tools/import)
-- fills it off-peak in slices, as one statement over every alias would risk D1's query limit.
ALTER TABLE initials ADD COLUMN well_known_count INTEGER NOT NULL DEFAULT 0 CHECK (well_known_count >= 0);

-- The draw's read: initials in a level's range of counts, each with its text for the letters' limit.
CREATE INDEX initials_well_known_count ON initials (well_known_count, initials);
