-- When a player's stored time zone last changed (#192): the zone decides the date of their Daily, so a request may
-- change it at most once a day. Null: never changed since this column came (the next change is taken).
--
-- Expand only: a nullable column the running Worker never names.
ALTER TABLE players ADD COLUMN time_zone_changed_at INTEGER;
