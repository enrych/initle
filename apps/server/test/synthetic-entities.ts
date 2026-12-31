// Production-sized names data of made-up entities, for the scale tests: millions of aliases shaped like the real data
// (one-word places, two-word people, longer titles; common words far likelier than rare ones, so popular labels have
// many namesakes; a few alternate names each; Wikipedia views with a long tail). The same seed makes the same data on
// any machine.
import { matchKey } from "@initle/core";

const ONSETS = ["b", "br", "c", "ch", "cl", "d", "dr", "f", "fr", "g", "gr", "h", "j", "k", "l", "m", "n", "p", "ph", "pr", "r", "s", "sh", "st", "t", "th", "tr", "v", "w", "z"];
const VOWELS = ["a", "e", "i", "o", "u", "ai", "ea", "ee", "oo", "ou", "y"];
const CODAS = ["", "", "", "n", "r", "s", "l", "t", "m", "ck", "nd", "ng", "rt", "ll", "ss", "th"];

/** Distinct words per vocabulary: few first names, many surnames and place names, as in the real data. */
const FIRST_NAMES = 2_000;
const SURNAMES = 50_000;
const TITLE_WORDS = 5_000;
const PLACES = 400_000;

/** Above the dev seed's Wikidata items, so both can be loaded into one database. */
const FIRST_WIKIDATA_ID = 1_000_000_000;
/** Entities per INSERT: about a megabyte of JSON for their aliases, under D1's 2 MB a bound value. */
const NAMES_PER_STATEMENT = 5_000;
/** The share of names of each length, in words: one (places), two (people), three, four. */
const WORD_COUNT_SHARES = [0.2, 0.5, 0.2, 0.1];
const ALTERNATE_NAME_CHANCE = 0.75;
const SHORT_FORM_LENGTH = 3;
/**
 * How much likelier a vocabulary's first words are than its last (commonOf). 2 gives the commonest of 2,000 first
 * names 2% of the draws, as real first names and surnames run; place names repeat far less.
 */
const PERSON_SKEW = 2;
const PLACE_SKEW = 1.3;
/** Views are Pareto-distributed from this floor: most entities get a few thousand a year, a few get millions. */
const VIEWS_FLOOR = 500;
const VIEWS_TAIL = 1.2;
const VIEWS_MAX = 30_000_000;

/**
 * Insert `count` made-up entities, their aliases and the initials they have; returns how many aliases went in. The
 * aliases' plain indexes and trigram triggers are dropped for the load, and made again (the trigram index rebuilt)
 * after it: millions of rows go in far faster that way. Unique indexes stay, as foreign keys point at them.
 */
export async function seedSyntheticEntities(db: D1Database, count: number): Promise<number> {
  const first = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS entity, (SELECT COALESCE(MAX(id), 0) FROM initials) AS initials FROM entities").first<{ entity: number; initials: number }>())!;
  const classId = await syntheticClassId(db);
  const known = (await db.prepare("SELECT id, initials FROM initials").all<{ id: number; initials: string }>()).results;
  const initialsIds = new Map(known.map((row) => [row.initials, row.id]));
  const dropped = (await db.prepare("SELECT type, name, sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = 'entity_aliases' AND sql NOT LIKE 'CREATE UNIQUE%'").all<{ name: string; type: string; sql: string }>()).results;
  for (const object of dropped) await db.prepare(`DROP ${object.type.toUpperCase()} ${object.name}`).run();
  let aliases = 0;
  let batch: SyntheticEntity[] = [];
  const load = async () => {
    aliases += await insertEntities(db, batch, classId, initialsIds, first.initials);
    batch = [];
  };
  for (const entity of syntheticEntities(count, first.entity + 1)) {
    batch.push(entity);
    if (batch.length >= NAMES_PER_STATEMENT) await load();
  }
  if (batch.length) await load();
  for (const object of dropped) await db.prepare(object.sql).run();
  await db.prepare("INSERT INTO entity_aliases_trigram (entity_aliases_trigram) VALUES ('rebuild')").run();
  return aliases;
}

async function syntheticClassId(db: D1Database): Promise<number> {
  await db.prepare("INSERT INTO entity_classes (name) VALUES ('person') ON CONFLICT DO NOTHING").run();
  return (await db.prepare("SELECT id FROM entity_classes WHERE name = 'person'").first<{ id: number }>())!.id;
}

