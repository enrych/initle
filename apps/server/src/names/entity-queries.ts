// Every game read of the names data (entities, entity_aliases, initials) and of each date's Daily (dailies). Aliases
// are read only through live_entity_aliases, the one definition of an alias that counts. test/names-scale.test.ts
// checks the plans.
import type { NamedEntity, TypoCandidate } from "@initle/core";
import { QueryBuilder, type SQL, and, dailies, desc, entities, entityAliases, entityClasses, eq, gte, initials, isNull, liveEntities, liveEntityAliases, ne, notExists, or, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { type PlayableBar, type WellKnownRange, settingValueSql } from "./game-settings";

/** An entity as an entry names it: the alias it matched. */
const NAMED_COLUMNS = { aliasId: liveEntityAliases.id, entityId: liveEntityAliases.entity_id, alias: liveEntityAliases.alias };

/** An entity's class, by name, for a read that joins entity_classes. Aliased, as entities has a `label` and classes a `name`. */
export const ENTITY_CLASS_COLUMN = sql<string>`${entityClasses.name}`.as("entity_class");

/** The id of these initials, as a subquery: the initials table is keyed by text in no game read's input but this. */
const initialsIdOf = (text: string) => sql`(SELECT ${initials.id} FROM ${initials} WHERE ${initials.initials} = ${text})`;

const jsonList = (values: readonly number[]) => sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;

export const ENTITY_QUERIES = {
  /**
   * The best-known entity an alias of this match key names under these initials, with its class, of those with at
   * least `minViews` views or added by hand (no views): a list of 0 or 1.
   */
  entityNamed: (orm: Database, initialsText: string, matchKey: string, minViews: number) =>
    orm
      .select({ ...NAMED_COLUMNS, entityClass: ENTITY_CLASS_COLUMN })
      .from(liveEntityAliases)
      .innerJoin(initials, eq(initials.id, liveEntityAliases.initials_id))
      .innerJoin(entities, eq(entities.id, liveEntityAliases.entity_id))
      .innerJoin(entityClasses, eq(entityClasses.id, entities.class_id))
      .where(and(eq(initials.initials, initialsText), eq(liveEntityAliases.match_key, matchKey), or(isNull(entities.wikipedia_views), gte(entities.wikipedia_views, minViews))))
      .orderBy(desc(entities.wikipedia_views), entities.id)
      .limit(1),
  /**
   * Every spelling of a live alias of a well-known entity (well_known_min_views) under these initials, as what a typo
   * there may have been meant as: each match key once, with the label and views of its best-known entity (the one an
   * entry spelt so is credited to, as entityNamed).
   */
  typoCandidates: (orm: Database, initialsText: string) => orm.all<LabelledTypoCandidate>(typoCandidatesSql(initialsIdOf(initialsText))),
  /**
   * Entities with an alias under these initials that a game missed, as candidates for a reveal: the `mostPlayed` most found
   * by players (by their aliases' play_count there), the `bestKnown` most viewed, and the first `sampled` of those of at
   * least well_known_min_views views in an order `sampleSeed` decides (an entity may be several). None added by hand (no
   * views), none of `foundEntityIds`, and none an entry of those would also have named (another entity spelt like one
   * of them there). Each with its label, class, fame, play count and draw, once per alias it has under the initials:
   * most viewed first, each entity's aliases in the order they were added.
   */
  missedEntities: (orm: Database, initialsText: string, foundEntityIds: readonly number[], pick: MissedPick) =>
    orm.all<MissedAlias>(missedEntitiesSql(initialsIdOf(initialsText), jsonList(foundEntityIds), pick)),
  /**
   * The entity classes most common among the `bestAnswers` best answers under these initials, commonest first (a tie:
   * the one with the better answer), at most `classes`. Best: most found by players (their aliases' play_count there),
   * then most viewed. An answer is an entity an entry may name (answer_min_views, or added by hand) of a class that is a
   * kind of name (not CATCH_ALL_CLASS).
   */
  bestAnswerClasses: (orm: Database, initialsText: string, pick: BestAnswerPick) => orm.all<{ entityClass: string }>(bestAnswerClassesSql(initialsIdOf(initialsText), pick)),
  /**
   * Of the initials texts in `drawOrder`, in that order, the first `limit` that are playable by `bar` and never a Daily.
   * Each is read off the unique index on its text, and none for a text that isn't one. The order is the draw: json_each
   * is read first (CROSS JOIN), so the reads stop at the limit.
   */
  playableNeverDaily: (orm: Database, drawOrder: readonly string[], bar: PlayableBar, limit: number) => findPlayableAmong(orm, drawOrder, bar, limit, notExists(dailiesOfInitials())),
  /** As playableNeverDaily, but also the initials of Dailies before `dailiesFrom`: Dailies already played. */
  playableNotDailyFrom: (orm: Database, drawOrder: readonly string[], bar: PlayableBar, limit: number, dailiesFrom: string) =>
    findPlayableAmong(orm, drawOrder, bar, limit, notExists(dailiesOfInitials(gte(dailies.daily_date, dailiesFrom)))),
  /** As playableNeverDaily, whether a Daily before or not. */
  playable: (orm: Database, drawOrder: readonly string[], bar: PlayableBar, limit: number) => findPlayableAmong(orm, drawOrder, bar, limit),
  /** The Daily's initials of `date`: a list of 0 or 1. */
  dailyInitialsOf: (orm: Database, date: string) =>
    orm.select({ initials: initials.initials }).from(dailies).innerJoin(initials, eq(initials.id, dailies.initials_id)).where(eq(dailies.daily_date, date)),
  /** Make `initialsId` the Daily of `date`, unless `date` has one: the first draw of a date wins. */
  addDaily: (orm: Database, initialsId: number, date: string) => orm.insert(dailies).values({ daily_date: date, initials_id: initialsId }).onConflictDoNothing(),
  /** Counts a game's find of an entity by this alias. */
  addFind: (orm: Database, aliasId: number) => orm.update(entityAliases).set({ play_count: sql`${entityAliases.play_count} + 1` }).where(eq(entityAliases.id, aliasId)),
  /**
   * As addFind, only when the statement before it in the batch wrote a row: the find it counts was recorded there.
   * changes() is that statement's count, as a batch runs its statements in order on one connection.
   */
  addFindIfRecorded: (orm: Database, aliasId: number) =>
    orm
      .update(entityAliases)
      .set({ play_count: sql`${entityAliases.play_count} + 1` })
      .where(and(eq(entityAliases.id, aliasId), sql`changes() > 0`)),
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
 * `playCount`: how many finds its aliases under the initials have. `draw`: its place in the game's draw of the
 * well-known ones, from 1; null when it isn't well known.
 */
export type MissedAlias = NamedEntity & { label: string; fame: number; playCount: number; draw: number | null };

/** How many missed candidates to read of each kind, and the seed of the draw's order: any whole number from 0. */
export type MissedPick = { mostPlayed: number; bestKnown: number; sampled: number; sampleSeed: number };

/** How many best answers to read the classes of, and how many classes to answer at most. */
export type BestAnswerPick = { bestAnswers: number; classes: number };

/** A spelling a typo may have been meant as, with the label of the entity it would be offered as. */
export type LabelledTypoCandidate = TypoCandidate & { label: string };


/** The Dailies of the initials a draw is reading, those matching `andAlso` if given. */
const dailiesOfInitials = (andAlso?: SQL) =>
  new QueryBuilder()
    .select({ one: sql`1` })
    .from(dailies)
    .where(and(eq(dailies.initials_id, initials.id), andAlso));

/**
 * Initials playable by `bar`, counting their well-known entities only up to one past what its widest range needs, so
 * initials with many aliases cost no more than that. The count is read once, whatever the number of ranges.
 */
function findPlayableAmong(orm: Database, drawOrder: readonly string[], bar: PlayableBar, limit: number, mayBeDrawn?: SQL) {
  const wellKnownUnder = sql`(SELECT COUNT(*) AS n FROM (SELECT DISTINCT a.entity_id FROM live_entity_aliases a JOIN ${entities} e ON e.id = a.entity_id
      WHERE a.initials_id = ${initials.id} AND e.wikipedia_views >= ${bar.minViews} LIMIT ${countedUpTo(bar.ranges)}))`;
  const isPlayable = sql`(SELECT ${sql.join(bar.ranges.map(isCountIn), sql` OR `)} FROM ${wellKnownUnder})`;
  return orm
    .select({ id: initials.id, initials: initials.initials })
    .from(sql`json_each(${JSON.stringify(drawOrder)}) drawn`)
    .crossJoin(initials)
    .where(and(sql`${initials.initials} = drawn.value`, mayBeDrawn, isPlayable))
    .limit(limit);
}

/** How far a count must go to tell whether it is in any of `ranges`: one past the highest maximum, or the highest minimum of a range with none. */
const countedUpTo = (ranges: readonly WellKnownRange[]): number => Math.max(...ranges.map((range) => (range.max === null ? range.min : range.max + 1)));

const isCountIn = (range: WellKnownRange): SQL => (range.max === null ? sql`n >= ${range.min}` : sql`n BETWEEN ${range.min} AND ${range.max}`);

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
 * The initials' live aliases, read off entity_aliases_live_match, and their entities ranked by views and by play count:
 * every alias under the initials is read once, as no index orders entities by either (#278 holds a round's answer set
 * in memory instead).
 */
function missedEntitiesSql(initialsId: SQL, found: SQL, pick: MissedPick): SQL {
  const live = sql.raw("live_entity_aliases");
  const namedLikeFound = sql`(SELECT entity_id FROM ${live} WHERE initials_id = ${initialsId} AND match_key IN (SELECT match_key FROM ${live} WHERE initials_id = ${initialsId} AND entity_id IN ${found}))`;
  const isMissed = sql`e.id NOT IN ${found} AND e.id NOT IN ${namedLikeFound}`;
  const isMostPlayed = sql`(play_count > 0 AND play_place <= ${pick.mostPlayed})`;
  const isBestKnown = sql`fame <= ${pick.bestKnown}`;
  const isWellKnown = sql`wikipedia_views >= ${settingValueSql("well_known_min_views")}`;
  return sql`WITH under AS (SELECT entity_id, SUM(play_count) AS play_count FROM ${live} WHERE initials_id = ${initialsId} GROUP BY entity_id),
    missed AS (
      SELECT e.id, e.label, e.class_id, e.wikipedia_views, under.play_count,
        ROW_NUMBER() OVER (ORDER BY e.wikipedia_views DESC, e.id DESC) AS fame,
        ROW_NUMBER() OVER (ORDER BY under.play_count DESC, e.wikipedia_views DESC, e.id DESC) AS play_place
      FROM under JOIN ${entities} e ON e.id = under.entity_id
      WHERE e.wikipedia_views IS NOT NULL AND ${isMissed}
    ),
    drawn AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY ${isWellKnown} ORDER BY ${shuffledIds(pick.sampleSeed)}) AS place FROM missed
      WHERE ${isMostPlayed} OR ${isBestKnown} OR ${isWellKnown}
    ),
    top AS (
      SELECT id, label, class_id, fame, play_count, CASE WHEN ${isWellKnown} THEN place END AS draw FROM drawn
      WHERE ${isMostPlayed} OR ${isBestKnown} OR (${isWellKnown} AND place <= ${pick.sampled})
    ),
    shown AS (
      SELECT top.id, top.label, top.class_id, top.fame, top.play_count, top.draw, a.alias, a.id AS alias_id
      FROM top CROSS JOIN ${live} a ON a.entity_id = top.id AND a.initials_id = ${initialsId}
    )
    SELECT id AS entityId, label, alias, (SELECT name FROM ${entityClasses} WHERE id = shown.class_id) AS entityClass, fame, play_count AS playCount, draw
    FROM shown ORDER BY fame, alias_id`;
}

/** The import's class for an entity that fits none of the others (tools/import's OTHER_ENTITY_CLASS): not a kind of name. */
const CATCH_ALL_CLASS = "other";

/**
 * The initials' live aliases, read off entity_aliases_live_match, and their entities ranked by play count and views:
 * every alias under the initials is read once, as missedEntitiesSql does.
 */
function bestAnswerClassesSql(initialsId: SQL, pick: BestAnswerPick): SQL {
  const live = sql.raw("live_entity_aliases");
  const isAnswer = sql`(e.wikipedia_views IS NULL OR e.wikipedia_views >= ${settingValueSql("answer_min_views")})`;
  return sql`WITH under AS (SELECT entity_id, SUM(play_count) AS play_count FROM ${live} WHERE initials_id = ${initialsId} GROUP BY entity_id),
    best AS (
      SELECT e.class_id, ROW_NUMBER() OVER (ORDER BY under.play_count DESC, e.wikipedia_views DESC, e.id) AS place
      FROM under JOIN ${entities} e ON e.id = under.entity_id JOIN ${entityClasses} c ON c.id = e.class_id
      WHERE ${isAnswer} AND c.name <> ${CATCH_ALL_CLASS}
      ORDER BY place LIMIT ${pick.bestAnswers}
    )
    SELECT c.name AS entityClass FROM best JOIN ${entityClasses} c ON c.id = best.class_id
    GROUP BY best.class_id ORDER BY COUNT(*) DESC, MIN(best.place) LIMIT ${pick.classes}`;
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
