-- #324: the Wikipedia views a year an entity needs for an entry naming it to count, in every mode, and to be offered
-- as a typo's correction. 0 at launch: every entity counts, however obscure. Entities added by hand (no views) always
-- count. Additive only: a settings row.
INSERT INTO settings (name, value) VALUES ('answer_min_views', '0');
