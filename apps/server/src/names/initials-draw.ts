// A game's initials: drawn at random from the playable ones, for a room's rounds and Solo.
import { type RandomSource, cryptoRandom, dayDate, earliestDayInUse } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { PLAYABLE } from "./playable-initials-repo";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable outside the Dailies (the
 * index isn't imported, or its playable initials aren't built), so there is no game to start; the caller says so
 * instead of failing.
 */
export type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/** What a player is told when a draw is `not-ready`. */
export const NO_INITIALS_YET = "Initle has no initials to play yet. Try again in a little while.";

/**
 * A rebuild, or a Daily picked, between a draw's two reads changes what may be drawn at most a few times a day: one
 * more draw settles it.
 */
const DRAW_ATTEMPTS = 2;

/**
 * `count` different playable initials for a game started at `now`, in the order drawn, each equally likely. Never a
 * Daily's initials from the earliest date in use on: a game's reveal would show that Daily's names before it is
 * played. The playable initials are numbered 1 to their count, so a draw is that many random numbers and reads only
 * their rows.
 */
export async function drawInitials(db: D1Database, count: number, now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const dailiesFrom = dayDate(earliestDayInUse(now));
  for (let attempt = 0; attempt < DRAW_ATTEMPTS; attempt++) {
    const [[playable], dailies] = await orm.batch([PLAYABLE.count(orm), PLAYABLE.drawNumbersOfDailiesFrom(orm, dailiesFrom)]);
    const dailyDrawNumbers = dailies.map((daily) => daily.draw_number);
    if (playable!.count - dailyDrawNumbers.length < count) break;
    const drawNumbers = drawNumbersUpTo(playable!.count, dailyDrawNumbers, count, random);
    const initials = await findInitialsAt(orm, drawNumbers, dailiesFrom);
    if (initials.length === count) return { result: "drawn", initials };
  }
  return { result: "not-ready" };
}

/** The initials at these draw numbers, in their order; fewer when a rebuild or a Daily took a number's row away meanwhile. */
async function findInitialsAt(orm: Database, drawNumbers: readonly number[], dailiesFrom: string): Promise<string[]> {
  const drawn = await PLAYABLE.byDrawNumbersNotDailiesFrom(orm, drawNumbers, dailiesFrom);
  const initialsByDrawNumber = new Map(drawn.map((row) => [row.draw_number, row.initials]));
  return drawNumbers.flatMap((drawNumber) => initialsByDrawNumber.get(drawNumber) ?? []);
}

/**
 * `count` different random numbers from 1 to `highest` but `leftOut`, in the order drawn: each random number is a
 * place among the numbers that may be drawn. The caller makes sure there are at least `count` of those.
 */
function drawNumbersUpTo(highest: number, leftOut: readonly number[], count: number, random: RandomSource): number[] {
  const leftOutInOrder = [...new Set(leftOut)].sort((a, b) => a - b);
  const drawNumbers = new Set<number>();
  while (drawNumbers.size < count) drawNumbers.add(numberAtPlace(Math.floor(random() * (highest - leftOutInOrder.length)), leftOutInOrder));
  return [...drawNumbers];
}

/** The number at `place` (from 0) among 1, 2, 3… with `leftOutInOrder` taken out. */
function numberAtPlace(place: number, leftOutInOrder: readonly number[]): number {
  let drawNumber = place + 1;
  for (const leftOut of leftOutInOrder) if (leftOut <= drawNumber) drawNumber++;
  return drawNumber;
}
