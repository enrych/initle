-- #317: a Daily's difficulty by its day of the week. Each difficulty is a pool of initials: so many letters, and so
-- many well-known entities (well_known_min_views) with an alias under them; max_well_known null is no maximum. The
-- hard pool is drawn on the days daily_hard_weekdays lists (sun, mon, tue, wed, thu, fri, sat), the easy pool on every
-- other day. Rooms and Solo keep playable_min_well_known. Additive only: settings rows.
--
-- Easy: 212 initials in production at launch (24 of one letter, 188 of two).
INSERT INTO settings (name, value) VALUES ('daily_easy_min_letters', '1');
INSERT INTO settings (name, value) VALUES ('daily_easy_max_letters', '2');
INSERT INTO settings (name, value) VALUES ('daily_easy_min_well_known', '150');
INSERT INTO settings (name, value) VALUES ('daily_easy_max_well_known', 'null');
INSERT INTO settings (name, value) VALUES ('daily_hard_min_letters', '2');
INSERT INTO settings (name, value) VALUES ('daily_hard_max_letters', '3');
INSERT INTO settings (name, value) VALUES ('daily_hard_min_well_known', '15');
INSERT INTO settings (name, value) VALUES ('daily_hard_max_well_known', '150');
-- Empty at launch: every day is easy until the owner turns hard days on, e.g. weekends:
-- UPDATE settings SET value = '["sat","sun"]' WHERE name = 'daily_hard_weekdays'
INSERT INTO settings (name, value) VALUES ('daily_hard_weekdays', '[]');
