-- The Google profile of a sign-in (#174): the verified email, the name and the photo URL Google gives, refreshed on
-- every sign-in. NULL when Google gave none, or for a sign-in saved before this and not used since. Kept for the
-- account, and later the avatar; never sent to the app or to analytics. Deleting the player deletes them with the row.
--
-- Expand only: the Worker still running during the deploy never names these columns, so its inserts leave them NULL.
ALTER TABLE identities ADD COLUMN email TEXT CHECK (email IS NULL OR (length(email) BETWEEN 3 AND 254 AND email GLOB '?*@?*'));
ALTER TABLE identities ADD COLUMN name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 200);
ALTER TABLE identities ADD COLUMN picture_url TEXT CHECK (picture_url IS NULL OR (length(picture_url) <= 2048 AND picture_url GLOB 'https://*'));
