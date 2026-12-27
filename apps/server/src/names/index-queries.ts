// Every read of the names index (names, name_spellings) and of the owner's rulings over it. Each is an index seek:
// test/names-scale.test.ts checks the plans and the rows read on a production-sized index.
import { NAME_RULING, type SQL, alias, and, desc, eq, gte, lt, nameRulings, nameSettings, nameSpellings, names, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/** A name as a game credits it (@initle/core IndexedName). */
const NAME_COLUMNS = { nameId: names.id, name: names.name };

/** A spelling the owner hasn't denied. Every read of name_spellings carries it, so a denied spelling is in no result. */
const NOT_DENIED = sql`NOT EXISTS (
  SELECT 1 FROM ${nameRulings}
  WHERE ${nameRulings.initials} = ${nameSpellings.initials} AND ${nameRulings.match_key} = ${nameSpellings.match_key} AND ${nameRulings.ruling} = ${NAME_RULING.DENY}
)`;

/**
 * A spelling of a well-known name, by the owner's bar (name_settings). Corrections and famous names missed come only
 * from these: an obscure name counts when typed right, and is never offered.
 */
const WELL_KNOWN = sql`${nameSpellings.fame} >= (SELECT ${nameSettings.well_known_fame} FROM ${nameSettings})`;

const ownSpelling = alias(nameSpellings, "own_spelling");
const otherSpelling = alias(nameSpellings, "other_spelling");

/**
 * That the name of the spelling read (name_spellings) has no spelling under `initials` that a name `otherIs` also has.
 * The order and indexes are forced: left to the planner, it walks every spelling under the initials for each name.
 */
const sharesNoSpellingWith = (initials: string, otherIs: SQL) => sql`NOT EXISTS (
  SELECT 1 FROM ${nameSpellings} AS ${ownSpelling} INDEXED BY name_spellings_name_id
  CROSS JOIN ${nameSpellings} AS ${otherSpelling} INDEXED BY name_spellings_spelling ON ${otherSpelling.initials} = ${ownSpelling.initials} AND ${otherSpelling.match_key} = ${ownSpelling.match_key}
  WHERE ${ownSpelling.name_id} = ${nameSpellings.name_id} AND ${ownSpelling.initials} = ${initials} AND ${otherIs}
)`;

/** The other spelling's name comes before the read one's in a list of names most famous first. */
const OTHER_IS_MORE_FAMOUS = sql`(${otherSpelling.fame} > ${nameSpellings.fame} OR (${otherSpelling.fame} = ${nameSpellings.fame} AND ${otherSpelling.name_id} < ${nameSpellings.name_id}))`;
/** The other spelling's name is written as the read one's is. */
const OTHER_IS_WRITTEN_ALIKE = sql`(SELECT ${names.name} FROM ${names} WHERE ${names.id} = ${otherSpelling.name_id}) = (SELECT ${names.name} FROM ${names} WHERE ${names.id} = ${nameSpellings.name_id})`;

/** The most keys one spellingsAmong takes: D1 binds at most 100 values to a statement, and two are the initials and the ruling. */
export const SPELLINGS_AMONG_MAX = 98;

const valuesRows = (values: readonly string[]): SQL =>
  sql.join(
    values.map((value) => sql`(${value})`),
    sql`, `,
  );

/** What makes initials playable (name_settings): a name is well known from `well_known_fame` on, and initials need `min_well_known` of those. */
export type PlayableBar = { well_known_fame: number; min_well_known: number };

export const NAMES_INDEX = {
  /** The name the owner allowed this spelling to count as: a list of 0 or 1. */
  allowedName: (orm: Database, initials: string, matchKey: string) =>
    orm
      .select(NAME_COLUMNS)
      .from(nameRulings)
      .innerJoin(names, eq(names.id, nameRulings.name_id))
      .where(and(eq(nameRulings.initials, initials), eq(nameRulings.match_key, matchKey))),
  /** The most famous name spelt this way under these initials: a list of 0 or 1. Reads every name that shares the spelling. */
  mostFamousSpelt: (orm: Database, initials: string, matchKey: string) =>
    orm
      .select(NAME_COLUMNS)
      .from(nameSpellings)
      .innerJoin(names, eq(names.id, nameSpellings.name_id))
      .where(and(eq(nameSpellings.initials, initials), eq(nameSpellings.match_key, matchKey), NOT_DENIED))
      .orderBy(desc(names.fame), names.id)
      .limit(1),
  /**
   * Which of `keys` are spellings of well-known names under these initials. The keys are bound as VALUES rows, not a JSON list or an IN
   * list: D1 counts a row read for each element of those, and none for a seek that finds nothing.
   */
  spellingsAmong: (orm: Database, initials: string, keys: readonly string[]) =>
    orm
      .select({ match_key: sql<string>`k.column1` })
      .from(sql`(VALUES ${valuesRows(keys)}) AS k`)
      .where(
        // The index is named: for a fame bar the planner would walk every well-known spelling under the initials per key.
        sql`EXISTS (
          SELECT 1 FROM ${nameSpellings} INDEXED BY name_spellings_spelling
          WHERE ${nameSpellings.initials} = ${initials} AND ${nameSpellings.match_key} = k.column1 AND ${WELL_KNOWN} AND ${NOT_DENIED}
        )`,
      ),
  /**
   * The spellings of well-known names under these initials that sound like `soundKey`, each once however many names
   * share it; none when more than `max` do: the caller can't tell one of that many apart.
   */
  spellingsSounding: (orm: Database, initials: string, soundKey: string, max: number) => {
    const soundAlikes = and(eq(nameSpellings.initials, initials), eq(nameSpellings.sound_key, soundKey), WELL_KNOWN, NOT_DENIED);
    // One past `max` is read, to know there are too many, and no more however many there are.
    const upToOnePastMax = sql`SELECT DISTINCT ${nameSpellings.match_key} FROM ${nameSpellings} WHERE ${soundAlikes} LIMIT ${max + 1}`;
    return orm
      .select({ match_key: sql<string>`match_key` })
      .from(sql`(SELECT match_key, COUNT(*) OVER () AS spellings FROM (${upToOnePastMax}))`)
      .where(sql`spellings <= ${max}`);
  },
  /**
   * The well-known names under these initials, most famous first, but those spelt like one of `foundNameIds` (two
   * things may share a name, and typing it finds them all), and of names written alike only the most famous.
   */
  mostFamousWellKnown: (orm: Database, initials: string, foundNameIds: readonly number[], limit: number) => {
    const found = sql`(SELECT value FROM json_each(${JSON.stringify(foundNameIds)}))`;
    // The found names are skipped off the index itself; spelt like one is then checked for the few names left.
    const isNotFound = sql`${nameSpellings.name_id} NOT IN ${found}`;
    // The unary + keeps the list off the index: else each spelling checked is sought once per found name.
    const isNotSpeltLikeFound = sharesNoSpellingWith(initials, sql`+${otherSpelling.name_id} IN ${found}`);
    const isNotWrittenLikeBetterKnown = sharesNoSpellingWith(initials, and(OTHER_IS_MORE_FAMOUS, OTHER_IS_WRITTEN_ALIKE)!);
    // Grouped as the index is ordered, so a name with several spellings under the initials comes once and no row
    // past the limit is read.
    const top = orm
      .select({ name_id: nameSpellings.name_id, fame: nameSpellings.fame })
      .from(nameSpellings)
      .where(and(eq(nameSpellings.initials, initials), WELL_KNOWN, isNotFound, NOT_DENIED, isNotSpeltLikeFound, isNotWrittenLikeBetterKnown))
      .groupBy(nameSpellings.fame, nameSpellings.name_id)
      .orderBy(desc(nameSpellings.fame), nameSpellings.name_id)
      .limit(limit)
      .as("top");
    return orm.select(NAME_COLUMNS).from(top).innerJoin(names, eq(names.id, top.name_id)).orderBy(desc(top.fame), top.name_id);
  },
  /**
   * The initials from `from` up to, not including, `before` that are playable by `bar`, with the names that fit them
   * counted: the well-known ones, and all. Denied spellings are counted too: a handful of rulings can't move a count
   * that needs `min_well_known`, and checking every spelling against them would read each one's row, not just the index.
   */
  playableInitials: (orm: Database, range: { from: string; before: string }, bar: PlayableBar) => {
    const wellKnown = sql<number>`COUNT(DISTINCT CASE WHEN ${nameSpellings.fame} >= ${bar.well_known_fame} THEN ${nameSpellings.name_id} END)`;
    return orm
      .select({ initials: nameSpellings.initials, well_known: wellKnown, total: sql<number>`COUNT(DISTINCT ${nameSpellings.name_id})` })
      .from(nameSpellings)
      .where(and(gte(nameSpellings.initials, range.from), lt(nameSpellings.initials, range.before)))
      .groupBy(nameSpellings.initials)
      .having(sql`${wellKnown} >= ${bar.min_well_known}`);
  },
};
