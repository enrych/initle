-- Tables nothing reads or writes any more (#26). Children before parents: D1 enforces foreign keys.
-- packs and pack_items: custom packs were removed. passkeys and recovery_codes: sign-in is identities now.
-- google_accounts: copied into identities by 0004_identities.sql.
DROP TABLE IF EXISTS pack_items;
DROP TABLE IF EXISTS packs;
DROP TABLE IF EXISTS passkeys;
DROP TABLE IF EXISTS recovery_codes;
DROP TABLE IF EXISTS google_accounts;
