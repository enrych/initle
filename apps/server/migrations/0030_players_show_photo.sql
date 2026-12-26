-- A signed-in player's avatar is the photo of their sign-in (identities.picture_url, #174) unless they turn that off in
-- the account sheet (#201). 1: show the photo once the player has one; 0: always the emoji they picked (players.avatar).
-- On by default, so it applies from the first sign-in; a guest has no photo, and the value changes nothing for them.
--
-- Expand only: the Worker still running during the deploy never names this column, so its inserts take the default.
ALTER TABLE players ADD COLUMN show_photo INTEGER NOT NULL DEFAULT 1 CHECK (show_photo IN (0, 1));
