-- Replaced by the difficulty levels (0038); the Worker that read these no longer runs.
DELETE FROM settings WHERE name IN (
  'playable_min_well_known',
  'daily_easy_min_letters', 'daily_easy_max_letters', 'daily_easy_min_well_known', 'daily_easy_max_well_known',
  'daily_hard_min_letters', 'daily_hard_max_letters', 'daily_hard_min_well_known', 'daily_hard_max_well_known'
);
