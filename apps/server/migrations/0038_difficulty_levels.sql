-- #339: difficulty levels. Each level takes initials by how many well-known entities (well_known_min_views) have an
-- alias under them, whatever their letters; max null is no maximum. Solo and rooms draw at the levels picked, and each
-- of the Daily's difficulties names its levels (easy days Easy; hard days Medium and Hard). Additive only: settings
-- rows. The Worker this replaces still reads playable_min_well_known and daily_{easy,hard}_{min,max}_{letters,well_known},
-- so they are dropped in a later deploy.
--
-- Production, January 2027 (initials of up to three letters, the most a draw reads): Easy 212 (24 of one letter, 188 of
-- two), Medium 211, Hard 744, Legendary 3,343. Easy days draw the 212 they drew before. Hard days (off at launch) gain
-- Q and X (one letter, 137 and 122) and lose RT (150 exactly, now Easy).
INSERT INTO settings (name, value) VALUES ('level_easy_min_well_known', '150');
INSERT INTO settings (name, value) VALUES ('level_easy_max_well_known', 'null');
INSERT INTO settings (name, value) VALUES ('level_medium_min_well_known', '50');
INSERT INTO settings (name, value) VALUES ('level_medium_max_well_known', '149');
INSERT INTO settings (name, value) VALUES ('level_hard_min_well_known', '15');
INSERT INTO settings (name, value) VALUES ('level_hard_max_well_known', '49');
INSERT INTO settings (name, value) VALUES ('level_legendary_min_well_known', '5');
INSERT INTO settings (name, value) VALUES ('level_legendary_max_well_known', '14');
INSERT INTO settings (name, value) VALUES ('daily_easy_levels', '["easy"]');
INSERT INTO settings (name, value) VALUES ('daily_hard_levels', '["medium","hard"]');
