-- The hardest level is now Impossible: its rows take Legendary's values as they stand. The Worker being replaced still
-- reads the level_legendary_* rows, so they stay until it no longer runs.
INSERT INTO settings (name, value) SELECT 'level_impossible_min_well_known', value FROM settings WHERE name = 'level_legendary_min_well_known';
INSERT INTO settings (name, value) SELECT 'level_impossible_max_well_known', value FROM settings WHERE name = 'level_legendary_max_well_known';
