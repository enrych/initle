// The D1 schema as migrations/ (apps/server) leaves it, column for column: the migrations create it, this file types
// the queries. apps/server/test/drizzle-schema.test.ts fails when the two differ. Keys are the column names, so a
// column has one name in SQL and in code. Not here: STRICT and the triggers (Drizzle has no words for them); they
// live in the migrations only.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const DATE_GLOB = "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

export const packs = sqliteTable(
  "packs",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    category: text().notNull(),
    description: text().notNull(),
    sort_order: integer().notNull().unique(),
    puzzle_count: integer().notNull().default(0),
    next_seq: integer().notNull().default(1),
    min_popularity: integer().notNull().default(0),
  },
  () => [
    check("packs_id", sql`length(id) BETWEEN 2 AND 16 AND id NOT GLOB '*[^a-z]*'`),
    check("packs_name", sql`trim(name) <> ''`),
    check("packs_category", sql`trim(category) <> ''`),
    check("packs_description", sql`trim(description) <> ''`),
    check("packs_puzzle_count", sql`puzzle_count >= 0`),
    check("packs_next_seq", sql`next_seq >= 1`),
    check("packs_min_popularity", sql`min_popularity >= 0`),
  ],
);

export const puzzles = sqliteTable(
  "puzzles",
  {
    id: text().primaryKey(),
    pack_id: text()
      .notNull()
      .references(() => packs.id, { onUpdate: "restrict", onDelete: "restrict" }),
    answer: text().notNull(),
    hint: text().notNull(),
    aliases: text().notNull().default("[]"),
    about: text(),
    daily_date: text().unique(),
    seq: integer(),
    source: text(),
    popularity: integer().notNull().default(0),
    initials: text().notNull().default(""),
    imdb_id: text(),
  },
  (t) => [
    check("puzzles_answer", sql`trim(answer) <> '' AND instr(trim(answer), ' ') > 0`),
    check("puzzles_hint", sql`trim(hint) <> ''`),
    check("puzzles_aliases", sql`json_valid(aliases) AND json_type(aliases) = 'array'`),
    check("puzzles_about", sql`about IS NULL OR trim(about) <> ''`),
    check("puzzles_daily_date", sql.raw(`daily_date IS NULL OR (daily_date GLOB ${DATE_GLOB} AND date(daily_date) = daily_date)`)),
    check("puzzles_seq", sql`seq IS NULL OR seq >= 1`),
    check("puzzles_source", sql`source IS NULL OR (source GLOB 'wikidata:Q[1-9]*' AND substr(source, 11) NOT GLOB '*[^0-9]*')`),
    check("puzzles_popularity", sql`popularity >= 0`),
    check("puzzles_imdb_id", sql`imdb_id IS NULL OR (imdb_id GLOB 'tt[0-9]*' AND substr(imdb_id, 3) NOT GLOB '*[^0-9]*')`),
    check(
      "puzzles_id",
      sql`substr(id, 1, length(pack_id) + 1) = pack_id || '-' AND substr(id, length(pack_id) + 2) GLOB '[1-9]*' AND substr(id, length(pack_id) + 2) NOT GLOB '*[^0-9]*'`,
    ),
    uniqueIndex("puzzles_pack_seq").on(t.pack_id, t.seq),
    uniqueIndex("puzzles_source").on(t.source).where(sql`source IS NOT NULL`),
    uniqueIndex("puzzles_imdb_id").on(t.imdb_id).where(sql`imdb_id IS NOT NULL`),
    index("puzzles_initials").on(t.initials, t.popularity),
    index("puzzles_pack_popularity").on(t.pack_id, t.popularity, t.seq),
    index("puzzles_unused").on(t.pack_id, t.seq).where(sql`daily_date IS NULL AND seq IS NOT NULL`),
  ],
);

export const players = sqliteTable(
  "players",
  {
    id: integer().primaryKey(),
    account_id: text().notNull().unique(),
    friend_code: text().notNull().unique(),
    name: text().notNull(),
    avatar: text().notNull(),
    show_on_leaderboard: integer().notNull().default(1),
    cur_streak: integer().notNull().default(0),
    best_streak: integer().notNull().default(0),
    last_solved_puzzle_id: text().references(() => puzzles.id),
    time_zone: text(),
    created_at: integer().notNull(),
    last_seen_at: integer().notNull(),
    streak_reminders: integer().notNull().default(1),
    streak_reminded_at: integer(),
    last_solved_date: text(),
    last_played_date: text(),
  },
  (t) => [
    check("players_account_id", sql`length(account_id) = 36`),
    check("players_friend_code", sql`length(friend_code) BETWEEN 6 AND 7 AND friend_code NOT GLOB '*[^A-HJ-NP-Z2-9]*'`),
    check("players_show_on_leaderboard", sql`show_on_leaderboard IN (0, 1)`),
    check("players_cur_streak", sql`cur_streak >= 0`),
    check("players_best_streak", sql`best_streak >= 0`),
    check("players_streak_reminders", sql`streak_reminders IN (0, 1)`),
    check("players_last_solved_date", sql.raw(`last_solved_date IS NULL OR last_solved_date GLOB ${DATE_GLOB}`)),
    check("players_last_played_date", sql.raw(`last_played_date IS NULL OR last_played_date GLOB ${DATE_GLOB}`)),
    index("players_streak").on(t.show_on_leaderboard, t.cur_streak),
    index("players_streak_due").on(t.last_solved_puzzle_id, t.time_zone),
    index("players_streak_due_by_date").on(t.last_solved_date, t.time_zone),
    index("players_streak_due_by_last_played").on(t.last_played_date, t.time_zone),
  ],
);

