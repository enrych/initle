// The D1 schema as migrations/ (apps/server) leaves it, column for column: the migrations create it, this file types
// the queries. apps/server/test/drizzle-schema.test.ts fails when the two differ. Keys are the column names, so a
// column has one name in SQL and in code. Not here: STRICT and the triggers (Drizzle has no words for them); they
// live in the migrations only.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const DATE_GLOB = "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";
/** What the previous Worker shows as the emoji of a player this release creates, during its deploy. */
const PREVIOUS_WORKER_AVATAR = "🦊";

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

// Columns marked unused are no longer read or written: the Worker before this release still uses them during its
// deploy, so they stay until a later migration drops them (#156).
export const players = sqliteTable(
  "players",
  {
    id: integer().primaryKey(),
    account_id: text().notNull().unique(),
    friend_code: text().notNull().unique(),
    name: text().notNull(),
    /** Unused: kept for the previous Worker until #156 drops it. Inserts name every column, and it has no default. */
    avatar: text()
      .notNull()
      .$defaultFn(() => PREVIOUS_WORKER_AVATAR),
    /** Unused: kept for the previous Worker until #156 drops it. */
    show_on_leaderboard: integer().notNull().default(1),
    /** Unused: kept for the previous Worker until #156 drops it. */
    cur_streak: integer().notNull().default(0),
    best_streak: integer().notNull().default(0),
    /** Unused: kept for the previous Worker until #156 drops it. */
    last_solved_puzzle_id: text().references(() => puzzles.id),
    time_zone: text(),
    created_at: integer().notNull(),
    last_seen_at: integer().notNull(),
    /** Unused: kept for the previous Worker until #156 drops it. */
    streak_reminders: integer().notNull().default(1),
    /** Unused: kept for the previous Worker until #156 drops it. */
    streak_reminded_at: integer(),
    /** Unused: kept for the previous Worker until #156 drops it. */
    last_solved_date: text(),
    /** Unused: kept for the previous Worker until #156 drops it. */
    last_played_date: text(),
    /** Unused: kept for the previous Worker until #156 drops it. */
    show_photo: integer().notNull().default(1),
    /** Unused: kept for the previous Worker until #156 drops it. */
    pending_time_zone: text(),
    /** Unused: kept for the previous Worker until #156 drops it. */
    pending_time_zone_asked_on: text(),
    current_streak: integer().notNull().default(0),
    /** The date of the last Daily played: the streak lives while it is yesterday or later. */
    last_daily_date: text(),
  },
  (t) => [
    check("players_account_id", sql`length(account_id) = 36`),
    check("players_friend_code", sql`length(friend_code) BETWEEN 6 AND 7 AND friend_code NOT GLOB '*[^A-HJ-NP-Z2-9]*'`),
    check("players_best_streak", sql`best_streak >= 0`),
    check("players_current_streak", sql`current_streak >= 0`),
    check("players_last_daily_date", sql.raw(`last_daily_date IS NULL OR last_daily_date GLOB ${DATE_GLOB}`)),
    check("players_show_on_leaderboard", sql`show_on_leaderboard IN (0, 1)`),
    check("players_cur_streak", sql`cur_streak >= 0`),
    check("players_streak_reminders", sql`streak_reminders IN (0, 1)`),
    check("players_last_solved_date", sql.raw(`last_solved_date IS NULL OR last_solved_date GLOB ${DATE_GLOB}`)),
    check("players_last_played_date", sql.raw(`last_played_date IS NULL OR last_played_date GLOB ${DATE_GLOB}`)),
    check("players_show_photo", sql`show_photo IN (0, 1)`),
    check("players_pending_time_zone_asked_on", sql.raw(`pending_time_zone_asked_on IS NULL OR pending_time_zone_asked_on GLOB ${DATE_GLOB}`)),
    index("players_current_streak").on(t.current_streak, t.last_daily_date),
    index("players_last_daily_zone").on(t.last_daily_date, t.time_zone),
    // Unused: the previous Worker's.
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

/** The sign-in providers a saved sign-in may be from (the identities_provider check). */
export const SIGN_IN_PROVIDERS = ["google"] as const;

export const identities = sqliteTable(
  "identities",
  {
    provider: text({ enum: SIGN_IN_PROVIDERS }).notNull(),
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

/** Neither read nor written: a player's invites live in their inbox (apps/server/src/rooms/invite-inbox.ts) until the table is dropped. */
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
    attempts: text().notNull().default("[]"),
    started_at: integer().notNull(),
    solved_at: integer(),
    failed_at: integer(),
  },
  (t) => [
    check("daily_results_daily_date", sql.raw(`daily_date IS NULL OR daily_date GLOB ${DATE_GLOB}`)),
    check("daily_results_attempts", sql`json_valid(attempts) AND json_type(attempts) = 'array' AND json_array_length(attempts) <= 5`),
    check("daily_results_one_outcome", sql`solved_at IS NULL OR failed_at IS NULL`),
    uniqueIndex("daily_results_player_date").on(t.player_id, t.daily_date),
    // The ranking's expressions (apps/server daily/ranking.ts RANK): a query spelling them the same reads this order.
    index("daily_results_date_rank").on(
      t.daily_date,
      sql`solved_at IS NULL`,
      sql`json_array_length(attempts)`,
      sql`COALESCE(solved_at, failed_at) - started_at`,
    ),
    index("daily_results_rank").on(t.puzzle_id, sql`solved_at IS NULL`, sql`json_array_length(attempts)`, sql`COALESCE(solved_at, failed_at) - started_at`),
    index("daily_results_player_puzzle").on(t.player_id, t.puzzle_id),
  ],
);

/** What a piece of feedback is about (@initle/core FeedbackKind). */
export const FEEDBACK_KINDS = ["bug", "idea", "other"] as const;

/** Nothing reads or writes it since feedback is only emailed: it stays until one release after the switch, as the tables of the game before 2.0 do. */
export const feedback = sqliteTable(
  "feedback",
  {
    id: integer().primaryKey(),
    player_id: integer().references(() => players.id, { onDelete: "set null" }),
    kind: text({ enum: FEEDBACK_KINDS }).notNull(),
    message: text().notNull(),
    contact: text(),
    page: text().notNull(),
    app_version: text().notNull(),
    os: text().notNull(),
    browser: text().notNull(),
    room_code: text(),
    daily_date: text(),
    created_at: integer().notNull(),
  },
  (t) => [
    check("feedback_kind", sql`kind IN ('bug', 'idea', 'other')`),
    check("feedback_message", sql`length(message) BETWEEN 1 AND 1000`),
    check("feedback_contact", sql`contact IS NULL OR length(contact) BETWEEN 1 AND 200`),
    check("feedback_page", sql`length(page) BETWEEN 1 AND 200 AND page GLOB '/*'`),
    check("feedback_app_version", sql`length(app_version) BETWEEN 1 AND 40`),
    check("feedback_os", sql`length(os) BETWEEN 1 AND 32`),
    check("feedback_browser", sql`length(browser) BETWEEN 1 AND 32`),
    check("feedback_room_code", sql`room_code IS NULL OR length(room_code) BETWEEN 4 AND 5`),
    check("feedback_daily_date", sql.raw(`daily_date IS NULL OR daily_date GLOB ${DATE_GLOB}`)),
    index("feedback_player_id").on(t.player_id),
  ],
);

/** What kind of thing a name is ("film"), seeded by migration 0037 with @initle/core's NAME_KINDS ids. */
export const kinds = sqliteTable(
  "kinds",
  {
    id: integer().primaryKey(),
    name: text().notNull().unique(),
  },
  () => [check("kinds_name", sql`trim(name) <> ''`)],
);

export const names = sqliteTable(
  "names",
  {
    id: integer().primaryKey(),
    wikidata_id: integer().notNull().unique(),
    name: text().notNull(),
    fame: integer().notNull(),
    /** Wikipedia's short description (0037), shown in a name's details; null when the import found none. */
    description: text(),
    kind_id: integer().references(() => kinds.id, { onDelete: "restrict" }),
    /** The year it is of (born, released, founded), negative before the common era. */
    year: integer(),
    /** ISO 3166-1 alpha-2. */
    country: text(),
  },
  () => [
    check("names_wikidata_id", sql`wikidata_id > 0`),
    check("names_name", sql`trim(name) <> ''`),
    check("names_fame", sql`fame >= 0`),
    check("names_description", sql`description IS NULL OR trim(description) <> ''`),
    check("names_country", sql`country IS NULL OR (length(country) = 2 AND country NOT GLOB '*[^A-Z]*')`),
  ],
);

export const nameSpellings = sqliteTable(
  "name_spellings",
  {
    id: integer().primaryKey(),
    initials: text().notNull(),
    match_key: text().notNull(),
    name_id: integer()
      .notNull()
      .references(() => names.id, { onDelete: "cascade" }),
    sound_key: text().notNull(),
    fame: integer().notNull().default(0),
    /** The spelling as written (0037): the name's own name or an alternate one. Null on rows written before it. */
    spelling: text(),
  },
  (t) => [
    uniqueIndex("name_spellings_spelling").on(t.initials, t.match_key, t.name_id),
    check("name_spellings_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("name_spellings_match_key", sql`length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'`),
    check("name_spellings_fame", sql`fame >= 0`),
    check("name_spellings_spelling", sql`spelling IS NULL OR trim(spelling) <> ''`),
    index("name_spellings_sound").on(t.initials, t.sound_key, sql`fame DESC`, t.match_key),
    index("name_spellings_name_id").on(t.name_id),
    index("name_spellings_fame").on(t.initials, sql`fame DESC`, t.name_id),
  ],
);

export const nameSettings = sqliteTable(
  "name_settings",
  {
    id: integer().primaryKey(),
    well_known_fame: integer().notNull(),
    min_well_known: integer().notNull().default(15),
    playable_rebuilt_at: integer(),
  },
  () => [
    check("name_settings_id", sql`id = 1`),
    check("name_settings_well_known_fame", sql`well_known_fame >= 0`),
    check("name_settings_min_well_known", sql`min_well_known >= 1`),
  ],
);

/** What the owner ruled of a spelling: it counts though the index lacks it, or doesn't though the index has it. */
export const NAME_RULING = { ALLOW: "allow", DENY: "deny" } as const;
export const NAME_RULINGS = [NAME_RULING.ALLOW, NAME_RULING.DENY] as const;

export const nameRulings = sqliteTable(
  "name_rulings",
  {
    initials: text().notNull(),
    match_key: text().notNull(),
    ruling: text({ enum: NAME_RULINGS }).notNull(),
    name_id: integer().references(() => names.id, { onDelete: "restrict" }),
  },
  (t) => [
    primaryKey({ columns: [t.initials, t.match_key] }),
    check("name_rulings_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("name_rulings_match_key", sql`length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'`),
    check("name_rulings_ruling", sql`ruling IN ('allow', 'deny')`),
    check("name_rulings_allow_names", sql`(ruling = 'allow') = (name_id IS NOT NULL)`),
    index("name_rulings_name_id").on(t.name_id).where(sql`name_id IS NOT NULL`),
  ],
);

/** Why an entry is in the review queue: what its check made of it, or what a player reported in the reveal. */
export const ENTRY_REVIEW_KINDS = ["corrected", "not_counted", "should_count", "should_not_count"] as const;

/**
 * An entry typed once, as its check queued it: what the hourly job prunes when it is old. A report is never one.
 * Written out, not bound: the index below is used only by a query that says exactly this.
 */
export const ONE_OFF_ENTRY_REVIEW = sql`count = 1 AND kind IN ('corrected', 'not_counted')`;

/** WITHOUT ROWID in its migration (0031), which Drizzle can't declare: the key is the table, so no key index is written too. */
export const entryReviews = sqliteTable(
  "entry_reviews",
  {
    kind: text({ enum: ENTRY_REVIEW_KINDS }).notNull(),
    initials: text().notNull(),
    text: text().notNull(),
    corrected_name_id: integer().references(() => names.id, { onDelete: "cascade" }),
    count: integer().notNull(),
    first_at: integer().notNull(),
    last_at: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.initials, t.text] }),
    check("entry_reviews_kind", sql`kind IN ('corrected', 'not_counted', 'should_count', 'should_not_count')`),
    check("entry_reviews_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("entry_reviews_text", sql`length(text) BETWEEN 1 AND 80`),
    check("entry_reviews_count", sql`count >= 1`),
    check("entry_reviews_corrected_names", sql`(kind = 'corrected') = (corrected_name_id IS NOT NULL)`),
    index("entry_reviews_corrected_name_id").on(t.corrected_name_id).where(sql`corrected_name_id IS NOT NULL`),
    index("entry_reviews_one_offs").on(t.last_at).where(ONE_OFF_ENTRY_REVIEW),
  ],
);

export const playableInitials = sqliteTable(
  "playable_initials",
  {
    initials: text().primaryKey(),
    well_known: integer().notNull(),
    total: integer().notNull(),
    draw_number: integer().notNull().unique(),
  },
  () => [
    check("playable_initials_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("playable_initials_well_known", sql`well_known >= 1`),
    check("playable_initials_total", sql`total >= well_known`),
    check("playable_initials_draw_number", sql`draw_number >= 1`),
  ],
);

export const dailies = sqliteTable(
  "dailies",
  {
    daily_date: text().primaryKey(),
    initials: text().notNull(),
  },
  (t) => [
    check("dailies_daily_date", sql.raw(`daily_date GLOB ${DATE_GLOB} AND date(daily_date) = daily_date`)),
    check("dailies_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    index("dailies_initials").on(t.initials, t.daily_date),
  ],
);

/** WITHOUT ROWID in its migration (0034), which Drizzle can't declare. names_found is null until the game ends. */
export const dailyGames = sqliteTable(
  "daily_games",
  {
    player_id: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    daily_date: text()
      .notNull()
      .references(() => dailies.daily_date, { onDelete: "restrict" }),
    started_at: integer().notNull(),
    ended_at: integer(),
    names_found: integer(),
  },
  (t) => [
    primaryKey({ columns: [t.player_id, t.daily_date] }),
    check("daily_games_names_found", sql`names_found >= 0`),
    check("daily_games_ended", sql`(ended_at IS NULL) = (names_found IS NULL)`),
    index("daily_games_board").on(t.daily_date, sql`names_found DESC`, t.started_at).where(sql`names_found IS NOT NULL`),
    index("daily_games_unfinished").on(t.started_at).where(sql`ended_at IS NULL`),
  ],
);

/** WITHOUT ROWID in its migration (0034), which Drizzle can't declare. */
export const dailyFinds = sqliteTable(
  "daily_finds",
  {
    player_id: integer().notNull(),
    daily_date: text().notNull(),
    name_id: integer()
      .notNull()
      .references(() => names.id, { onDelete: "restrict" }),
    found_at: integer().notNull(),
    /** As the player typed it (0036); null only on finds made before that column, on development databases. */
    text: text(),
  },
  (t) => [
    primaryKey({ columns: [t.player_id, t.daily_date, t.name_id] }),
    check("daily_finds_text", sql`text IS NULL OR length(text) >= 1`),
    foreignKey({ columns: [t.player_id, t.daily_date], foreignColumns: [dailyGames.player_id, dailyGames.daily_date] }).onDelete("cascade"),
  ],
);
