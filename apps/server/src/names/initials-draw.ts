// A game's initials, drawn at random from the playable ones (game-settings.ts) as they are at the draw: a Daily's, and
// a room's rounds' and Solo's.
import { type RandomSource, cryptoRandom, dayDate, earliestDayInUse } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";
import { parseGameSettings, readGameSettings } from "./game-settings";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable (the names data isn't
 * imported, or the settings leave too few), so there is no game to start; the caller says so instead of failing.
 */
type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/** What a player is told when a draw is `not-ready`. */
export const NO_INITIALS_YET = "Initle has no initials to play yet. Try again in a little while.";

/**
 * How many initials one draw looks at. About 1 in 570 initials is playable on the full data (1,168 of 663,934), so
 * this many hold about 35, and ten are found among the first 5,700 or so: a draw reads only until it has its count.
 * Where there are fewer initials than this, a draw looks at all of them, in a random order. The ceiling: settings that
 * leave fewer than about 600 playable initials on the full data can leave a draw of ten short, and DRAW_SIZE must grow.
 */
const DRAW_SIZE = 20_000;

/**
 * `count` different playable initials for a game started at `now`, in the order drawn, each equally likely. Never a
 * Daily's initials from the earliest date in use on: a game's reveal would show that Daily's entities before it is
 * played.
 */
export async function drawInitials(db: D1Database, count: number, now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const { settings, ids } = await prepareDraw(orm, random);
  const drawn = await ENTITY_QUERIES.playableNotDailyFrom(orm, ids, settings, count, dayDate(earliestDayInUse(now)));
  if (drawn.length < count) return { result: "not-ready" };
  return { result: "drawn", initials: drawn.map((row) => row.initials) };
}

/**
 * The Daily's initials of `date`: drawn from the playable ones never a Daily, the first time the date is asked for,
 * and kept. Null when none is playable. Two draws of one date at once keep the first written (markDaily) and both
 * read it back; a draw whose initials another date took first draws again.
 */
export async function findOrDrawDaily(db: D1Database, date: string, random: RandomSource = cryptoRandom): Promise<string | null> {
  const orm = database(db);
  const [daily] = await ENTITY_QUERIES.dailyInitialsOf(orm, date);
  if (daily) return daily.initials;
  for (let attempt = 1; attempt <= DAILY_DRAW_ATTEMPTS; attempt++) {
    const kept = await drawDaily(orm, date, random);
    if (kept !== DRAWN_ELSEWHERE) return kept;
  }
  throw new Error(`The Daily of ${date} lost ${DAILY_DRAW_ATTEMPTS} draws in a row to other dates.`);
}

/** Draws for the same initials by two dates at once are rare: a few attempts outlast any real run of them. */
const DAILY_DRAW_ATTEMPTS = 3;
/** A draw whose initials another date marked first. */
const DRAWN_ELSEWHERE = Symbol("drawn elsewhere");

/** One draw of the Daily of `date`: the initials kept for it, null when none is playable, or DRAWN_ELSEWHERE. */
async function drawDaily(orm: Database, date: string, random: RandomSource): Promise<string | null | typeof DRAWN_ELSEWHERE> {
  const { settings, ids } = await prepareDraw(orm, random);
  const [drawn] = await ENTITY_QUERIES.playableNeverDaily(orm, ids, settings, 1);
  if (!drawn) return null;
  const [, [kept]] = await orm.batch([ENTITY_QUERIES.markDaily(orm, drawn.id, date), ENTITY_QUERIES.dailyInitialsOf(orm, date)]);
  return kept?.initials ?? DRAWN_ELSEWHERE;
}

/** The settings a draw checks, and the initials ids it looks at, in a random order. */
async function prepareDraw(orm: Database, random: RandomSource) {
  const [settingRows, [highest]] = await orm.batch([readGameSettings(orm), ENTITY_QUERIES.highestInitialsId(orm)]);
  return { settings: parseGameSettings(settingRows), ids: drawIds(highest?.id ?? 0, random) };
}

/** Up to DRAW_SIZE different numbers from 1 to `highest`, in a random order (a partial Fisher–Yates shuffle). */
function drawIds(highest: number, random: RandomSource): number[] {
  const size = Math.min(DRAW_SIZE, highest);
  const swapped = new Map<number, number>();
  const ids: number[] = [];
  for (let place = 0; place < size; place++) {
    const pick = place + Math.floor(random() * (highest - place));
    ids.push(swapped.get(pick) ?? pick + 1);
    swapped.set(pick, swapped.get(place) ?? place + 1);
  }
  return ids;
}
