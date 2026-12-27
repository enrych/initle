-- A player's next time zone (#192): the stored zone decides the date of their Daily, so a request in another zone
-- only records it here, and it takes over once the date it was asked on has ended under both zones
-- (players/time-zone-change.ts). The dates a player plays stay in order: none twice, none ahead of its turn.
--
-- Expand only: nullable columns the running Worker never names.
ALTER TABLE players ADD COLUMN pending_time_zone TEXT;
-- The player's date, under the stored zone, when pending_time_zone was asked for.
ALTER TABLE players ADD COLUMN pending_time_zone_asked_on TEXT
  CHECK (pending_time_zone_asked_on IS NULL OR pending_time_zone_asked_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
