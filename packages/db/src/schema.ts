// The D1 schema as migrations/ (apps/server) leaves it, column for column: the migrations create it, this file types
// the queries. apps/server/test/drizzle-schema.test.ts fails when the two differ. Keys are the column names, so a
// column has one name in SQL and in code. Not here: STRICT, the triggers and the FTS5 table entity_aliases_trigram
// (Drizzle has no words for them); they live in the migrations only.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, sqliteView, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
// deploy, so they stay until a later migration drops them (#156). Streaks are counted from daily_games, never stored.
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
    /** Unused: kept for the previous Worker until #156 drops it. */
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

/** Who wrote an entity or alias row: the import ('wikidata') or the review tool ('manual'). */
export const EntitySource = { WIKIDATA: "wikidata", MANUAL: "manual" } as const;
export type EntitySource = (typeof EntitySource)[keyof typeof EntitySource];
export const ENTITY_SOURCES = [EntitySource.WIKIDATA, EntitySource.MANUAL] as const;
/** A CHECK that `column` holds one of `values`. */
const isOneOf = (column: string, values: readonly string[]) => sql.raw(`${column} IN (${values.map((value) => `'${value}'`).join(", ")})`);
const SOURCE_CHECK = isOneOf("source", ENTITY_SOURCES);

/** Our own broad groups of entities ("person", "film"), inspired by Wikidata's classes but not them. */
export const entityClasses = sqliteTable(
  "entity_classes",
  {
    id: integer().primaryKey(),
    name: text().notNull().unique(),
  },
  () => [check("entity_classes_name", sql`trim(name) <> ''`)],
);

export const entities = sqliteTable(
  "entities",
  {
    id: integer().primaryKey(),
    source: text({ enum: ENTITY_SOURCES }).notNull(),
    /** Its Wikidata item's number (Q42 is 42); set exactly when source is 'wikidata'. */
    wikidata_id: integer().unique(),
    label: text().notNull(),
    description: text(),
    class_id: integer()
      .notNull()
      .references(() => entityClasses.id, { onDelete: "restrict" }),
    /** English Wikipedia views in the 12 months before the import; set exactly when source is 'wikidata'. */
    wikipedia_views: integer(),
    /** When it was taken out (ms); null while live. */
    deleted_at: integer(),
  },
  () => [
    check("entities_source", SOURCE_CHECK),
    check("entities_wikidata_id", sql`wikidata_id > 0`),
    check("entities_label", sql`trim(label) <> ''`),
    check("entities_description", sql`description IS NULL OR trim(description) <> ''`),
    check("entities_wikipedia_views", sql`wikipedia_views >= 0`),
    check("entities_wikidata_id_iff_wikidata", sql`(source = 'wikidata') = (wikidata_id IS NOT NULL)`),
    check("entities_wikipedia_views_iff_wikidata", sql`(source = 'wikidata') = (wikipedia_views IS NOT NULL)`),
  ],
);

