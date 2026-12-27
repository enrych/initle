// A production-sized names index of made-up names, for the scale tests: millions of spellings shaped like the real
// index (one-word places, two-word people, longer titles; common words far likelier than rare ones, so popular names
// have many namesakes and sound-alikes; a few alternate names each; fame with a long tail). The same seed makes the
// same index on any machine.
import { matchKey, soundKey } from "@initle/core";

const ONSETS = ["b", "br", "c", "ch", "cl", "d", "dr", "f", "fr", "g", "gr", "h", "j", "k", "l", "m", "n", "p", "ph", "pr", "r", "s", "sh", "st", "t", "th", "tr", "v", "w", "z"];
const VOWELS = ["a", "e", "i", "o", "u", "ai", "ea", "ee", "oo", "ou", "y"];
const CODAS = ["", "", "", "n", "r", "s", "l", "t", "m", "ck", "nd", "ng", "rt", "ll", "ss", "th"];

/** Distinct words per vocabulary: few first names, many surnames and place names, as in the real index. */
const FIRST_NAMES = 2_000;
const SURNAMES = 50_000;
const TITLE_WORDS = 5_000;
const PLACES = 400_000;

/** Above the dev seed's Wikidata items, so both can be loaded into one database. */
const FIRST_WIKIDATA_ID = 1_000_000_000;
/** Names per INSERT: about a megabyte of JSON for their spellings, under D1's 2 MB a bound value. */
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
/** Fame is Pareto-distributed from this floor: most names get a few thousand views a year, a few get millions. */
const FAME_FLOOR = 500;
const FAME_TAIL = 1.2;
const FAME_MAX = 30_000_000;

/**
 * Insert `count` made-up names and their spellings; returns how many spellings went in. The spellings' indexes are
 * dropped for the load and made again from their own SQL after it: millions of rows go in far faster that way.
 */
export async function seedSyntheticNames(db: D1Database, count: number): Promise<number> {
  const firstId = (await db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM names").first<{ id: number }>())!.id + 1;
  const indexes = (await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'name_spellings' AND sql IS NOT NULL").all<{ name: string; sql: string }>()).results;
  for (const index of indexes) await db.prepare(`DROP INDEX ${index.name}`).run();
  let spellings = 0;
  let batch: SyntheticName[] = [];
  for (const name of syntheticNames(count, firstId)) {
    batch.push(name);
    if (batch.length < NAMES_PER_STATEMENT) continue;
    spellings += await insertNames(db, batch);
    batch = [];
  }
  if (batch.length) spellings += await insertNames(db, batch);
  for (const index of indexes) await db.prepare(index.sql).run();
  return spellings;
}

async function insertNames(db: D1Database, names: readonly SyntheticName[]): Promise<number> {
  const nameRows = names.map((n) => [n.id, FIRST_WIKIDATA_ID + n.id, n.name, n.fame]);
  const spellingRows = names.flatMap((n) => n.spellings.map((s) => [s.initials, s.matchKey, n.id, s.soundKey, n.fame]));
  await db.batch([
    db.prepare("INSERT INTO names (id, wikidata_id, name, fame) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?)").bind(JSON.stringify(nameRows)),
    db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key, fame) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4 FROM json_each(?)").bind(JSON.stringify(spellingRows)),
  ]);
  return spellingRows.length;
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

type SyntheticName = { id: number; name: string; fame: number; spellings: { initials: string; matchKey: string; soundKey: string }[] };

/** The first `count` made-up names, with ids from `firstId` on. */
function* syntheticNames(count: number, firstId: number, seed = 1): Generator<SyntheticName> {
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
    yield { id: firstId + k, name: words.join(" "), fame: fameOf(random), spellings: [words, ...alternates].map(spellingOf) };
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

function spellingOf(words: readonly string[]) {
  const key = matchKey(words.join(" "));
  return { initials: words.map((word) => word[0]!.toUpperCase()).join(""), matchKey: key, soundKey: soundKey(key) };
}

/** `count` made-up words of `minSyllables` to `maxSyllables` syllables; the same word may come up twice. */
function buildWords(random: () => number, count: number, minSyllables: number, maxSyllables: number): string[] {
  const syllable = () => pickOf(random, ONSETS) + pickOf(random, VOWELS) + pickOf(random, CODAS);
  return Array.from({ length: count }, () => Array.from({ length: minSyllables + Math.floor(random() * (maxSyllables - minSyllables + 1)) }, syllable).join(""));
}

const pickOf = (random: () => number, list: readonly string[]) => list[Math.floor(random() * list.length)]!;

/** A word of the vocabulary, the first ones likelier than the last by `skew`. */
const commonOf = (random: () => number, vocabulary: readonly string[], skew: number) => vocabulary[Math.floor(random() ** skew * vocabulary.length)]!;

const fameOf = (random: () => number) => Math.min(FAME_MAX, Math.floor(FAME_FLOOR / (1 - random()) ** FAME_TAIL));
