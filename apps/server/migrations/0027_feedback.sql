-- In-app feedback (#141): each Bug / Idea / Other a player sends, also emailed to the owner. The row is the record
-- (browse it in Drizzle Studio); the email is a copy. Context is non-personal: the page path, the app's build, the
-- OS and browser family read from the User-Agent (never the header itself), and the room code or Daily date.
--
-- player_id is SET NULL, not CASCADE: feedback is a message to us, so it outlives the player (a deleted account, or a
-- guest merged into its account on sign-in) unlinked from them. The Privacy page says so.
--
-- Expand only: a new table the running Worker never names.
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY,
  player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'idea', 'other')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  contact TEXT CHECK (contact IS NULL OR length(contact) BETWEEN 1 AND 200),
  page TEXT NOT NULL CHECK (length(page) BETWEEN 1 AND 200 AND page GLOB '/*'),
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 40),
  os TEXT NOT NULL CHECK (length(os) BETWEEN 1 AND 32),
  browser TEXT NOT NULL CHECK (length(browser) BETWEEN 1 AND 32),
  room_code TEXT CHECK (room_code IS NULL OR length(room_code) BETWEEN 4 AND 5),
  daily_date TEXT CHECK (daily_date IS NULL OR daily_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at INTEGER NOT NULL
) STRICT;

-- Deleting a player sets its feedback's player_id to NULL: this index finds those rows instead of scanning the table.
CREATE INDEX feedback_player_id ON feedback(player_id);
