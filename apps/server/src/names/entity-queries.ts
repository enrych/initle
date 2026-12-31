// Every game read of the names data (entities, entity_aliases, initials) and of each date's Daily (dailies). Aliases
// are read only through live_entity_aliases, the one definition of an alias that counts. test/names-scale.test.ts
// checks the plans.
import type { NamedEntity, TypoCandidate } from "@initle/core";
import { QueryBuilder, type SQL, and, dailies, desc, entities, entityClasses, eq, gte, initials, liveEntities, liveEntityAliases, ne, notExists, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { type PlayableSettings, settingValueSql } from "./game-settings";

/** An entity as an entry names it: the alias it matched. */
const NAMED_COLUMNS = { aliasId: liveEntityAliases.id, entityId: liveEntityAliases.entity_id, alias: liveEntityAliases.alias };

/** An entity's class, by name, for a read that joins entity_classes. Aliased, as entities has a `label` and classes a `name`. */
export const ENTITY_CLASS_COLUMN = sql<string>`${entityClasses.name}`.as("entity_class");

/** The id of these initials, as a subquery: the initials table is keyed by text in no game read's input but this. */
const initialsIdOf = (text: string) => sql`(SELECT ${initials.id} FROM ${initials} WHERE ${initials.initials} = ${text})`;

const jsonList = (values: readonly number[]) => sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;

export const ENTITY_QUERIES = {
  /** The best-known entity an alias of this match key names under these initials, with its class: a list of 0 or 1. */
  entityNamed: (orm: Database, initialsText: string, matchKey: string) =>
    orm
      .select({ ...NAMED_COLUMNS, entityClass: ENTITY_CLASS_COLUMN })
      .from(liveEntityAliases)
      .innerJoin(initials, eq(initials.id, liveEntityAliases.initials_id))
      .innerJoin(entities, eq(entities.id, liveEntityAliases.entity_id))
      .innerJoin(entityClasses, eq(entityClasses.id, entities.class_id))
      .where(and(eq(initials.initials, initialsText), eq(liveEntityAliases.match_key, matchKey)))
      .orderBy(desc(entities.wikipedia_views), entities.id)
      .limit(1),
  /**
   * Every spelling of a live alias of a well-known entity (well_known_min_views) under these initials, as what a typo
   * there may have been meant as: each match key once, with the label and views of its best-known entity (the one an
   * entry spelt so is credited to, as entityNamed).
   */
  typoCandidates: (orm: Database, initialsText: string) => orm.all<LabelledTypoCandidate>(typoCandidatesSql(initialsIdOf(initialsText))),
  /**
   * Entities with an alias under these initials that a game missed, as candidates for a reveal: the `bestKnown` most
   * viewed, and the first `sampled` of those of at least well_known_min_views views in an order `sampleSeed` decides
   * (an entity may be both). None added by hand (no views), none of `foundEntityIds`, and none an entry of those would
   * also have named (another entity spelt like one of them there). Each with its label, class, fame and draw, once per
   * alias it has under the initials: most viewed first, each entity's aliases in the order they were added.
   */
  missedEntities: (orm: Database, initialsText: string, foundEntityIds: readonly number[], pick: MissedPick) =>
    orm.all<MissedAlias>(missedEntitiesSql(initialsIdOf(initialsText), jsonList(foundEntityIds), pick)),
  /** The highest initials id: initials are numbered from 1, so a draw picks numbers up to it. */
  highestInitialsId: (orm: Database) => orm.select({ id: sql<number | null>`MAX(${initials.id})` }).from(initials),
  /**
   * Of the initials in `order`, in that order, the first `limit` that are playable by `settings` and never a Daily.
   * The order is the draw: json_each is read first (CROSS JOIN), so the reads stop at the limit.
   */
  playableNeverDaily: (orm: Database, order: DrawOrder, settings: PlayableSettings, limit: number) => findPlayableAmong(orm, order, settings, limit, notExists(dailiesOfInitials())),
  /** As playableNeverDaily, but also the initials of Dailies before `dailiesFrom`: Dailies already played. */
  playableNotDailyFrom: (orm: Database, order: DrawOrder, settings: PlayableSettings, limit: number, dailiesFrom: string) =>
    findPlayableAmong(orm, order, settings, limit, notExists(dailiesOfInitials(gte(dailies.daily_date, dailiesFrom)))),
  /** As playableNeverDaily, whether a Daily before or not. */
  playable: (orm: Database, order: DrawOrder, settings: PlayableSettings, limit: number) => findPlayableAmong(orm, order, settings, limit),
  /** The Daily's initials of `date`: a list of 0 or 1. */
  dailyInitialsOf: (orm: Database, date: string) =>
    orm.select({ initials: initials.initials }).from(dailies).innerJoin(initials, eq(initials.id, dailies.initials_id)).where(eq(dailies.daily_date, date)),
  /** Make `initialsId` the Daily of `date`, unless `date` has one: the first draw of a date wins. */
  addDaily: (orm: Database, initialsId: number, date: string) => orm.insert(dailies).values({ daily_date: date, initials_id: initialsId }).onConflictDoNothing(),
  /** What the entity is: a list of 0 or 1. */
  entityAbout: (orm: Database, entityId: number) =>
    orm
      .select({ label: liveEntities.label, entityClass: ENTITY_CLASS_COLUMN, description: liveEntities.description, wikidataId: liveEntities.wikidata_id })
      .from(liveEntities)
      .innerJoin(entityClasses, eq(entityClasses.id, liveEntities.class_id))
      .where(eq(liveEntities.id, entityId)),
  /** The entity's other live aliases, each once, in the order they were added, at most `max`; each with how many it has. */
  otherAliasesOf: (orm: Database, entityId: number, max: number) =>
    orm
      .select({ alias: liveEntityAliases.alias, total: sql<number>`COUNT(*) OVER ()` })
      .from(liveEntityAliases)
      .innerJoin(entities, eq(entities.id, liveEntityAliases.entity_id))
      .where(and(eq(liveEntityAliases.entity_id, entityId), ne(liveEntityAliases.alias, entities.label)))
      .groupBy(liveEntityAliases.alias)
      .orderBy(sql`MIN(${liveEntityAliases.id})`)
      .limit(max),
};

/**
 * A missed entity with one of its aliases under the initials. `fame`: its place by views among the missed, from 1.
 * `draw`: its place in the game's draw of the well-known ones, from 1; null when it isn't well known.
 */
export type MissedAlias = NamedEntity & { label: string; fame: number; draw: number | null };

/** How many missed candidates to read of each kind, and the seed of the draw's order: any whole number from 0. */
export type MissedPick = { bestKnown: number; sampled: number; sampleSeed: number };

/** A spelling a typo may have been meant as, with the label of the entity it would be offered as. */
export type LabelledTypoCandidate = TypoCandidate & { label: string };

/** The initials a draw reads, in its order: a JSON list of ids or of texts, and the initials column the list holds. */
export type DrawOrder = { list: string; column: typeof initials.id | typeof initials.initials };

/** Initials by id, in this order: each read by its key. */
export const initialsByIds = (ids: readonly number[]): DrawOrder => ({ list: JSON.stringify(ids), column: initials.id });

/** Initials by text, in this order: each read off the unique index on its text, and none read for a text that isn't one. */
export const initialsByTexts = (texts: readonly string[]): DrawOrder => ({ list: JSON.stringify(texts), column: initials.initials });

/** The Dailies of the initials a draw is reading, those matching `andAlso` if given. */
const dailiesOfInitials = (andAlso?: SQL) =>
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(dailies)
    .where(and(eq(dailies.initials_id, initials.id), andAlso));

/**
 * Playable initials have at least playable_min_well_known entities with a live alias under them and
 * well_known_min_views or more. The count stops at that many, so initials with many aliases cost no more than that.
 */
function findPlayableAmong(orm: Database, order: DrawOrder, settings: PlayableSettings, limit: number, mayBeDrawn?: SQL) {
  const wellKnownUnder = sql`(SELECT COUNT(*) FROM (SELECT DISTINCT a.entity_id FROM live_entity_aliases a JOIN ${entities} e ON e.id = a.entity_id
      WHERE a.initials_id = ${initials.id} AND e.wikipedia_views >= ${settings.well_known_min_views} LIMIT ${settings.playable_min_well_known}))`;
  return orm
    .select({ id: initials.id, initials: initials.initials })
    .from(sql`json_each(${order.list}) drawn`)
    .crossJoin(initials)
    .where(and(sql`${order.column} = drawn.value`, mayBeDrawn, gte(wellKnownUnder, settings.playable_min_well_known)))
    .limit(limit);
}

/**
 * The initials' live aliases of well-known entities, read off entity_aliases_live_match with each one's entity, best
 * known first per match key. Every alias under the initials is still read, as no index orders entities by views; the
 * bound keeps what an isolate holds and ranks small (S: 2,727 well-known spellings of 75,273 in production).
 */
function typoCandidatesSql(initialsId: SQL): SQL {
  return sql`SELECT matchKey, label, wikipediaViews FROM (
      SELECT a.match_key AS matchKey, e.label, e.wikipedia_views AS wikipediaViews,
        ROW_NUMBER() OVER (PARTITION BY a.match_key ORDER BY e.wikipedia_views DESC, e.id) AS place
      FROM ${sql.raw("live_entity_aliases")} a JOIN ${entities} e ON e.id = a.entity_id
      WHERE a.initials_id = ${initialsId} AND e.wikipedia_views >= ${settingValueSql("well_known_min_views")}
    ) WHERE place = 1`;
}

/**
 * The initials' live aliases, read off entity_aliases_live_match, and their entities ranked by views: every alias under
 * the initials is read once, as no index orders entities by views (#278 holds a round's answer set in memory
 * instead).
 */
function missedEntitiesSql(initialsId: SQL, found: SQL, pick: MissedPick): SQL {
  const live = sql.raw("live_entity_aliases");
  const namedLikeFound = sql`(SELECT entity_id FROM ${live} WHERE initials_id = ${initialsId} AND match_key IN (SELECT match_key FROM ${live} WHERE initials_id = ${initialsId} AND entity_id IN ${found}))`;
  const isMissed = sql`e.id NOT IN ${found} AND e.id NOT IN ${namedLikeFound}`;
  const isBestKnown = sql`fame <= ${pick.bestKnown}`;
  const isWellKnown = sql`wikipedia_views >= ${settingValueSql("well_known_min_views")}`;
  return sql`WITH missed AS (
      SELECT e.id, e.label, e.class_id, e.wikipedia_views, ROW_NUMBER() OVER (ORDER BY e.wikipedia_views DESC, e.id DESC) AS fame FROM ${entities} e
      WHERE e.id IN (SELECT entity_id FROM ${live} WHERE initials_id = ${initialsId}) AND e.wikipedia_views IS NOT NULL AND ${isMissed}
    ),
    drawn AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY ${isWellKnown} ORDER BY ${shuffledIds(pick.sampleSeed)}) AS place FROM missed
      WHERE ${isBestKnown} OR ${isWellKnown}
    ),
    top AS (SELECT id, label, class_id, fame, CASE WHEN ${isWellKnown} THEN place END AS draw FROM drawn WHERE ${isBestKnown} OR (${isWellKnown} AND place <= ${pick.sampled})),
    shown AS (
      SELECT top.id, top.label, top.class_id, top.fame, top.draw, a.alias, a.id AS alias_id
      FROM top CROSS JOIN ${live} a ON a.entity_id = top.id AND a.initials_id = ${initialsId}
    )
    SELECT id AS entityId, label, alias, (SELECT name FROM ${entityClasses} WHERE id = shown.class_id) AS entityClass, fame, draw
    FROM shown ORDER BY fame, alias_id`;
}

/** A prime below 2^31; ids and seeds are kept below 2^30, so the squares stay within SQLite's 64-bit integers. */
const SHUFFLE_PRIME = 2_147_483_647;
const SHUFFLE_SEEDS = 2 ** 30;

/**
 * An order of ids that `seed` decides, as SQLite's random() can't be seeded: (id + seed)² mod a prime, which spreads
 * neighbouring ids apart and orders them differently for each seed.
 */
function shuffledIds(seed: number): SQL {
  const kept = seed % SHUFFLE_SEEDS;
  return sql`((id + ${kept}) * (id + ${kept})) % ${SHUFFLE_PRIME}`;
}