export const initials = sqliteTable(
  "initials",
  {
    id: integer().primaryKey(),
    initials: text().notNull().unique(),
    /** Empty and unused: a date's Daily is a row of dailies. Left by 0030 until #156 drops it; nothing reads or writes it. */
    daily_date: text().unique(),
  },
  () => [
    check("initials_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("initials_daily_date", sql.raw(`daily_date IS NULL OR daily_date GLOB ${DATE_GLOB}`)),
  ],
);

/** WITHOUT ROWID in its migration (0031), which Drizzle can't declare. Initials may be the Daily of several dates. */
export const dailies = sqliteTable(
  "dailies",
  {
    daily_date: text().notNull().primaryKey(),
    initials_id: integer()
      .notNull()
      .references(() => initials.id, { onDelete: "restrict" }),
  },
  (t) => [check("dailies_daily_date", sql.raw(`daily_date GLOB ${DATE_GLOB}`)), index("dailies_initials_id").on(t.initials_id, t.daily_date)],
);

/** Migration 0030 also keeps entity_aliases_trigram (FTS5, trigram) in step with this table by triggers. */
export const entityAliases = sqliteTable(
  "entity_aliases",
  {
    id: integer().primaryKey(),
    entity_id: integer()
      .notNull()
      .references(() => entities.id, { onDelete: "restrict" }),
    /** As written ("Saint Augustine"). */
    alias: text().notNull(),
    initials_id: integer()
      .notNull()
      .references(() => initials.id, { onDelete: "restrict" }),
    match_key: text().notNull(),
    source: text({ enum: ENTITY_SOURCES }).notNull(),
    /** When it was removed (ms); null while live. */
    deleted_at: integer(),
  },
  (t) => [
    check("entity_aliases_alias", sql`trim(alias) <> ''`),
    check("entity_aliases_match_key", sql`length(match_key) >= 1 AND match_key NOT GLOB '*[^a-z]*'`),
    check("entity_aliases_source", SOURCE_CHECK),
    uniqueIndex("entity_aliases_id_entity_id").on(t.id, t.entity_id),
    uniqueIndex("entity_aliases_entity_spelling").on(t.entity_id, t.initials_id, t.match_key),
    index("entity_aliases_live_match").on(t.initials_id, t.match_key).where(sql`deleted_at IS NULL`),
  ],
);

/** The entities that count: not removed (migration 0031's view, the one definition of a live entity). */
export const liveEntities = sqliteView("live_entities", {
  id: integer().notNull(),
  source: text({ enum: ENTITY_SOURCES }).notNull(),
  wikidata_id: integer(),
  label: text().notNull(),
  description: text(),
  class_id: integer().notNull(),
  wikipedia_views: integer(),
}).existing();

/**
 * The aliases that count: neither the alias nor its entity removed (migration 0031's view, built on live_entities).
 * Every game read goes through it.
 */
export const liveEntityAliases = sqliteView("live_entity_aliases", {
  id: integer().notNull(),
  entity_id: integer().notNull(),
  alias: text().notNull(),
  initials_id: integer().notNull(),
  match_key: text().notNull(),
  source: text({ enum: ENTITY_SOURCES }).notNull(),
}).existing();

/** The owner's settings (migration 0031), one row each: the Worker declares each one's type and limits. */
export const settings = sqliteTable(
  "settings",
  {
    name: text().primaryKey(),
    /** JSON. */
    value: text().notNull(),
  },
  () => [check("settings_name", sql`trim(name) <> ''`), check("settings_value", sql`json_valid(value)`)],
);

/** What a player reports of an entry from a reveal. */
export const ENTRY_REVIEW_REASONS = ["should_count", "should_not_count"] as const;
export type EntryReviewReason = (typeof ENTRY_REVIEW_REASONS)[number];

/** What the owner decided of a report; null while undecided. */
export const ENTRY_REVIEW_DECISIONS = ["accepted", "rejected"] as const;
export type EntryReviewDecision = (typeof ENTRY_REVIEW_DECISIONS)[number];

/** The report's key (migration 0031's unique index): an upsert's conflict target names exactly this. */
export const ENTRY_REVIEW_REPORT_KEY = sql`(initials, entry, reason, ifnull(entity_id, 0))`;

export const entryReviews = sqliteTable(
  "entry_reviews",
  {
    id: integer().primaryKey(),
    initials: text().notNull(),
    entry: text().notNull(),
    reason: text({ enum: ENTRY_REVIEW_REASONS }).notNull(),
    /** The entity a should_not_count was credited as; null for a should_count. */
    entity_id: integer().references(() => entities.id, { onDelete: "restrict" }),
    occurrences: integer().notNull(),
    decision: text({ enum: ENTRY_REVIEW_DECISIONS }),
    reviewed_at: integer(),
  },
  (t) => [
    check("entry_reviews_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("entry_reviews_entry", sql`length(entry) BETWEEN 1 AND 80`),
    check("entry_reviews_reason", isOneOf("reason", ENTRY_REVIEW_REASONS)),
    check("entry_reviews_occurrences", sql`occurrences >= 1`),
    check("entry_reviews_decision", isOneOf("decision", ENTRY_REVIEW_DECISIONS)),
    check("entry_reviews_entity_iff_should_not_count", sql`(reason = 'should_not_count') = (entity_id IS NOT NULL)`),
    check("entry_reviews_reviewed_iff_decided", sql`(decision IS NULL) = (reviewed_at IS NULL)`),
    uniqueIndex("entry_reviews_report").on(t.initials, t.entry, t.reason, sql`ifnull(entity_id, 0)`),
    index("entry_reviews_undecided").on(sql`occurrences DESC`).where(sql`decision IS NULL`),
  ],
);

/** WITHOUT ROWID in its migration (0031), which Drizzle can't declare. A game counts towards a streak once it starts. */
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
  },
  (t) => [primaryKey({ columns: [t.player_id, t.daily_date] }), index("daily_games_daily_date").on(t.daily_date, t.player_id)],
);

/** WITHOUT ROWID in its migration (0031), which Drizzle can't declare. A game's score is its count of rows. */
export const dailyAnswers = sqliteTable(
  "daily_answers",
  {
    player_id: integer().notNull(),
    daily_date: text().notNull(),
    entity_id: integer()
      .notNull()
      .references(() => entities.id, { onDelete: "restrict" }),
    alias_id: integer().notNull(),
    /** As the player typed it. */
    entry: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.player_id, t.daily_date, t.entity_id] }),
    check("daily_answers_entry", sql`length(entry) BETWEEN 1 AND 80`),
    foreignKey({ columns: [t.player_id, t.daily_date], foreignColumns: [dailyGames.player_id, dailyGames.daily_date] }).onDelete("cascade"),
    foreignKey({ columns: [t.alias_id, t.entity_id], foreignColumns: [entityAliases.id, entityAliases.entity_id] }).onDelete("restrict"),
  ],
);