export const devices = sqliteTable(
  "devices",
  {
    token_hash: text().primaryKey(),
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    created_at: integer().notNull(),
  },
  (t) => [index("devices_player_id").on(t.player_id)],
);

export const identities = sqliteTable(
  "identities",
  {
    provider: text().notNull(),
    subject: text().notNull(),
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    created_at: integer().notNull(),
    email: text(),
    name: text(),
    picture_url: text(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.subject] }),
    check("identities_provider", sql`provider IN ('google')`),
    check("identities_email", sql`email IS NULL OR (length(email) BETWEEN 3 AND 254 AND email GLOB '?*@?*')`),
    check("identities_name", sql`name IS NULL OR length(name) BETWEEN 1 AND 200`),
    check("identities_picture_url", sql`picture_url IS NULL OR (length(picture_url) <= 2048 AND picture_url GLOB 'https://*')`),
    index("identities_player_id").on(t.player_id),
  ],
);

export const friends = sqliteTable(
  "friends",
  {
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    friend_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    created_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.player_id, t.friend_id] }), check("friends_not_self", sql`player_id <> friend_id`), index("friends_friend_id").on(t.friend_id)],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    endpoint: text().primaryKey(),
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    p256dh: text().notNull(),
    auth: text().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index("push_subscriptions_player_id").on(t.player_id)],
);

/** The answers an invite can hold; "open" until the invitee answers. */
export const INVITE_STATUSES = ["open", "accepted", "declined"] as const;

export const roomInvites = sqliteTable(
  "room_invites",
  {
    id: text().primaryKey(),
    room_code: text().notNull(),
    inviter_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    invitee_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    status: text({ enum: INVITE_STATUSES }).notNull().default("open"),
    created_at: integer().notNull(),
  },
  (t) => [
    check("room_invites_status", sql`status IN ('open', 'accepted', 'declined')`),
    index("room_invites_invitee_id").on(t.invitee_id, t.created_at),
    index("room_invites_inviter_id").on(t.inviter_id, t.created_at),
    index("room_invites_created_at").on(t.created_at),
  ],
);

export const soloProgress = sqliteTable(
  "solo_progress",
  {
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    pack_id: text()
      .notNull()
      .references(() => packs.id, { onUpdate: "restrict", onDelete: "cascade" }),
    cycle: integer().notNull(),
    cycle_size: integer().notNull(),
    position: integer().notNull(),
    played: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.player_id, t.pack_id] }),
    check("solo_progress_cycle", sql`cycle >= 0`),
    check("solo_progress_cycle_size", sql`cycle_size >= 0`),
    check("solo_progress_position", sql`position >= 0`),
    check("solo_progress_played", sql`played >= 0`),
    index("solo_progress_pack_id").on(t.pack_id),
  ],
);

export const jobCursors = sqliteTable("job_cursors", {
  name: text().primaryKey(),
  value: integer().notNull(),
});

export const dailyResults = sqliteTable(
  "daily_results",
  {
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    puzzle_id: text()
      .notNull()
      .references(() => puzzles.id),
    daily_date: text(),
    started_at: integer().notNull(),
    solved_at: integer(),
    failed_at: integer(),
    guesses: integer().notNull().default(0),
  },
  (t) => [
    check("daily_results_daily_date", sql.raw(`daily_date IS NULL OR daily_date GLOB ${DATE_GLOB}`)),
    check("daily_results_one_outcome", sql`solved_at IS NULL OR failed_at IS NULL`),
    check("daily_results_guesses", sql`guesses BETWEEN 0 AND 5`),
    uniqueIndex("daily_results_player_date").on(t.player_id, t.daily_date),
    // The ranking's expressions (apps/server daily/ranking.ts RANK): a query spelling them the same reads this order.
    index("daily_results_date_ranking").on(t.daily_date, sql`solved_at IS NULL`, t.guesses, sql`COALESCE(solved_at, failed_at) - started_at`),
    index("daily_results_player_puzzle").on(t.player_id, t.puzzle_id),
  ],
);

export const dailyGuesses = sqliteTable(
  "daily_guesses",
  {
    player_id: integer().notNull(),
    daily_date: text().notNull(),
    guess_number: integer().notNull(),
    // NULL only for a game whose text was never kept (migrations/0027).
    guess: text(),
    words_found: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.player_id, t.daily_date, t.guess_number] }),
    foreignKey({ columns: [t.player_id, t.daily_date], foreignColumns: [dailyResults.player_id, dailyResults.daily_date] }).onDelete("cascade"),
    check("daily_guesses_guess_number", sql`guess_number BETWEEN 1 AND 5`),
    check("daily_guesses_guess", sql`guess IS NULL OR length(guess) BETWEEN 1 AND 120`),
    check("daily_guesses_words_found", sql`words_found >= 0`),
  ],
);
