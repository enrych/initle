-- Renamed to level_impossible_* (0041); the Worker that read these no longer runs.
DELETE FROM settings WHERE name IN ('level_legendary_min_well_known', 'level_legendary_max_well_known');
