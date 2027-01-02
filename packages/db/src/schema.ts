// The D1 schema as migrations/ (apps/server) leaves it, column for column: the migrations create it, this file types
// the queries. apps/server/test/drizzle-schema.test.ts fails when the two differ. Keys are the column names, so a
// column has one name in SQL and in code. Not here: STRICT, the triggers and the FTS5 table entity_aliases_trigram
// (Drizzle has no words for them); they live in the migrations only.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, sqliteView, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const DATE_GLOB = "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";
export const players = sqliteTable(
  "players",
  {
    id: integer().primaryKey(),
    account_id: text().notNull().unique(),
    friend_code: text().notNull().unique(),
    name: text().notNull(),
    time_zone: text(),
    created_at: integer().notNull(),
    last_seen_at: integer().notNull(),
  },
  () => [
    check("players_account_id", sql`length(account_id) = 36`),
    check("players_friend_code", sql`length(friend_code) BETWEEN 6 AND 7 AND friend_code NOT GLOB '*[^A-HJ-NP-Z2-9]*'`),
  ],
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
    /**
     * How many live entities of at least well_known_min_views views have a live alias under it: kept by
     * recountWellKnownSql (well-known-count.ts) whenever aliases, entities' views or the setting change.
     */
    well_known_count: integer().notNull().default(0),
  },
  (t) => [
    check("initials_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("initials_daily_date", sql.raw(`daily_date IS NULL OR daily_date GLOB ${DATE_GLOB}`)),
    check("initials_well_known_count", sql`well_known_count >= 0`),
    index("initials_well_known_count").on(t.well_known_count, t.initials),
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
    /** How many games found its entity by it: once per player per game, in every mode. */
    play_count: integer().notNull().default(0),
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
  play_count: integer().notNull(),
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

/** The longest note a decision keeps on why (the entry_reviews_decision_note check). */
export const ENTRY_REVIEW_NOTE_MAX = 500;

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
    /** Why the owner decided as they did; set only on a decision. */
    decision_note: text(),
  },
  (t) => [
    check("entry_reviews_initials", sql`length(initials) >= 1 AND initials NOT GLOB '*[^A-Z]*'`),
    check("entry_reviews_entry", sql`length(entry) BETWEEN 1 AND 80`),
    check("entry_reviews_reason", isOneOf("reason", ENTRY_REVIEW_REASONS)),
    check("entry_reviews_occurrences", sql`occurrences >= 1`),
    check("entry_reviews_decision", isOneOf("decision", ENTRY_REVIEW_DECISIONS)),
    check("entry_reviews_entity_iff_should_not_count", sql`(reason = 'should_not_count') = (entity_id IS NOT NULL)`),
    check("entry_reviews_reviewed_iff_decided", sql`(decision IS NULL) = (reviewed_at IS NULL)`),
    check(
      "entry_reviews_decision_note",
      sql.raw(`decision_note IS NULL OR (decision IS NOT NULL AND length(decision_note) BETWEEN 1 AND ${ENTRY_REVIEW_NOTE_MAX})`),
    ),
    uniqueIndex("entry_reviews_report").on(t.initials, t.entry, t.reason, sql`ifnull(entity_id, 0)`),
    index("entry_reviews_undecided").on(sql`occurrences DESC`).where(sql`decision IS NULL`),
  ],
);

/** The fewest and most seconds a Daily game may last (daily_games.seconds, and the settings it is read from). */
export const DAILY_SECONDS = { min: 30, max: 600 } as const;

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
    /** How long the game lasts: its day's difficulty's length when it started. */
    seconds: integer().notNull().default(90),
  },
  (t) => [primaryKey({ columns: [t.player_id, t.daily_date] }), index("daily_games_daily_date").on(t.daily_date, t.player_id), check("daily_games_seconds", sql.raw(`seconds BETWEEN ${DAILY_SECONDS.min} AND ${DAILY_SECONDS.max}`))],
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
    index("daily_answers_daily_date").on(t.daily_date, t.entity_id, t.alias_id),
    foreignKey({ columns: [t.player_id, t.daily_date], foreignColumns: [dailyGames.player_id, dailyGames.daily_date] }).onDelete("cascade"),
    foreignKey({ columns: [t.alias_id, t.entity_id], foreignColumns: [entityAliases.id, entityAliases.entity_id] }).onDelete("restrict"),
  ],
);
