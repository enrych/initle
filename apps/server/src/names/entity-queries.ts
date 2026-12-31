// Every game read of the names data (entities, entity_aliases, initials) and of each date's Daily (dailies). Aliases
// are read only through live_entity_aliases, the one definition of an alias that counts. test/names-scale.test.ts
// checks the plans.
import type { NamedEntity } from "@initle/core";
import { QueryBuilder, type SQL, and, dailies, desc, entities, entityClasses, eq, gte, initials, liveEntities, liveEntityAliases, ne, notExists, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import type { PlayableSettings } from "./game-settings";

/** An entity as an entry names it: the alias it matched, and its entity's label. */
const NAMED_COLUMNS = { aliasId: liveEntityAliases.id, entityId: liveEntityAliases.entity_id, label: entities.label, alias: liveEntityAliases.alias };

/** An entity's class, by name, for a read that joins entity_classes. Aliased, as entities has a `label` and classes a `name`. */
export const ENTITY_CLASS_COLUMN = sql<string>`${entityClasses.name}`.as("entity_class");

/**
 * How many of the best-known entities the famous read walks before it reads the initials' aliases instead. On the
 * full data (4.7M entities) the walk finds the top 10 of big initials (S, SK, JS) in about 2 ms, where reading their
 * aliases takes 200 ms for S; small initials, whose top 10 the walk doesn't reach, have few aliases to read.
 */
const FAMOUS_WALK_DEPTH = 2_000;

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
   * The aliases under these initials whose match key holds one of `pieces` and whose length is within `lengths`: what a
   * typo may have been meant as. The trigram index finds the aliases that hold a piece, under any initials.
   */
  typoCandidates: (orm: Database, initialsText: string, pieces: readonly string[], lengths: { min: number; max: number }) => {
    const holdsAPiece = pieces.map((piece) => `"${piece}"`).join(" OR ");
    return orm
      .select({ ...NAMED_COLUMNS, matchKey: liveEntityAliases.match_key, wikipediaViews: entities.wikipedia_views })
      .from(sql`entity_aliases_trigram`)
      .innerJoin(liveEntityAliases, sql`${liveEntityAliases.id} = entity_aliases_trigram.rowid`)
      .innerJoin(entities, eq(entities.id, liveEntityAliases.entity_id))
      .where(
        and(
          sql`entity_aliases_trigram MATCH ${holdsAPiece}`,
          sql`${liveEntityAliases.initials_id} = ${initialsIdOf(initialsText)}`,
          sql`length(${liveEntityAliases.match_key}) BETWEEN ${lengths.min} AND ${lengths.max}`,
        ),
      );
  },
  /**
   * The best-known entities with an alias under these initials, most viewed first, at most `limit`: none added by hand
   * (no views), none of `foundEntityIds`, and none an entry of those would also have named (another entity spelt like
   * one of them there). Each with its class and the alias that fits: its label when that is one, else its first.
   */
  famousEntities: (orm: Database, initialsText: string, foundEntityIds: readonly number[], limit: number) =>
    orm.all<NamedEntity>(famousEntitiesSql(initialsIdOf(initialsText), jsonList(foundEntityIds), limit)),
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
  /** The entity's other live aliases, each once, in the order they were added, at most `max`. */
  otherAliasesOf: (orm: Database, entityId: number, max: number) =>
    orm
      .select({ alias: liveEntityAliases.alias })
      .from(liveEntityAliases)
      .innerJoin(entities, eq(entities.id, liveEntityAliases.entity_id))
      .where(and(eq(liveEntityAliases.entity_id, entityId), ne(liveEntityAliases.alias, entities.label)))
      .groupBy(liveEntityAliases.alias)
      .orderBy(sql`MIN(${liveEntityAliases.id})`)
      .limit(max),
};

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
 * Two ways to the same answer, of which one statement runs only the cheap one: `walked` reads entities from the most
 * viewed down (FAMOUS_WALK_DEPTH of them) and keeps those with an alias under the initials; when that finds `limit`,
 * they are the answer, and `scanned`, which reads every alias under the initials, finds nothing to read. The
 * condition sits inside scanned's subquery: SQLite builds an IN list before it tests a WHERE that is false throughout.
 */
function famousEntitiesSql(initialsId: SQL, found: SQL, limit: number): SQL {
  const live = sql.raw("live_entity_aliases");
  const namedLikeFound = sql`(SELECT entity_id FROM ${live} WHERE initials_id = ${initialsId} AND match_key IN (SELECT match_key FROM ${live} WHERE initials_id = ${initialsId} AND entity_id IN ${found}))`;
  const isMissed = sql`e.id NOT IN ${found} AND e.id NOT IN ${namedLikeFound}`;
  return sql`WITH walked AS MATERIALIZED (
      SELECT e.id, e.label, e.class_id, e.wikipedia_views
      FROM (SELECT id, label, class_id, wikipedia_views FROM ${entities} INDEXED BY entities_wikipedia_views WHERE wikipedia_views IS NOT NULL ORDER BY wikipedia_views DESC, id DESC LIMIT ${FAMOUS_WALK_DEPTH}) e
      WHERE EXISTS (SELECT 1 FROM ${live} a WHERE a.entity_id = e.id AND a.initials_id = ${initialsId}) AND ${isMissed}
      ORDER BY e.wikipedia_views DESC, e.id DESC LIMIT ${limit}
    ),
    scanned AS (
      SELECT e.id, e.label, e.class_id, e.wikipedia_views FROM ${entities} e
      WHERE e.id IN (SELECT entity_id FROM ${live} WHERE (SELECT COUNT(*) FROM walked) < ${limit} AND initials_id = ${initialsId})
        AND e.wikipedia_views IS NOT NULL AND ${isMissed}
      ORDER BY e.wikipedia_views DESC, e.id DESC LIMIT ${limit}
    ),
    top AS (SELECT * FROM walked WHERE (SELECT COUNT(*) FROM walked) = ${limit} UNION ALL SELECT * FROM scanned),
    shown AS (
      SELECT top.id, top.label, top.class_id, top.wikipedia_views, a.alias, ROW_NUMBER() OVER (PARTITION BY top.id ORDER BY a.alias <> top.label, a.id) AS place
      FROM top CROSS JOIN ${live} a ON a.entity_id = top.id AND a.initials_id = ${initialsId}
    )
    SELECT id AS entityId, label, alias, (SELECT name FROM ${entityClasses} WHERE id = shown.class_id) AS entityClass
    FROM shown WHERE place = 1 ORDER BY wikipedia_views DESC, id DESC`;
}
