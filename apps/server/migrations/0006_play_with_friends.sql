-- Play with friends: Web Push subscriptions and room invites.
-- No semicolons in comments: src/db.ts splits statements on them.

-- One row per browser. Saving an endpoint again moves it to whoever is signed in there now.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subscriptions_player ON push_subscriptions(player_id);

-- Invites into a live room. Open for INVITE_TTL_MS after created_at (expiry is computed, not stored).
CREATE TABLE IF NOT EXISTS room_invites (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  inviter TEXT NOT NULL,
  invitee TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- open, accepted or declined
  status TEXT NOT NULL DEFAULT 'open'
);
CREATE INDEX IF NOT EXISTS room_invites_invitee ON room_invites(invitee, created_at);
CREATE INDEX IF NOT EXISTS room_invites_created ON room_invites(created_at);
-- Face-offs are gone, replaced by live rooms with invites
DROP TABLE IF EXISTS faceoff_runs;
DROP TABLE IF EXISTS faceoffs;