/** Insert a batch of entities and their aliases, numbering each initials not seen before after the last one. */
async function insertEntities(db: D1Database, entities: readonly SyntheticEntity[], classId: number, initialsIds: Map<string, number>, firstInitialsId: number): Promise<number> {
  const newInitials: [number, string][] = [];
  const idOf = (initials: string) => {
    const known = initialsIds.get(initials);
    if (known !== undefined) return known;
    const id = firstInitialsId + initialsIds.size + 1;
    initialsIds.set(initials, id);
    newInitials.push([id, initials]);
    return id;
  };
  const entityRows = entities.map((e) => [e.id, FIRST_WIKIDATA_ID + e.id, e.label, e.views]);
  const aliasRows = entities.flatMap((e) => e.aliases.map((a) => [e.id, a.alias, idOf(a.initials), a.matchKey]));
  await db.batch([
    db.prepare("INSERT INTO initials (id, initials) SELECT value ->> 0, value ->> 1 FROM json_each(?)").bind(JSON.stringify(newInitials)),
    db.prepare("INSERT INTO entities (id, source, wikidata_id, label, class_id, wikipedia_views) SELECT value ->> 0, 'wikidata', value ->> 1, value ->> 2, ?, value ->> 3 FROM json_each(?)").bind(classId, JSON.stringify(entityRows)),
    db.prepare("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, 'wikidata' FROM json_each(?)").bind(JSON.stringify(aliasRows)),
  ]);
  return aliasRows.length;
}

/** A seeded source of numbers in [0, 1) (mulberry32), so a run can be repeated. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type SyntheticEntity = { id: number; label: string; views: number; aliases: { alias: string; initials: string; matchKey: string }[] };

/** The first `count` made-up entities, with ids from `firstId` on. */
function* syntheticEntities(count: number, firstId: number, seed = 1): Generator<SyntheticEntity> {
  const random = seededRandom(seed);
  const vocabularies = {
    first: buildWords(random, FIRST_NAMES, 1, 2),
    last: buildWords(random, SURNAMES, 2, 3),
    title: buildWords(random, TITLE_WORDS, 1, 3),
    place: buildWords(random, PLACES, 2, 3),
  };
  for (let k = 0; k < count; k++) {
    const words = nameWords(random, vocabularies);
    const alternates = random() < ALTERNATE_NAME_CHANCE ? alternateNames(random, vocabularies, words) : [];
    const aliases = [words, ...alternates].map(aliasOf);
    const distinct = aliases.filter((alias, place) => aliases.findIndex((other) => other.initials === alias.initials && other.matchKey === alias.matchKey) === place);
    yield { id: firstId + k, label: words.join(" "), views: viewsOf(random), aliases: distinct };
  }
}

type Vocabularies = { first: string[]; last: string[]; title: string[]; place: string[] };

function nameWords(random: () => number, { first, last, title, place }: Vocabularies): string[] {
  const share = random();
  if (share < WORD_COUNT_SHARES[0]!) return [commonOf(random, place, PLACE_SKEW)];
  if (share < WORD_COUNT_SHARES[0]! + WORD_COUNT_SHARES[1]!) return [commonOf(random, first, PERSON_SKEW), commonOf(random, last, PERSON_SKEW)];
  const length = share < 1 - WORD_COUNT_SHARES[3]! ? 3 : 4;
  return Array.from({ length }, () => commonOf(random, title, PERSON_SKEW));
}

/**
 * Other names for the same thing, as redirects are: an unrelated name and, for a name of several words, a short
 * form with the same initials.
 */
function alternateNames(random: () => number, vocabularies: Vocabularies, words: readonly string[]): string[][] {
  const other = nameWords(random, vocabularies);
  const shortForm = [words[0]!.slice(0, SHORT_FORM_LENGTH), ...words.slice(1)];
  if (words.length === 1 || words[0]!.length <= SHORT_FORM_LENGTH) return [other];
  return random() < 0.5 ? [shortForm] : [shortForm, other];
}

function aliasOf(words: readonly string[]) {
  const alias = words.join(" ");
  return { alias, initials: words.map((word) => word[0]!.toUpperCase()).join(""), matchKey: matchKey(alias) };
}

/** `count` made-up words of `minSyllables` to `maxSyllables` syllables; the same word may come up twice. */
function buildWords(random: () => number, count: number, minSyllables: number, maxSyllables: number): string[] {
  const syllable = () => pickOf(random, ONSETS) + pickOf(random, VOWELS) + pickOf(random, CODAS);
  return Array.from({ length: count }, () => Array.from({ length: minSyllables + Math.floor(random() * (maxSyllables - minSyllables + 1)) }, syllable).join(""));
}

const pickOf = (random: () => number, list: readonly string[]) => list[Math.floor(random() * list.length)]!;

/** A word of the vocabulary, the first ones likelier than the last by `skew`. */
const commonOf = (random: () => number, vocabulary: readonly string[], skew: number) => vocabulary[Math.floor(random() ** skew * vocabulary.length)]!;

const viewsOf = (random: () => number) => Math.min(VIEWS_MAX, Math.floor(VIEWS_FLOOR / (1 - random()) ** VIEWS_TAIL));
