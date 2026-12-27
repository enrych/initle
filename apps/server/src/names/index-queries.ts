// Every read of the names index (names, name_spellings) and of the owner's rulings over it. Each is an index seek:
// test/names-scale.test.ts checks the plans and the rows read on a production-sized index.
import type { NameKind } from "@initle/core";
import { NAME_RULING, type SQL, type SQLiteColumn, alias, and, desc, eq, gte, kinds, lt, nameRulings, nameSettings, nameSpellings, names, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/** A name as a game credits it (@initle/core IndexedName), by the spelling read (name_spellings): as written, else as its name. */
const SPELT_NAME_COLUMNS = { nameId: names.id, name: names.name, spelling: sql<string>`COALESCE(${nameSpellings.spelling}, ${names.name})` };
/**
 * A name credited by no spelling of the index (an owner's ruling): shown as its own name. Aliased, as D1 keys a row by
 * column name: a second column named `name` would come back empty.
 */
const OWN_NAME_COLUMNS = { nameId: names.id, name: names.name, spelling: sql<string>`${names.name}`.as("spelling") };

/** A spelling the owner hasn't denied. Every read of name_spellings carries it, so a denied spelling is in no result. */
const isNotDenied = (spelling: { initials: SQLiteColumn; match_key: SQLiteColumn }) => sql`NOT EXISTS (
  SELECT 1 FROM ${nameRulings}
  WHERE ${nameRulings.initials} = ${spelling.initials} AND ${nameRulings.match_key} = ${spelling.match_key} AND ${nameRulings.ruling} = ${NAME_RULING.DENY}
)`;
const NOT_DENIED = isNotDenied(nameSpellings);

/**
 * A spelling of a well-known name, by the owner's bar (name_settings). Corrections and famous names missed come only
 * from these: an obscure name counts when typed right, and is never offered.
 */
const WELL_KNOWN = sql`${nameSpellings.fame} >= (SELECT ${nameSettings.well_known_fame} FROM ${nameSettings})`;

const ownSpelling = alias(nameSpellings, "own_spelling");
const otherSpelling = alias(nameSpellings, "other_spelling");
const shownSpelling = alias(nameSpellings, "shown_spelling");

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

/** A name found, with the text it was found by and that text's match key (null for a find whose text wasn't kept). */
export type KeyedFind = { nameId: number; matchKey: string | null; text: string | null };

/** What makes initials playable (name_settings): a name is well known from `well_known_fame` on, and initials need `min_well_known` of those. */
export type PlayableBar = { well_known_fame: number; min_well_known: number };

export const NAMES_INDEX = {
  /** The name the owner allowed this spelling to count as: a list of 0 or 1. */
  allowedName: (orm: Database, initials: string, matchKey: string) =>
    orm
      .select(OWN_NAME_COLUMNS)
      .from(nameRulings)
      .innerJoin(names, eq(names.id, nameRulings.name_id))
      .where(and(eq(nameRulings.initials, initials), eq(nameRulings.match_key, matchKey))),
  /** The most famous name spelt this way under these initials: a list of 0 or 1. Reads every name that shares the spelling. */
  mostFamousSpelt: (orm: Database, initials: string, matchKey: string) =>
    orm
      .select(SPELT_NAME_COLUMNS)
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
   * things may share a name, and typing it finds them all), and of names written alike only the most famous. Each is
   * spelt as its own name when that fits the initials, else as the first other name that does.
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
    // A name's spellings share its fame, so its spellings under the initials are sought on the same index. The import
    // writes a name's other names best known first, so after its own, the first by id is the one to show.
    const fittingSpelling = sql`(
      SELECT ${shownSpelling.spelling} FROM ${nameSpellings} AS ${shownSpelling} INDEXED BY name_spellings_fame
      WHERE ${shownSpelling.initials} = ${initials} AND ${shownSpelling.fame} = ${top.fame} AND ${shownSpelling.name_id} = ${top.name_id} AND ${isNotDenied(shownSpelling)}
      ORDER BY ${shownSpelling.spelling} IS NOT ${names.name}, ${shownSpelling.id} LIMIT 1
    )`;
    return orm
      .select({ nameId: names.id, name: names.name, spelling: sql<string>`COALESCE(${fittingSpelling}, ${names.name})` })
      .from(top)
      .innerJoin(names, eq(names.id, top.name_id))
      .orderBy(desc(top.fame), top.name_id);
  },
  /**
   * The names `finds` found under these initials, in their order, each spelt by the spelling its match key read
   * (SPELT_NAME_COLUMNS), or as its own name when none does (an owner's ruling). A list of one row per find, with the
   * text it was found by.
   */
  namesFound: (orm: Database, initials: string, finds: readonly KeyedFind[]) => {
    const found = sql`json_each(${JSON.stringify(finds.map((find) => [find.nameId, find.matchKey, find.text]))}) AS found`;
    return orm
      .select({ ...SPELT_NAME_COLUMNS, text: sql<string | null>`found.value ->> 2` })
      .from(found)
      .innerJoin(names, sql`${names.id} = found.value ->> 0`)
      .leftJoin(nameSpellings, and(eq(nameSpellings.initials, initials), sql`${nameSpellings.match_key} = found.value ->> 1`, eq(nameSpellings.name_id, names.id)))
      .orderBy(sql`found.key`);
  },
  /** What the name is (core NameDetails, but its other names): a list of 0 or 1. Its kind is aliased, as names has a `name` too. */
  nameAbout: (orm: Database, nameId: number) =>
    orm
      .select({ name: names.name, kind: sql<NameKind | null>`${kinds.name}`.as("kind"), year: names.year, country: names.country, description: names.description, wikidataId: names.wikidata_id })
      .from(names)
      .leftJoin(kinds, eq(kinds.id, names.kind_id))
      .where(eq(names.id, nameId)),
  /**
   * The other names a name goes by, as its spellings write them under any initials: each once, in the order the
   * import wrote them (best known first), at most `max`, none the owner denied.
   */
  otherNamesOf: (orm: Database, nameId: number, max: number) =>
    orm
      .select({ spelling: sql<string>`${nameSpellings.spelling}` })
      .from(nameSpellings)
      .where(and(eq(nameSpellings.name_id, nameId), sql`${nameSpellings.spelling} <> (SELECT ${names.name} FROM ${names} WHERE ${names.id} = ${nameId})`, NOT_DENIED))
      .groupBy(nameSpellings.spelling)
      .orderBy(sql`MIN(${nameSpellings.id})`)
      .limit(max),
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
