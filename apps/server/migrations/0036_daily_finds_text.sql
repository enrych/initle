-- The text a player typed for each name found in a Daily (#236): a found name's report names what was typed, not the
-- name it counted as (an alternate name, "Bombay" for Mumbai, is the spelling to review), and a resumed game issues
-- the same receipts as the live answers did.
--
-- Expand only: a nullable column the running Worker never names. NULL only on finds made before it, which exist only
-- on development databases: production gets 0034 and this in one deploy.
ALTER TABLE daily_finds ADD COLUMN text TEXT CHECK (text IS NULL OR length(text) >= 1);
